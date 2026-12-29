import type { ScheduleDraft } from '@adena-wallet/ai-sdk';
import { MINIMUM_GAS_PRICE } from '@common/constants/gas.constant';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import { parseStorageDeposits } from '@common/provider/gno/event-parser';
import { GnoProvider, SimulationRefusedError } from '@common/provider/gno/gno-provider';
import { TM2Error } from '@gnolang/tm2-js-client';
import type { ChainService, TransactionService, WalletAccountService } from '@services/index';
import { createMessageOfCreateSession, createMessageOfRevokeSession } from '@services/transaction/message/auth/auth';
import type { TransactionGasService } from '@services/transaction/transaction-gas';
import { documentToDefaultTx, fromHex } from 'adena-module';

import { findSigningAccount } from './ai-login';
import {
  AiSchedule,
  AiScheduleLimit,
  AiScheduleRunLimits,
  allowPaths,
  brokenLimit,
  isAllowanceStale,
  isOver,
  isRunning,
  sentTokens,
  totalUgnot,
} from './ai-schedule';
import {
  AI_SCHEDULE_APPROVE,
  AI_SCHEDULE_DISCARD,
  AI_SCHEDULE_PREPARE,
  AI_SCHEDULE_STOP,
  AI_SCHEDULE_TICK,
  AI_SCHEDULE_UNSENT,
  AiScheduleMessage,
  AiSchedulePrepareReply,
  AiScheduleRefusal,
} from './ai-schedule-messages';
import { readSchedules, updateSchedules } from './ai-schedule-store';
import { isAiAllowed } from './ai-settings';
import { isWalletUnlocked } from './ai-token-store';
import { AiTransactionError } from './ai-transaction-messages';
import { watchDataConsentRemoved } from './firefox-data-consent';
import { BROADCAST_TIMEOUT_MS, TimeoutError, withTimeout } from './request-ai-transaction';
import { limitDeposit } from './schedule-run';
import { approveMessage, marketFloor, quoteSwap, readBalance, readTokenBalance, SwapAction, swapMessage, tokenPath } from './schedule-swap';
import { AiSigningWallet, AiTransactionFee, signAiTransaction } from './sign-ai-transaction';

export interface AiScheduleWallet extends AiSigningWallet {
  transactionService: TransactionService;
  transactionGasService: Pick<TransactionGasService, 'simulateTx'>;
  gnoProvider: GnoProvider;
  /** Address of the key that signs. */
  signer: string;
  accountService: Pick<WalletAccountService, 'getCurrentAccountId'>;
  chainService: Pick<ChainService, 'getCurrentNetwork'>;
  /** Of the node selected when the user asked for this. */
  rpcUrl: string;
}

export interface AiScheduleQuote {
  schedule: AiSchedule;
  messages: unknown[];
  /** Of the one transaction the user signs. */
  fee: AiTransactionFee;
  storageDeposit: number;
  /** Permissions of finished schedules that the transaction removes. */
  removed: number;
  /** The tokens whose allowance the messages set, and when that was worked out. */
  allowances: string[];
  quotedAt: number;
  /** The token refuses to take back what GnoSwap may still spend. */
  keepsAllowance?: boolean;
  /** What a swap would give now. */
  swap?: { amount: string; output: string };
}

export class AiScheduleError extends Error {
  constructor(
    public readonly reason:
      | AiScheduleRefusal | 'fee' | 'balance' | 'balance_reserved' | 'token_balance' | 'token_reserved'
      | 'swap_quote' | 'swap_rate' | 'refused' | 'removal_rejected',
    public readonly limit?: AiScheduleLimit,
    /** The chain said no, unlike a lost connection. */
    public readonly byChain = false,
  ) {
    super(`The schedule was not started: ${limit ?? reason}`);
    this.name = 'AiScheduleError';
  }
}

const GAS_MARGIN = 1.2;
const RUN_MARGIN = { gas: 1.3, price: 1.1 };
/** A run that waits for its condition may come weeks after this estimate. */
const WATCH_MARGIN = { gas: 2, price: 1.5 };
/** What a session costs the chain on top of the account itself, which the estimate is made with. */
const SESSION_GAS = 500_000;
const DEPOSIT_MARGIN = 1.5;
/** 500 bytes, as a later run may store a little more than the first. */
const MIN_DEPOSIT = 50_000;
const REMOVAL_APPROVAL_MS = 10 * 60_000;
/** For all the reads before one request. */
const LAST_CHECK_TIMEOUT_MS = 5_000;
const MAX_LAST_READS = 3;
/** For what the background or the storage of the browser answers. */
const REPLY_TIMEOUT_MS = 10_000;
const MAX_CLEANUPS = 5;
const DENOM = GNOT_TOKEN.denom;

const post = async (message: AiScheduleMessage): Promise<unknown> => chrome.runtime.sendMessage(message);

const simulate = async (
  { wallet, currentAccount, transactionService, transactionGasService, gnoProvider, signer }: AiScheduleWallet,
  chainId: string,
  messages: unknown[],
): Promise<{ gasUsed: number; gasPrice: number; storageDeposit: number }> => {
  const account = await findSigningAccount(wallet?.accounts ?? [], currentAccount, signer);
  try {
    const document = await transactionService.createDocument(account, chainId, messages, 'g');
    const [result, price] = await Promise.all([
      transactionGasService.simulateTx(documentToDefaultTx(document, account.publicKey)),
      gnoProvider.getGasPriceRatio(),
    ]);
    const gasUsed = Number(result.gas_used);
    if (!(gasUsed > 0)) throw new Error('No gas estimate');
    const { storageDeposit } = parseStorageDeposits(result.response_base?.events ?? []);
    return { gasUsed, gasPrice: Math.max(price, MINIMUM_GAS_PRICE), storageDeposit };
  }
  catch (error) {
    console.warn(error);
    throw new AiScheduleError('fee', undefined, error instanceof SimulationRefusedError);
  }
};

const feeOf = (gasWanted: number, gasPrice: number): Omit<AiTransactionFee, 'rpcUrl'> => ({
  gasWanted: Math.ceil(gasWanted),
  gasFee: Math.ceil(Math.ceil(gasWanted) * gasPrice),
});

const revokeMessage = ({ owner, sessionPublicKey }: AiSchedule): unknown =>
  createMessageOfRevokeSession({ creator: owner, sessionPublicKey: fromHex(sessionPublicKey) });

export const hasSession = async (gnoProvider: GnoProvider, schedule: AiSchedule): Promise<boolean> =>
  Boolean(await gnoProvider.getSession(schedule.owner, schedule.sessionAddress));

const readOwn = async ({ chainId, owner }: Pick<AiSchedule, 'chainId' | 'owner'>): Promise<AiSchedule[]> =>
  (await readSchedules()).filter(item => item.chainId === chainId && item.owner === owner);

/** What running schedules may still spend of a token. The router has one allowance for them all. */
const reservedOf = (schedules: AiSchedule[], token: string): bigint =>
  schedules.filter(isRunning).reduce((sum, { action, tokenCap, maxRuns, completed }) => {
    if (action.kind !== 'swap' || action.inputToken !== token) return sum;
    return sum + (action.amount === 'all' ? BigInt(tokenCap ?? 0) : BigInt(action.amount) * BigInt(maxRuns - completed));
  }, BigInt(0));

/** Runs that may still get on chain: the intervals left, and one on its way even after a stop. */
const runsLeft = (schedule: AiSchedule): number => {
  const { maxRuns, completed, checks, nextSlot, pending } = schedule;
  const sent = pending ? 1 : 0;
  return isRunning(schedule) ? Math.min(maxRuns - completed, checks - nextSlot + sent) : sent;
};

/** What others may still take from a token balance, by swaps and transfers. Not for the allowance. */
const reservedBalance = (schedules: AiSchedule[], realm: string): bigint =>
  schedules.reduce((sum, schedule) => {
    const { action, tokenCap } = schedule;
    const runs = BigInt(runsLeft(schedule));
    if (runs === BigInt(0)) return sum;
    if (action.kind === 'messages') return sum + (sentTokens(action)?.get(realm) ?? BigInt(0)) * runs;
    if (tokenPath(action.inputToken) !== realm) return sum;
    return sum + (action.amount === 'all' ? BigInt(tokenCap ?? 0) : BigInt(action.amount) * runs);
  }, BigInt(0));

const reservedUgnot = (schedules: AiSchedule[]): bigint =>
  schedules.reduce((sum, schedule) => sum + totalUgnot({ ...schedule, maxRuns: runsLeft(schedule) }), BigInt(0));

/**
 * What the transactions that create other schedules may still take. While the account has not moved
 * past its sequence, one can still get into a block, also after a stop. Ask before the balance.
 */
const reservedCreations = async (gnoProvider: GnoProvider, schedules: AiSchedule[], owner: string): Promise<bigint> => {
  const unseen = schedules.filter(({ createCost, startAt }) => createCost && !startAt);
  if (unseen.length === 0) return BigInt(0);
  // A failed read says 0, which keeps them all.
  const sequence = await gnoProvider.getAccountSequence(owner);
  return unseen
    .filter(({ createSequence = 0 }) => sequence <= createSequence)
    .reduce((sum, { createCost = 0 }) => sum + BigInt(createCost), BigInt(0));
};

const tokensOf = (schedules: AiSchedule[]): string[] =>
  [...new Set(schedules.flatMap(({ action }) => (action.kind === 'swap' ? [action.inputToken] : [])))];

/** Takes back what a finished schedule was allowed, except for what others still need. */
const cleanupMessages = (over: AiSchedule[], own: AiSchedule[], keptToken?: string): unknown[] => {
  if (over.length === 0) return [];
  return [
    ...over.map(revokeMessage),
    ...tokensOf(over).filter(token => token !== keptToken)
      .map(token => limitDeposit(approveMessage(over[0].owner, token, reservedOf(own, token)), MIN_DEPOSIT)),
  ];
};

/** Sessions of finished schedules. An account holds 16 at most, and expired ones count too. */
const findLeftovers = async (gnoProvider: GnoProvider, own: AiSchedule[]): Promise<AiSchedule[]> => {
  const over = own.filter(isOver);
  const present = await Promise.all(over.map(item => hasSession(gnoProvider, item).catch(() => false)));
  return over.filter((_, index) => present[index]).slice(0, MAX_CLEANUPS);
};

interface RunPlan {
  /** One run as the account itself could make it now, to work out its costs. */
  messages: unknown[];
  tokenCap?: string;
  swap?: AiScheduleQuote['swap'];
}

/**
 * Only one run is simulated, so the tokens for all of them are checked here. A swap of `all`
 * needs the whole balance, so it is refused while anything is reserved.
 */
const checkTokens = async (
  gnoProvider: GnoProvider,
  action: ScheduleDraft['action'],
  maxRuns: number,
  { chainId, owner }: Pick<AiSchedule, 'chainId' | 'owner'>,
): Promise<void> => {
  // Read before the balances, so that a run made in between is counted twice rather than not at all.
  const own = await readOwn({ chainId, owner });
  const needs: [string, bigint | 'all'][] = action.kind === 'swap'
    ? [[tokenPath(action.inputToken), action.amount === 'all' ? 'all' : BigInt(action.amount) * BigInt(maxRuns)]]
    : [...sentTokens(action) ?? []].map(([realm, amount]) => [realm, amount * BigInt(maxRuns)]);
  for (const [realm, need] of needs) {
    const balance = await readTokenBalance(gnoProvider, realm, owner);
    const wanted = need === 'all' ? balance : need;
    if (balance === BigInt(0) || balance < wanted) throw new AiScheduleError('token_balance');
    if (balance < wanted + reservedBalance(own, realm)) throw new AiScheduleError('token_reserved');
  }
};

const planSwap = async (
  gnoProvider: GnoProvider,
  action: SwapAction,
  maxRuns: number,
  chainId: string,
  owner: string,
): Promise<RunPlan> => {
  const balance = await readBalance(gnoProvider, action.inputToken, owner);
  const amount = action.amount === 'all' ? balance : BigInt(action.amount);
  const cap = action.amount === 'all' ? balance : amount * BigInt(maxRuns);
  const output = await quoteSwap(gnoProvider, action, amount).catch(() => null);
  if (output === null) throw new AiScheduleError('swap_quote');
  // No run would be made at such a rate, so the approval would be paid for nothing.
  const floor = await marketFloor(gnoProvider, chainId, action, amount, Date.now()).catch(() => null);
  if (floor === null || output < floor) throw new AiScheduleError('swap_rate');
  return {
    messages: [approveMessage(owner, action.inputToken, amount), swapMessage(owner, action, amount, output, floor, Date.now())],
    tokenCap: cap.toString(),
    swap: { amount: amount.toString(), output: output.toString() },
  };
};

const limitsOf = async (
  signing: AiScheduleWallet, chainId: string, draft: ScheduleDraft, plan: RunPlan,
): Promise<AiScheduleRunLimits> => {
  const { gasUsed, gasPrice, storageDeposit } = await simulate(signing, chainId, plan.messages);
  const margin = draft.trigger.kind === 'interval' ? RUN_MARGIN : WATCH_MARGIN;
  const onlySends = draft.action.kind === 'messages' && draft.action.messages.every(({ type }) => type === '/bank.MsgSend');
  return {
    ...feeOf(gasUsed * margin.gas + SESSION_GAS, gasPrice * margin.price),
    maxDeposit: onlySends ? 0 : Math.max(Math.ceil(storageDeposit * DEPOSIT_MARGIN), MIN_DEPOSIT),
    ...(plan.tokenCap ? { tokenCap: plan.tokenCap } : {}),
  };
};

/** A token that refuses its cleanup, such as a paused one, must not block everything else. */
const simulateWithCleanup = async <T extends { messages: unknown[] }>(
  signing: AiScheduleWallet, chainId: string, plans: T[],
): Promise<T & Awaited<ReturnType<typeof simulate>>> => {
  const [plan, ...others] = plans;
  try {
    return { ...plan, ...await simulate(signing, chainId, plan.messages) };
  }
  catch (error) {
    if (others.length === 0 || !(error instanceof AiScheduleError && error.byChain)) throw error;
    return simulateWithCleanup(signing, chainId, others);
  }
};

/** Works out all costs and makes the session key. Nothing is on chain before `approveSchedule`. */
export const quoteSchedule = async (
  signing: AiScheduleWallet,
  draft: ScheduleDraft,
  { chainId, owner }: { chainId: string; owner: string },
): Promise<AiScheduleQuote> => {
  const { gnoProvider } = signing;
  const { action, maxRuns } = draft;
  await checkTokens(gnoProvider, action, maxRuns, { chainId, owner });
  const plan: RunPlan = action.kind === 'swap'
    ? await planSwap(gnoProvider, action, maxRuns, chainId, owner)
    : { messages: action.messages };
  const limits = await limitsOf(signing, chainId, draft, plan);
  const limit = brokenLimit(draft, limits);
  if (limit) throw new AiScheduleError('limit', limit);
  const reply = await post({ type: AI_SCHEDULE_PREPARE, draft, limits }) as AiSchedulePrepareReply | undefined;
  if (!reply?.ok) throw new AiScheduleError(reply?.reason ?? 'failed');
  const { schedule } = reply;
  try {
    // Another window may have changed the account since the card was drawn.
    if (schedule.owner !== owner || schedule.chainId !== chainId) throw new AiScheduleError('refused');
    // One may have been approved before this was prepared, which the approval cannot tell.
    await checkTokens(gnoProvider, action, maxRuns, schedule);
    const own = await readOwn(schedule);
    const leftovers = await findLeftovers(gnoProvider, own);
    const token = action.kind === 'swap' ? action.inputToken : undefined;
    const start = [
      // The allowance is the limit for the token. The session itself cannot move it.
      ...(token
        ? [limitDeposit(approveMessage(owner, token, reservedOf(own, token) + BigInt(schedule.tokenCap ?? 0)), limits.maxDeposit)]
        : []),
      createMessageOfCreateSession({
        creator: owner,
        sessionPublicKey: fromHex(schedule.sessionPublicKey),
        expiresAt: schedule.sessionExpiresAt,
        allowPaths: allowPaths(action),
        spendLimit: `${totalUgnot(schedule)}${DENOM}`,
        // A cap for its whole life. A period would restart at each run and refuse early ones.
        spendPeriod: 0,
      }),
    ];
    const plans = [leftovers, ...(leftovers.length > 0 ? [[]] : [])].map(over => ({
      messages: [...cleanupMessages(over, own, token), ...start],
      removed: over.length,
      allowances: [...new Set([...tokensOf(over), ...(token ? [token] : [])])],
    }));
    const creations = await reservedCreations(gnoProvider, own, owner);
    const [{ messages, removed, allowances, gasUsed, gasPrice, storageDeposit }, balance] = await Promise.all([
      simulateWithCleanup(signing, chainId, plans),
      gnoProvider.getBalance(owner, DENOM),
    ]);
    const fee = { ...feeOf(gasUsed * GAS_MARGIN, gasPrice), rpcUrl: schedule.rpcUrl };
    const need = totalUgnot(schedule) + BigInt(fee.gasFee) + BigInt(storageDeposit);
    if (BigInt(balance) < need) throw new AiScheduleError('balance');
    if (BigInt(balance) < need + reservedUgnot(own) + creations) throw new AiScheduleError('balance_reserved');
    return { schedule, messages, fee, storageDeposit, removed, allowances, quotedAt: schedule.createdAt, swap: plan.swap };
  }
  catch (error) {
    await discardSchedule(schedule);
    throw error;
  }
};

export const discardSchedule = async ({ id, sessionAddress }: AiSchedule): Promise<void> => {
  await post({ type: AI_SCHEDULE_DISCARD, id, sessionAddress }).catch(() => undefined);
};

/**
 * Whether every read still says yes. A change of storage or of the Firefox consent meanwhile reads them all again.
 * The one that matters most goes last, as nothing is awaited after it.
 */
const stillHolds = async (reads: (() => Promise<boolean>)[]): Promise<boolean> => {
  const deadline = Date.now() + LAST_CHECK_TIMEOUT_MS;
  let changed: boolean;
  const onChanged = (): void => {
    changed = true;
  };
  chrome.storage.onChanged.addListener(onChanged);
  const unwatchConsent = watchDataConsentRemoved(onChanged);
  try {
    for (let attempt = 0; attempt < MAX_LAST_READS; attempt += 1) {
      changed = false;
      for (const read of reads) {
        if (!(await withTimeout(read(), deadline - Date.now()).catch(() => false))) return false;
      }
      if (!changed) return true;
    }
    return false;
  }
  finally {
    chrome.storage.onChanged.removeListener(onChanged);
    unwatchConsent();
  }
};

/** Whether the wallet is unlocked and still has this account and node selected. */
const isStillSelected = async (
  { accountService, chainService }: AiScheduleWallet,
  { accountId, chainId, rpcUrl }: { accountId: string | undefined; chainId: string; rpcUrl: string },
): Promise<boolean> => {
  const [selectedId, network] = await Promise.all([
    accountService.getCurrentAccountId(),
    chainService.getCurrentNetwork(),
  ]);
  return selectedId === accountId && network.chainId === chainId && network.rpcUrl === rpcUrl && isWalletUnlocked();
};

/** The decision on a view that was left, or null while it was not. It aborts before it settles. */
export type Leaving = () => Promise<unknown> | null;

/** Nothing passes while it is not known whether leaving the view cancels it. */
const holdsOnceDecided = async (holds: () => Promise<boolean>, leaving: Leaving): Promise<boolean> => {
  const decision = leaving();
  if (decision && !(await withTimeout(decision.then(() => true), LAST_CHECK_TIMEOUT_MS).catch(() => false))) return false;
  if (!(await holds())) return false;
  // Left during that read: once that is decided, it reads again.
  return leaving() === decision || holdsOnceDecided(holds, leaving);
};

/** For every request of one broadcast. A cancel counts only until the first one is let through. */
const sendGate = (
  holds: () => Promise<boolean>,
  { signal, expiresAt, onSending, leaving = () => null }: {
    signal: AbortSignal; expiresAt: number; onSending?: () => void; leaving?: Leaving;
  },
): { sent: boolean; held: boolean; requests: number; maySend: () => Promise<boolean> } => {
  const gate = {
    sent: false,
    requests: 0,
    held: false,
    maySend: async (): Promise<boolean> => {
      if (!(await holdsOnceDecided(holds, leaving)) || Date.now() >= expiresAt || (!gate.sent && signal.aborted)) {
        gate.held = true;
        return false;
      }
      if (!gate.sent) {
        gate.sent = true;
        onSending?.();
      }
      gate.requests += 1;
      return true;
    },
  };
  return gate;
};

/** Signs the one approval. Throws only when nothing was sent. */
export const approveSchedule = async (
  signing: AiScheduleWallet,
  { schedule, messages, fee, storageDeposit, allowances }: AiScheduleQuote,
  signal: AbortSignal,
  /** Called once nothing can refuse it any more, right before it is sent. */
  onSending?: () => void,
  /** Stops it when it was cancelled too late. A card passes its own, to show that it is under way. */
  stop: (schedule: AiSchedule) => Promise<unknown> = stopSchedule,
): Promise<void> => {
  const { id, sessionAddress, chainId, owner, approveBy = 0 } = schedule;
  const request = { chainId, messages, expiresAt: approveBy };
  const signed = await signAiTransaction(signing, request, signing.signer, fee, signal);
  try {
    if (signal.aborted) throw new AiTransactionError('cancelled');
    const createCost = fee.gasFee + storageDeposit;
    // For an approval the background may have saved, but that is not going to be broadcast.
    const tellUnsent = (): Promise<unknown> =>
      withTimeout(post({ type: AI_SCHEDULE_UNSENT, id, hash: signed.hash }), REPLY_TIMEOUT_MS).catch(console.warn);
    const reply = await post({
      type: AI_SCHEDULE_APPROVE, id, sessionAddress, hash: signed.hash, allowances, createCost, createSequence: signed.sequence,
    }).catch(async (error) => {
      await tellUnsent();
      throw error;
    });
    if ((reply as { accepted?: unknown } | undefined)?.accepted !== true) throw new AiScheduleError('refused');
    const cancel = async (): Promise<never> => {
      await tellUnsent();
      await stop(schedule);
      throw new AiTransactionError('cancelled');
    };
    if (signal.aborted) await cancel();
    // AI settings first, the wallet last. The record says when it was stopped.
    const gate = sendGate(() => stillHolds([
      () => isAiAllowed(owner),
      async () => (await readSchedules())
        .some(item => item.id === id && item.state === 'starting' && item.createHash === signed.hash),
      () => isStillSelected(signing, schedule),
    ]), { signal, expiresAt: approveBy, onSending });
    // It may still get into a block after an error, so the background looks for the session.
    await withTimeout(signed.broadcast(gate.maySend), BROADCAST_TIMEOUT_MS).catch(console.warn);
    if (!gate.sent) {
      if (signal.aborted) await cancel();
      await tellUnsent();
      throw new AiScheduleError('refused');
    }
    await withTimeout(post({ type: AI_SCHEDULE_TICK }), REPLY_TIMEOUT_MS).catch(() => undefined);
  }
  finally {
    await signed.release?.();
  }
};

/** False when it may still run. Without a yes from the background, the stored state decides. */
export const stopSchedule = async ({ id }: AiSchedule): Promise<boolean> => {
  const reply = await withTimeout(post({ type: AI_SCHEDULE_STOP, id }), REPLY_TIMEOUT_MS).catch(console.warn);
  if ((reply as { stopped?: unknown } | undefined)?.stopped === true) return true;
  try {
    const current = (await withTimeout(readSchedules(), REPLY_TIMEOUT_MS)).find(item => item.id === id);
    return !current || !isRunning(current);
  }
  catch (error) {
    console.warn(error);
    return false;
  }
};

export const quoteRevoke = async (signing: AiScheduleWallet, schedule: AiSchedule): Promise<AiScheduleQuote> => {
  const quotedAt = Date.now();
  const all = cleanupMessages([schedule], await readOwn(schedule));
  const { messages, gasUsed, gasPrice, storageDeposit } = await simulateWithCleanup(signing, schedule.chainId, [
    { messages: all }, ...(all.length > 1 ? [{ messages: all.slice(0, 1) }] : []),
  ]);
  const keepsAllowance = messages.length < all.length;
  return {
    schedule,
    messages,
    fee: { ...feeOf(gasUsed * GAS_MARGIN, gasPrice), rpcUrl: schedule.rpcUrl },
    storageDeposit,
    removed: 1,
    allowances: keepsAllowance ? [] : tokensOf([schedule]),
    quotedAt,
    keepsAllowance,
  };
};

type OpenRemoval = NonNullable<AiSchedule['openRemovals']>[number];

/**
 * Keeps on the record which removals may still be taken. Not a change of the schedule itself.
 * False when the record is gone.
 */
const noteRemovals = (id: string, next: (open: OpenRemoval[]) => OpenRemoval[]): Promise<boolean> =>
  updateSchedules(({ schedules, secrets }) => {
    if (!schedules.some(item => item.id === id)) return null;
    return {
      schedules: schedules.map((item) => {
        if (item.id !== id) return item;
        const { openRemovals = [], ...rest } = item;
        const left = next(openRemovals);
        return left.length > 0 ? { ...rest, openRemovals: left } : rest;
      }),
      secrets,
    };
  });

/**
 * Takes the permission off the chain. The key is gone since the schedule ended. Returns once it was
 * confirmed or sent without an answer, which the record then says. Throws otherwise.
 */
export const revokeSession = async (
  signing: AiScheduleWallet,
  { schedule, messages, fee, allowances, quotedAt }: AiScheduleQuote,
  signal: AbortSignal,
  /** Called once nothing can refuse it any more, right before it is sent. */
  onSending?: () => void,
  leaving?: Leaving,
): Promise<void> => {
  const request = { chainId: schedule.chainId, messages, expiresAt: Date.now() + REMOVAL_APPROVAL_MS };
  const signed = await signAiTransaction(signing, request, signing.signer, fee, signal);
  try {
    // Read after signing: a swap approved from here on uses the same or a later account sequence.
    if (isAllowanceStale(await readSchedules(), schedule, allowances, quotedAt)) throw new AiScheduleError('refused');
    if (signal.aborted) throw new AiTransactionError('cancelled');
    // Before anything is sent, so that closing the view or the window does not forget it. Another
    // window may sign the same transaction, so each attempt counts on its own.
    const attempt: OpenRemoval = { id: crypto.randomUUID(), sequence: signed.sequence };
    // Without the record, a removal without an answer could not be told later.
    if (!(await noteRemovals(schedule.id, open => [...open, attempt]))) throw new AiScheduleError('refused');
    // Not the AI settings, as turning the AI off must not keep a permission on chain.
    const selected = { accountId: signing.currentAccount?.id, chainId: schedule.chainId, rpcUrl: signing.rpcUrl };
    const gate = sendGate(
      () => stillHolds([() => isStillSelected(signing, selected)]),
      { signal, expiresAt: request.expiresAt, onSending, leaving },
    );
    let isOpen = false;
    try {
      await withTimeout(signed.broadcast(gate.maySend), BROADCAST_TIMEOUT_MS).catch(
        (error) => {
          if (!gate.sent) {
            // Told below as refused or cancelled.
            if (gate.held || error instanceof TimeoutError) return;
            throw error;
          }
          // Only a verdict of the one node asked proves that it failed: one asked before may have taken it.
          if (gate.requests === 1 && error instanceof TM2Error) {
            throw new AiScheduleError('removal_rejected', undefined, true);
          }
          isOpen = true;
        },
      );
      if (!gate.sent) throw signal.aborted ? new AiTransactionError('cancelled') : new AiScheduleError('refused');
    }
    finally {
      // Confirmed, refused or never sent, this one is settled. Other attempts keep their own.
      if (!isOpen) await noteRemovals(schedule.id, open => open.filter(({ id }) => id !== attempt.id)).catch(console.warn);
    }
  }
  finally {
    await signed.release?.();
  }
};
