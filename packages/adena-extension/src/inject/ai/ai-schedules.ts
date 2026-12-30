import { parseScheduleDraft, ScheduleDraft } from '@adena-wallet/ai-sdk';
import {
  AiSchedule,
  AiScheduleFailure,
  aiScheduleId,
  AiScheduleRunLimits,
  AiScheduleTerms,
  AiScheduleWait,
  brokenLimit,
  isAllowanceStale,
  isApprovalOver,
  isOver,
  isRunning,
  MAX_RUNNING_SCHEDULES,
  windowEnd,
} from '@common/ai/ai-schedule';
import type { AiSchedulePrepareReply } from '@common/ai/ai-schedule-messages';
import {
  clearSchedules,
  openSecret,
  readSchedules,
  ScheduleSecret,
  ScheduleState,
  ScheduleVaultKey,
  sealSecret,
  updateSchedules,
} from '@common/ai/ai-schedule-store';
import { ScheduleRunError, ScheduleWaitError, TriggerCheck } from '@common/ai/schedule-run';

import type { AiWalletContext, AiWalletSelection } from './ai-transactions';

export interface ScheduleChain {
  createKey(): Promise<{ privateKey: string; publicKey: string; address: string }>;
  /** How many transactions of the session got on chain, or null without the session. */
  sequence(schedule: AiSchedule): Promise<number | null>;
  /** Of the account itself, which signs what creates a session. A failed read is 0 or a rejection. */
  accountSequence(schedule: AiSchedule): Promise<number>;
  /** The addresses of all sessions of the account, expired ones too. Rejects without a clear answer. */
  sessions(schedule: AiSchedule): Promise<string[]>;
  check(terms: AiScheduleTerms, now: number): Promise<TriggerCheck>;
  /**
   * Builds, signs and simulates one run with exactly this sequence. Throws a ScheduleRunError
   * when it cannot succeed any more and a ScheduleWaitError when it cannot now. Asks
   * `maySimulate` before every request that hands a node the signed run.
   */
  sign(
    schedule: AiSchedule,
    secret: ScheduleSecret,
    options: {
      sequence: number;
      now: number;
      isUnlocked: () => Promise<boolean>;
      maySimulate: () => Promise<boolean>;
    },
  ): Promise<{ hash: string; tx: string }>;
  /** Asks `maySend` before every request, as a node that does not answer leads to another one. */
  broadcast(schedule: AiSchedule, tx: string, maySend: () => Promise<boolean>): Promise<void>;
  lookup(schedule: AiSchedule, hash: string): Promise<'confirmed' | 'failed' | 'not_found'>;
}

export interface AiSchedulesOptions {
  /** Null while locked. Throws for an account or network that cannot use it. */
  getContext: () => Promise<AiWalletContext | null>;
  getSelection: () => Promise<AiWalletSelection>;
  /** Null while locked. */
  getVaultKey: () => Promise<ScheduleVaultKey | null>;
  /** Null while locked. The answer tells without waiting whether the wallet was locked since. */
  getUnlockCheck: () => Promise<(() => boolean) | null>;
  hasAccount: (accountId: string) => Promise<boolean>;
  /** The AI features are on and the account agreed to them. */
  isAllowed: (owner: string) => Promise<boolean>;
  /** The AI features are on, for any account. */
  isEnabled: () => Promise<boolean>;
  chain: ScheduleChain;
  notify: (schedule: AiSchedule) => void;
  now?: () => number;
}

const APPROVAL_SECONDS = 10 * 60;
const GRACE_SECONDS = 10 * 60;
const MAX_ATTEMPTS = 12;
const KEY_ATTEMPTS = 3;
const MAX_RECORDS = 50;
const MIN_LATENESS_MS = 60_000;
/** How long a signed run may be sent. Older ones are made anew, with the same sequence. */
const FRESH_MS = 60_000;

const HASH = /^[0-9a-f]{64}$/i;

type Change = Partial<AiSchedule>;

/** The transaction that creates it may still be taken, as far as this record tells. */
const hasOpenCreation = ({ createCost, startAt }: AiSchedule): boolean => Boolean(createCost && !startAt);

/** Its session was seen on chain, or the transaction that creates it was sent. */
const mayHaveSession = ({ createCost, startAt }: AiSchedule): boolean => Boolean(createCost || startAt);

/** A removal of its session may still be taken, and the card shows that only from this record. */
const hasOpenRemoval = ({ openRemovals }: AiSchedule): boolean => Boolean(openRemovals?.length);

/** Settled ones, with the removals that were checked. Another window may add one after the check. */
type Settled = Map<string, Set<string>>;

/** What decides on the old records of one account. The sessions are null when they cannot be read. */
interface AccountReads {
  sequence: Promise<number>;
  sessions: Promise<string[] | null>;
}

const isSettled = ({ id, openRemovals = [] }: AiSchedule, settled: Settled): boolean => {
  const checked = settled.get(id);
  return Boolean(checked && openRemovals.every(removal => checked.has(removal.id)));
};

/** Whether an ended one still counts, so that it is not dropped as an old record. */
const isStillNeeded = (schedule: AiSchedule, now: number, settled: Settled): boolean => {
  const { pending, approvedAt = 0 } = schedule;
  // Its result is still looked for, or its session may be on chain, where only this record leads to it.
  return Boolean(pending || ((mayHaveSession(schedule) || hasOpenRemoval(schedule)) && !isSettled(schedule, settled)))
    // `approve` refuses what was prepared before this was approved.
    || now - approvedAt < APPROVAL_SECONDS * 1000;
};

/**
 * The next count once the session is over and a read failed, or null to give up. It goes on from
 * MAX_ATTEMPTS, so what was counted before takes none of the MAX_ATTEMPTS ticks for this.
 */
const nextLateAttempt = (attempts: number): number | null => {
  const next = Math.max(attempts, MAX_ATTEMPTS) + 1;
  return next < 2 * MAX_ATTEMPTS ? next : null;
};

/** Writes schedules, as do only a password change and the note of a removal. The only signer for them. */
export class AiSchedules {
  private ticking: Promise<void> | null = null;
  private isStale = false;
  /** Counts what may take back the permission to send. A check that spans a change of it is void. */
  private withdrawals = 0;
  private readonly now: () => number;

  constructor(private readonly options: AiSchedulesOptions) {
    this.now = options.now ?? Date.now;
  }

  /** Makes the session key of a draft. Nothing can run until `approve` and its session. */
  public prepare = async (input: ScheduleDraft, limits: AiScheduleRunLimits): Promise<AiSchedulePrepareReply> => {
    const { chain } = this.options;
    const context = await this.options.getContext();
    if (!context) return { ok: false, reason: 'wallet_locked' };
    if (!(await this.options.isAllowed(context.owner))) return { ok: false, reason: 'disabled' };
    const draft = parseScheduleDraft(input, context.owner);
    const { gasWanted, gasFee, maxDeposit, tokenCap } = limits;
    if (
      !draft || ![gasWanted, gasFee].every(value => Number.isSafeInteger(value) && value > 0)
      || !Number.isSafeInteger(maxDeposit) || maxDeposit < 0
      || (draft.action.kind === 'swap' ? !/^[1-9]\d{0,18}$/.test(tokenCap ?? '') : tokenCap !== undefined)
      || brokenLimit(draft, limits)
    ) {
      return { ok: false, reason: 'limit' };
    }
    // Read before the write, which must not wait for a node.
    const settled = await this.settledRecords();
    const now = this.now();
    if (now >= draft.expiresAt) return { ok: false, reason: 'expired' };

    const terms: AiScheduleTerms = {
      chainId: context.chainId,
      owner: context.owner,
      intervalSeconds: draft.intervalSeconds,
      checks: draft.checks,
      maxRuns: draft.maxRuns,
      trigger: draft.trigger,
      action: draft.action,
      gasWanted,
      gasFee,
      maxDeposit,
      ...(tokenCap ? { tokenCap } : {}),
    };
    const id = aiScheduleId(terms, draft.id);
    const { privateKey, publicKey, address } = await chain.createKey();
    const schedule: AiSchedule = {
      ...terms,
      id,
      accountId: context.accountId,
      rpcUrl: context.rpcUrl,
      fallbackRpcUrl: context.fallbackRpcUrl,
      sessionAddress: address,
      sessionPublicKey: publicKey,
      sessionExpiresAt: Math.floor(now / 1000) + APPROVAL_SECONDS + terms.intervalSeconds * terms.checks + GRACE_SECONDS,
      state: 'preparing',
      nextSlot: 0,
      completed: 0,
      attempts: 0,
      createdAt: now,
      updatedAt: now,
      approveBy: Math.min(draft.expiresAt, now + APPROVAL_SECONDS * 1000),
    };
    let refusal: 'already_started' | 'too_many' | 'wallet_locked' | undefined;
    await updateSchedules(async ({ schedules, secrets }) => {
      const previous = schedules.find(item => item.id === id);
      // Read here, so that a password change seals it again or is over already.
      const vaultKey = await this.options.getVaultKey();
      if (!vaultKey) refusal = 'wallet_locked';
      else if (previous && previous.state !== 'preparing') refusal = 'already_started';
      else if (schedules.filter(isRunning).length >= MAX_RUNNING_SCHEDULES) refusal = 'too_many';
      if (refusal || !vaultKey) return null;
      const sealed = await sealSecret({ id, privateKey, terms }, vaultKey);
      return {
        schedules: [schedule, ...schedules.filter(item => item !== previous)]
          .filter((item, index) => index < MAX_RECORDS || !isOver(item) || isStillNeeded(item, now, settled)),
        secrets: { ...secrets, [id]: sealed },
      };
    });
    return refusal ? { ok: false, reason: refusal } : { ok: true, schedule };
  };

  /**
   * Ended ones whose creation failed, or can no longer get on chain as the account has used its
   * sequence, whose open removals the account has passed, and whose session is not on chain.
   * Asked only when records are about to be dropped. A read that fails settles nothing.
   */
  private settledRecords = async (): Promise<Settled> => {
    const { chain } = this.options;
    const schedules = await readSchedules();
    if (schedules.length < MAX_RECORDS) return new Map();
    const accounts = new Map<string, AccountReads>();
    const readAccount = (item: AiSchedule): AccountReads => {
      const sequence = chain.accountSequence(item).catch(() => 0);
      // Listed after the sequence was read, or a session could be created in between.
      return { sequence, sessions: sequence.then(() => chain.sessions(item)).catch(() => null) };
    };
    const open = schedules.filter(item => isOver(item) && (mayHaveSession(item) || hasOpenRemoval(item)));
    const settled = await Promise.all(open.map(async (item) => {
      const { id, owner, rpcUrl, sessionAddress, createHash = '', createSequence = 0, openRemovals = [] } = item;
      const key = `${owner} ${rpcUrl}`;
      const account = accounts.get(key) ?? readAccount(item);
      accounts.set(key, account);
      const { sequence } = account;
      const isCreationSettled = !hasOpenCreation(item) || await sequence > createSequence
        || await chain.lookup(item, createHash).catch(() => 'not_found') === 'failed';
      const isRemovalSettled = !hasOpenRemoval(item)
        || await sequence > Math.max(...openRemovals.map(removal => removal.sequence));
      const isSessionGone = !mayHaveSession(item) || (await account.sessions)?.includes(sessionAddress) === false;
      return isCreationSettled && isRemovalSettled && isSessionGone
        ? [[id, new Set(openRemovals.map(removal => removal.id))] as const]
        : [];
    }));
    return new Map(settled.flat());
  };

  /**
   * The gate right before the session is created: broadcast only when it returned true.
   * `allowances` are the tokens whose allowance the cleanups in the same transaction set.
   * The own token of a swap always counts. `createCost` is the GNOT that transaction takes,
   * and `createSequence` the account sequence it was signed with.
   */
  public approve = async (
    id: string, sessionAddress: string, hash: string, allowances: string[], createCost = 0, createSequence = 0,
  ): Promise<boolean> => {
    const isAmount = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;
    if (!HASH.test(hash) || !Array.isArray(allowances) || !isAmount(createCost) || !isAmount(createSequence)) return false;
    return this.change(id, async (schedule, all) => {
      const allowed = await this.options.isAllowed(schedule.owner);
      const selection = await this.options.getSelection();
      const tokens = schedule.action.kind === 'swap' ? [...allowances, schedule.action.inputToken] : allowances;
      return schedule.state === 'preparing'
        && schedule.sessionAddress === sessionAddress
        && !isApprovalOver(schedule, this.now())
        && all.filter(isRunning).length < MAX_RUNNING_SCHEDULES
        && allowed
        && !selection.locked
        && selection.accountId === schedule.accountId
        && selection.chainId === schedule.chainId
        && selection.rpcUrl === schedule.rpcUrl
        && !isAllowanceStale(all, schedule, tokens, schedule.createdAt)
        // Its balance checks, made after `createdAt`, may have missed what was approved since.
        // Also when that one ended: the transaction that creates it was sent and costs GNOT.
        && !all.some(item => item.owner === schedule.owner && item.chainId === schedule.chainId
          && (item.approvedAt ?? 0) >= schedule.createdAt)
        ? { state: 'starting', createHash: hash, createCost, createSequence, approvedAt: this.now() }
        : null;
    });
  };

  /** Deletes the key, so nothing more can be signed. A run already sent cannot be taken back. */
  public stop = (id: string): Promise<boolean> =>
    this.withdrawn(() => this.change(id, schedule => (isOver(schedule) ? null : { state: 'stopped' })));

  /** For an approved transaction that was never broadcast: it creates nothing and costs nothing. */
  public releaseUnsent = (id: string, hash: string): Promise<boolean> =>
    this.change(id, schedule => (schedule.createHash === hash
      ? { createCost: 0, ...(isOver(schedule) ? {} : { state: 'stopped' }) }
      : null));

  /** The approval was closed before anything was broadcast. */
  public discard = async (id: string, sessionAddress: string): Promise<void> => {
    await updateSchedules(({ schedules, secrets }) => {
      const schedule = schedules.find(item => item.id === id);
      if (schedule?.sessionAddress !== sessionAddress || schedule.state !== 'preparing') return null;
      const { [id]: _, ...rest } = secrets;
      return { schedules: schedules.filter(item => item !== schedule), secrets: rest };
    });
  };

  public clear = (): Promise<void> => this.withdrawn(clearSchedules);

  /** Voids every check for a send that is under way. */
  public withdraw = (): void => {
    this.withdrawals += 1;
  };

  /** Also counted after the write, as a check may have read the schedules right before it. */
  private withdrawn = async <T>(write: () => Promise<T>): Promise<T> => {
    this.withdraw();
    try {
      return await write();
    }
    finally {
      this.withdraw();
    }
  };

  /** Called for every alarm. While the wallet is locked it only ends what is not allowed any more. */
  public tick = (): Promise<void> => {
    // The one under way may have read what this one is about.
    if (this.ticking) this.isStale = true;
    this.ticking ??= this.runAll().finally(() => {
      this.ticking = null;
    });
    return this.ticking;
  };

  private runAll = async (): Promise<void> => {
    do {
      this.isStale = false;
      await this.run();
    } while (this.isStale);
  };

  private run = async (): Promise<void> => {
    for (const schedule of (await readSchedules()).filter(item => !isOver(item) || item.pending)) {
      await this.advance(schedule).catch(console.warn);
    }
  };

  private advance = async (schedule: AiSchedule): Promise<void> => {
    if (schedule.state === 'preparing') {
      if (isApprovalOver(schedule, this.now())) {
        await this.discard(schedule.id, schedule.sessionAddress);
      }
      return;
    }
    let isRefused = false;
    if (!isOver(schedule)) {
      // Null when it cannot be read: that ends nothing.
      const allowed = await this.options.isAllowed(schedule.owner).catch((error) => {
        console.warn(error);
        return null;
      });
      isRefused = allowed === false;
      if (isRefused && !(await this.options.isEnabled())) {
        await this.end(schedule, 'disabled');
        return;
      }
      // What was already sent is still looked for, and `mayRun` refuses any other send.
      if (allowed === null && schedule.state !== 'starting' && !schedule.pending) return;
    }
    // Removing an account takes its consent too. Which of the two it is shows once unlocked.
    if (!(await this.options.getVaultKey())) return;
    if (!isOver(schedule) && !(await this.options.hasAccount(schedule.accountId))) {
      // It may just have been locked, which hides the accounts.
      if (await this.options.getVaultKey()) await this.end(schedule, 'account_removed');
      return;
    }
    if (isRefused) {
      await this.end(schedule, 'disabled');
      return;
    }
    if (schedule.state === 'starting') return this.start(schedule);
    if (schedule.pending) return this.settle(schedule, schedule.pending);
    return this.act(schedule);
  };

  private start = async (schedule: AiSchedule): Promise<void> => {
    const { chain } = this.options;
    // Its session can no longer be created, so it ends soon even when no node answers.
    const isExpired = this.now() >= schedule.sessionExpiresAt * 1000;
    let isUnread = false;
    const sequence = await chain.sequence(schedule).catch((error) => {
      if (!isExpired) throw error;
      isUnread = true;
      return null;
    });
    if (sequence !== null) {
      // Not later than its session allows, so that every check is made while it lives.
      const latest = (schedule.sessionExpiresAt - schedule.intervalSeconds * schedule.checks) * 1000;
      const started: Change = { state: 'active', startAt: Math.min(this.now(), latest), attempts: 0 };
      const changed = await this.change(schedule.id, current => (current.state === 'starting' ? started : null));
      if (changed) await this.act({ ...schedule, ...started });
      return;
    }
    if (isExpired) {
      const attempts = isUnread ? nextLateAttempt(schedule.attempts) : null;
      if (attempts === null) await this.end(schedule, 'not_created');
      else await this.change(schedule.id, () => ({ attempts }));
      return;
    }
    const failed = await chain.lookup(schedule, schedule.createHash ?? '') === 'failed';
    if (failed || schedule.attempts + 1 >= MAX_ATTEMPTS) await this.end(schedule, 'not_created');
    else await this.change(schedule.id, () => ({ attempts: schedule.attempts + 1 }));
  };

  /**
   * Finds out whether the last run got on chain. Only this key moves the sequence of its
   * session, so an unchanged sequence proves that it did not.
   */
  private settle = async (schedule: AiSchedule, pending: NonNullable<AiSchedule['pending']>): Promise<void> => {
    const { chain } = this.options;
    const same = (current: AiSchedule): boolean => current.pending?.hash === pending.hash;
    // Nothing of it can get on chain any more, so what is not found now stays unknown.
    const isExpired = this.now() >= schedule.sessionExpiresAt * 1000 + FRESH_MS;
    let hash = pending.hash;
    let isUnread = false;
    const lookup = (item: string): ReturnType<ScheduleChain['lookup']> => chain.lookup(schedule, item).catch((error) => {
      if (!isExpired) throw error;
      isUnread = true;
      return 'not_found';
    });
    let result = await lookup(hash);
    let sequence: number | null = null;
    if (result === 'not_found') {
      // Afterwards it decides nothing any more.
      if (!isExpired) sequence = await chain.sequence(schedule);
      if (isExpired || (sequence !== null && sequence > schedule.completed)) {
        for (const earlier of pending.earlier) {
          if (result !== 'not_found') break;
          hash = earlier;
          result = await lookup(hash);
        }
      }
    }
    if (result === 'confirmed') {
      const next = { completed: schedule.completed + 1, pending: undefined, lastHash: hash, attempts: 0 };
      const changed = await this.change(schedule.id, current => (same(current) ? next : null));
      if (changed && !isOver(schedule)) await this.act({ ...schedule, ...next });
      return;
    }
    if (result === 'failed') {
      await this.end(schedule, 'run_failed', { pending: undefined, lastHash: hash });
      return;
    }

    const lateAttempts = isUnread ? nextLateAttempt(pending.attempts) : null;
    if (lateAttempts !== null) {
      // The computer may just have woken up, before its network did.
      await this.change(schedule.id, current => (same(current) ? { pending: { ...pending, attempts: lateAttempts } } : null));
      return;
    }
    const landed = sequence !== null && sequence > schedule.completed;
    if (isExpired || ((isOver(schedule) || landed) && pending.attempts + 1 >= MAX_ATTEMPTS)) {
      await this.giveUp(schedule, pending.hash);
      return;
    }
    if (sequence === null && !isOver(schedule)) {
      await this.end(schedule, 'session_missing');
      return;
    }
    const isFresh = this.now() < pending.signedAt + FRESH_MS;
    if (isOver(schedule) || landed || isFresh) {
      let again = false;
      await this.change(schedule.id, async (current) => {
        if (!same(current)) return null;
        // It may have been stopped or locked while the chain was asked.
        again = !landed && isFresh && current.state === 'active' && await this.mayRun(current)
          && this.isTimely(current, pending.signedAt);
        return { pending: { ...pending, attempts: pending.attempts + 1 } };
      });
      const maySend = (): Promise<boolean> => this.maySend(schedule, pending);
      if (again && await maySend()) await chain.broadcast(schedule, pending.tx, maySend).catch(() => undefined);
      return;
    }
    await this.act(schedule);
  };

  /** Signing and storing take time, and the computer may have slept meanwhile. */
  private isTimely = (schedule: AiSchedule, signedAt: number): boolean =>
    this.now() < windowEnd(schedule) && this.now() - signedAt <= FRESH_MS;

  /** The vault key comes last: a lock wins against everything read before it. */
  private mayRun = async ({ owner, accountId }: AiSchedule): Promise<boolean> =>
    await this.options.isAllowed(owner)
    && await this.options.hasAccount(accountId)
    && (await this.options.getVaultKey()) !== null;

  /**
   * Whether a node may get a signed run now. Asked right before every request, since the wallet may be
   * locked or the schedule stopped at any time, also while this reads. So the last line awaits nothing.
   */
  private isPermitted = async (
    { id }: AiSchedule,
    matches: (current: AiSchedule) => boolean = () => true,
  ): Promise<boolean> => {
    try {
      const { withdrawals } = this;
      const isStillUnlocked = await this.options.getUnlockCheck();
      const current = (await readSchedules()).find(item => item.id === id);
      if (!isStillUnlocked || current?.state !== 'active' || !(await this.mayRun(current))) return false;
      return isStillUnlocked() && withdrawals === this.withdrawals && matches(current);
    }
    catch {
      return false;
    }
  };

  /** Whether a stored run may be sent now. */
  private maySend = (schedule: AiSchedule, { hash, signedAt }: { hash: string; signedAt: number }): Promise<boolean> =>
    this.isPermitted(schedule, current => current.pending?.hash === hash && this.isTimely(current, signedAt));

  /** Checks the condition once in every interval and makes a run when it is met. */
  private act = async (schedule: AiSchedule): Promise<void> => {
    const { chain } = this.options;
    const { trigger, pending, completed } = schedule;
    const intervalMs = schedule.intervalSeconds * 1000;
    const startAt = schedule.startAt ?? 0;
    const began = this.now();
    const slot = Math.floor((began - startAt) / intervalMs);
    if (completed >= schedule.maxRuns || slot >= schedule.checks) {
      await this.end(schedule);
      return;
    }
    const isLate = began - startAt - slot * intervalMs > Math.max(MIN_LATENESS_MS, intervalMs / 2);
    if (slot < schedule.nextSlot || (trigger.kind === 'interval' && isLate)) return;

    const vaultKey = await this.options.getVaultKey();
    if (!vaultKey) return;
    const secret = await openSecret(schedule.id, vaultKey);
    if (!secret) {
      // A password change encrypts it again a moment after the password itself.
      if (schedule.attempts + 1 >= KEY_ATTEMPTS) await this.end(schedule, 'key_lost');
      else await this.change(schedule.id, () => ({ attempts: schedule.attempts + 1 }));
      return;
    }
    const { terms } = secret;
    if (slot >= terms.checks || completed >= terms.maxRuns) {
      await this.end(schedule);
      return;
    }

    let price: string | undefined;
    let signed: { hash: string; tx: string };
    try {
      const check = await chain.check(terms, began);
      ({ price } = check);
      if (!check.met) {
        await this.wait(schedule, slot, price === undefined ? 'no_price' : 'not_met', price);
        return;
      }
      signed = await chain.sign(schedule, secret, {
        sequence: completed,
        now: began,
        isUnlocked: async () => (await this.options.getVaultKey()) !== null,
        maySimulate: () => this.isPermitted(schedule),
      });
    }
    catch (error) {
      const isRefusal = error instanceof ScheduleRunError && (error.reason === 'rejected' || error.reason === 'insufficient_funds');
      if (error instanceof ScheduleWaitError) await this.wait(schedule, slot, error.wait, price);
      // A condition may stay met for long, so one refusal does not end it.
      else if (isRefusal && terms.trigger.kind !== 'interval') await this.wait(schedule, slot, 'refused', price);
      else if (error instanceof ScheduleRunError) await this.end(schedule, error.reason);
      else console.warn(error);
      return;
    }
    // Stored first, so that a crash after it can only send these bytes again.
    const accepted = await this.change(schedule.id, async (current) => {
      if (
        current.state !== 'active' || current.nextSlot !== schedule.nextSlot
        || current.pending?.hash !== pending?.hash || !(await this.mayRun(current))
        || !this.isTimely(current, began)
      ) {
        return null;
      }
      const earlier = pending ? [...pending.earlier, pending.hash].filter(hash => hash !== signed.hash) : [];
      return {
        nextSlot: slot + 1,
        pending: { ...signed, signedAt: began, attempts: 0, earlier },
        attempts: 0,
        lastCheck: undefined,
      };
    });
    if (!accepted) return;
    const maySend = (): Promise<boolean> => this.maySend(schedule, { hash: signed.hash, signedAt: began });
    if (!(await maySend())) {
      // It was never sent, so its result must not be looked for.
      await this.change(schedule.id, current =>
        current.pending?.hash === signed.hash ? { nextSlot: schedule.nextSlot, pending } : null);
      return;
    }
    await chain.broadcast(schedule, signed.tx, maySend).catch(console.warn);
  };

  /** Leaves this interval without a run. Without a price it looks again before the next one. */
  private wait = async (schedule: AiSchedule, slot: number, wait: AiScheduleWait, price?: string): Promise<void> => {
    await this.change(schedule.id, (current) => {
      if (current.state !== 'active' || (wait === 'no_price' && current.lastCheck?.wait === wait)) return null;
      return {
        ...(wait === 'no_price' ? {} : { nextSlot: slot + 1 }),
        lastCheck: { at: this.now(), wait, ...(price ? { price } : {}) },
      };
    });
  };

  private giveUp = (schedule: AiSchedule, lastHash: string): Promise<void> =>
    this.end(schedule, 'result_unknown', { pending: undefined, lastHash, unconfirmed: true });

  /** Without a reason it is done. One that was over before keeps its state. */
  private end = async (schedule: AiSchedule, reason?: AiScheduleFailure, change: Change = {}): Promise<void> => {
    let ended: AiSchedule | undefined;
    await this.change(schedule.id, (current) => {
      if (isOver(current)) return current.pending && 'pending' in change ? change : null;
      const end: Change = reason ? { ...change, state: 'failed', reason } : { ...change, state: 'done' };
      ended = { ...current, ...end };
      return end;
    });
    if (ended) this.options.notify(ended);
  };

  /** Deletes the key together with the change that ends a schedule. */
  private change = (
    id: string,
    next: (current: AiSchedule, all: AiSchedule[]) => Change | null | Promise<Change | null>,
  ): Promise<boolean> =>
    updateSchedules(async ({ schedules, secrets }: ScheduleState) => {
      const current = schedules.find(item => item.id === id);
      const change = current && await next(current, schedules);
      if (!change) return null;
      const updated: AiSchedule = { ...current, ...change, updatedAt: this.now() };
      const { [id]: secret, ...rest } = secrets;
      return {
        schedules: schedules.map(item => (item === current ? updated : item)),
        secrets: isOver(updated) || !secret ? rest : secrets,
      };
    });
}
