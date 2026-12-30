import type { ScheduleAction, ScheduleDraft, ScheduleTrigger } from '@adena-wallet/ai-sdk';
import { GNOT_TOKEN } from '@common/constants/token.constant';

import { ROUTER_PATH } from './schedule-swap';

export const MIN_INTERVAL_SECONDS = 60;
const DAY_SECONDS = 24 * 60 * 60;
export const MAX_REPEAT_SECONDS = DAY_SECONDS;
/** A condition may take long to come, and until then nothing is signed. */
export const MAX_WATCH_SECONDS = 30 * DAY_SECONDS;
export const MAX_MESSAGES = 8;
export const MAX_SLIPPAGE_BPS = 1_000;
/** The GNOT that one schedule may cost, network fees and storage deposits included. */
export const MAX_TOTAL_UGNOT = BigInt(100_000_000);
export const MAX_RUNNING_SCHEDULES = 3;

/**
 * - preparing: shown for approval; its session is not on chain.
 * - starting: approved, waiting for its session.
 * - active: the background checks and runs it while the wallet is unlocked.
 * - done, stopped, failed: over. The session key is deleted.
 */
export type AiScheduleState = 'preparing' | 'starting' | 'active' | 'done' | 'stopped' | 'failed';

export type AiScheduleFailure
  = | 'not_created'
    | 'insufficient_funds'
    | 'rejected'
    | 'run_failed'
    | 'result_unknown'
    | 'session_missing'
    | 'account_removed'
    | 'key_lost'
    | 'no_balance'
    | 'allowance_changed'
    | 'disabled';

/** Why a check did not lead to a run. The next check looks again. */
export type AiScheduleWait = 'not_met' | 'no_price' | 'no_quote' | 'bad_rate' | 'refused';

/** The same for every run, so that the most it can cost is known before the approval. */
export interface AiScheduleRunLimits {
  gasWanted: number;
  gasFee: number;
  /** Storage deposit of one run, in ugnot. */
  maxDeposit: number;
  /** The most a swap schedule may spend of its token, in base units. */
  tokenCap?: string;
}

/** What the user approves. The background signs from a sealed copy of it. */
export interface AiScheduleTerms extends AiScheduleRunLimits {
  chainId: string;
  owner: string;
  intervalSeconds: number;
  checks: number;
  maxRuns: number;
  trigger: ScheduleTrigger;
  action: ScheduleAction;
}

export interface AiSchedulePending {
  hash: string;
  /** The signed transaction. */
  tx: string;
  signedAt: number;
  attempts: number;
  /** Replaced ones with the same sequence: at most one of them all gets on chain. */
  earlier: string[];
}

export interface AiSchedule extends AiScheduleTerms {
  /** One draft of the AI is started at most once. */
  id: string;
  accountId: string;
  rpcUrl: string;
  fallbackRpcUrl?: string;
  sessionAddress: string;
  /** Hex. */
  sessionPublicKey: string;
  /** Unix time in seconds. */
  sessionExpiresAt: number;
  state: AiScheduleState;
  reason?: AiScheduleFailure;
  /** Unix time in milliseconds, like the times below. */
  startAt?: number;
  /** The first check that has not been made. Missed ones are skipped, never made up for. */
  nextSlot: number;
  /** Runs found on chain. It is also the sequence of the session for the next one. */
  completed: number;
  pending?: AiSchedulePending;
  /** It ended without finding out whether its last run got on chain. */
  unconfirmed?: boolean;
  lastCheck?: { at: number; wait: AiScheduleWait; price?: string };
  createHash?: string;
  /** Fee and storage deposit of that transaction, in ugnot. */
  createCost?: number;
  /** The account sequence that transaction was signed with. */
  createSequence?: number;
  /**
   * Removals of its session that no node confirmed, one for each attempt, also from other windows.
   * One may be taken until the account passes its sequence.
   */
  openRemovals?: { id: string; sequence: number }[];
  /** When it left `preparing`. */
  approvedAt?: number;
  /** How often the start or the key was looked for. */
  attempts: number;
  lastHash?: string;
  createdAt: number;
  updatedAt: number;
  /** From then on it cannot be approved. Records of an earlier version have none. */
  approveBy?: number;
}

export const aiScheduleId = ({ chainId, owner }: Pick<AiScheduleTerms, 'chainId' | 'owner'>, draftId: string): string =>
  [chainId, owner, draftId].join('|');

export const isRunning = ({ state }: Pick<AiSchedule, 'state'>): boolean => state === 'starting' || state === 'active';

export const isOver = ({ state }: Pick<AiSchedule, 'state'>): boolean =>
  state === 'done' || state === 'stopped' || state === 'failed';

/** Without a deadline it is over. */
export const isApprovalOver = ({ approveBy = 0 }: Pick<AiSchedule, 'approveBy'>, now: number): boolean => now >= approveBy;

const coinsOf = (action: ScheduleAction): string[] =>
  action.kind === 'messages'
    ? action.messages.map(({ type, value }) => (type === '/bank.MsgSend' ? value.amount : value.send)).filter(Boolean)
    : [];

const UGNOT = new RegExp(`^([1-9]\\d*)${GNOT_TOKEN.denom}$`);

/** The GNOT one run sends, without its fee and storage deposit. */
export const sentUgnot = (action: ScheduleAction): bigint =>
  coinsOf(action).reduce((sum, coins) => sum + BigInt(UGNOT.exec(coins)?.[1] ?? 0), BigInt(0));

/** Each call of a run has the storage deposit limit for itself. */
const callCount = (action: ScheduleAction): number =>
  action.kind === 'swap' ? 1 : action.messages.filter(({ type }) => type === '/vm.m_call').length;

/** What these hand over is spent later by others, so no number of runs limits it. */
const ALLOWANCES = ['Approve', 'IncreaseAllowance', 'SetApprovalForAll', 'TransferFrom'];

/** The tokens one run sends by their realm, or null when a transfer is not a GRC20 `Transfer(to, amount)`. */
export const sentTokens = (action: ScheduleAction): Map<string, bigint> | null => {
  const sent = new Map<string, bigint>();
  if (action.kind !== 'messages') return sent;
  for (const { type, value } of action.messages) {
    if (type !== '/vm.m_call' || value.func !== 'Transfer') continue;
    const amount = value.args?.length === 2 ? value.args[1] : '';
    if (!/^[1-9]\d{0,18}$/.test(amount)) return null;
    sent.set(value.pkg_path, (sent.get(value.pkg_path) ?? BigInt(0)) + BigInt(amount));
  }
  return sent;
};

/** When its last check is over. Nothing may be sent for it from then on. */
export const windowEnd = ({ startAt = 0, intervalSeconds, checks }: AiSchedule): number =>
  startAt + intervalSeconds * checks * 1000;

/** Whether an allowance worked out at `since` would take away what a schedule approved later needs. */
export const isAllowanceStale = (
  schedules: AiSchedule[],
  { chainId, owner }: Pick<AiScheduleTerms, 'chainId' | 'owner'>,
  tokens: string[],
  since: number,
): boolean =>
  schedules.some(item => isRunning(item) && item.chainId === chainId && item.owner === owner
    && item.action.kind === 'swap' && tokens.includes(item.action.inputToken) && (item.approvedAt ?? 0) >= since);

export const totalUgnot = (
  { action, maxRuns, gasFee, maxDeposit }: Pick<AiScheduleTerms, 'action' | 'maxRuns' | 'gasFee' | 'maxDeposit'>,
): bigint => (sentUgnot(action) + BigInt(gasFee) + BigInt(maxDeposit) * BigInt(callCount(action))) * BigInt(maxRuns);

/** What its session may do, as narrow as the chain allows. */
export const allowPaths = (action: ScheduleAction): string[] =>
  action.kind === 'swap'
    ? [`vm/exec:${ROUTER_PATH}`]
    : [...new Set(action.messages.map(({ type, value }) =>
        type === '/bank.MsgSend' ? 'bank/send' : `vm/exec:${value.pkg_path}`))];

export type AiScheduleLimit = 'interval' | 'count' | 'duration' | 'watch' | 'messages' | 'coins' | 'slippage' | 'total' | 'all' | 'allowance' | 'transfer';

/** The limit the terms break, or null. Checked by the card and again by the background. */
export const brokenLimit = (
  terms: Pick<ScheduleDraft, 'intervalSeconds' | 'checks' | 'maxRuns' | 'trigger' | 'action'>,
  { gasFee, maxDeposit }: Pick<AiScheduleRunLimits, 'gasFee' | 'maxDeposit'> = { gasFee: 0, maxDeposit: 0 },
): AiScheduleLimit | null => {
  const { intervalSeconds, checks, maxRuns, trigger, action } = terms;
  if (intervalSeconds < MIN_INTERVAL_SECONDS) return 'interval';
  if (trigger.kind === 'interval') {
    if (checks < 2) return 'count';
    if (intervalSeconds * (checks - 1) > MAX_REPEAT_SECONDS) return 'duration';
  }
  else if (intervalSeconds * checks > MAX_WATCH_SECONDS) {
    return 'watch';
  }
  if (action.kind === 'messages' && action.messages.length > MAX_MESSAGES) return 'messages';
  if (action.kind === 'messages' && action.messages.some(({ type, value }) => type === '/vm.m_call' && ALLOWANCES.includes(value.func))) {
    return 'allowance';
  }
  if (!sentTokens(action)) return 'transfer';
  // A second run would have no approved amount left.
  if (action.kind === 'swap' && action.amount === 'all' && maxRuns !== 1) return 'all';
  if (action.kind === 'swap' && action.slippageBps > MAX_SLIPPAGE_BPS) return 'slippage';
  if (coinsOf(action).some(coins => !UGNOT.test(coins))) return 'coins';
  return totalUgnot({ ...terms, gasFee, maxDeposit }) > MAX_TOTAL_UGNOT ? 'total' : null;
};
