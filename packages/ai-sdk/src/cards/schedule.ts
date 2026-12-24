import { asRecord, isLabel, isPositiveInteger, JsonRecord, parseZonedDate } from '../guards';
import { parseTransactionMessages, TransactionMessage } from '../proposal/transaction';
import { CardParser } from './parser';

/** When a check leads to a run. To add one, add its type here and its reader below. */
export type ScheduleTrigger
  = | { kind: 'interval' }
    | {
      kind: 'price';
      /** An asset of the price feed: `gno-land` or a token key. */
      asset: string;
      provider: string;
      direction: 'at_or_above' | 'at_or_below';
      /** Plain decimal text. */
      usd: string;
    };

/** What a run does. */
export type ScheduleAction
  = | { kind: 'messages'; messages: TransactionMessage[] }
    | {
      /** Quoted by the wallet at each run, as an amount signed today would be out of date. */
      kind: 'swap';
      inputToken: string;
      outputToken: string;
      /** In base units, or everything the account holds at the run. */
      amount: string;
      route: string;
      shares: string;
      slippageBps: number;
    };

/**
 * Terms for doing something again and again, or once a condition is met. A draft
 * only: nothing runs until the user approves it in the wallet, which sets its own limits.
 */
export interface ScheduleCard {
  kind: 'schedule';
  id: string;
  /** Unix time in milliseconds after which the draft cannot be approved. */
  expiresAt: number;
  /** From one check to the next. Without a condition every check is a run. */
  intervalSeconds: number;
  checks: number;
  maxRuns: number;
  trigger: ScheduleTrigger;
  action: ScheduleAction;
}

export type ScheduleDraft = Omit<ScheduleCard, 'kind'>;

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const TOKEN = /^gno\.land\/r(?:\/[a-z0-9_-]+)+\.[A-Za-z0-9_-]+$/;
const PRICE = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,18})?$/;
const AMOUNT = /^[1-9]\d{0,18}$/;
const POOL = /^([^:]+):([^:]+):([1-9]\d{0,9})$/;
const MAX_ROUTES = 7;
const MAX_HOPS = 3;

export const isTokenKey = (value: unknown): value is string => typeof value === 'string' && TOKEN.test(value);

const readTrigger = (input: unknown): ScheduleTrigger | null => {
  const trigger = asRecord(input);
  if (trigger?.kind === 'interval') return { kind: 'interval' };
  if (trigger?.kind !== 'price') return null;
  const { asset, provider, direction, usd } = trigger;
  if (
    !(asset === 'gno-land' || isTokenKey(asset)) || !isLabel(provider, 40)
    || (direction !== 'at_or_above' && direction !== 'at_or_below')
    || typeof usd !== 'string' || !PRICE.test(usd) || !/[1-9]/.test(usd)
  ) {
    return null;
  }
  return { kind: 'price', asset, provider, direction, usd };
};

/** Every route must lead from the one token to the other, whatever is between them. */
const isRoute = (route: unknown, shares: unknown, from: string, to: string): boolean => {
  if (typeof route !== 'string' || typeof shares !== 'string') return false;
  const routes = route.split(',');
  const parts = shares.split(',');
  if (
    routes.length > MAX_ROUTES || parts.length !== routes.length
    || !parts.every(part => /^[1-9]\d{0,2}$/.test(part))
    || parts.reduce((sum, part) => sum + Number(part), 0) !== 100
  ) {
    return false;
  }
  return routes.every((text) => {
    const pools = text.split('*POOL*').map(pool => POOL.exec(pool));
    let current = from;
    return pools.length <= MAX_HOPS && pools.every((pool) => {
      if (!pool || pool[1] !== current || pool[2] === current || !isTokenKey(pool[2])) return false;
      current = pool[2];
      return true;
    }) && current === to;
  });
};

const readAction = (input: unknown, owner: string): ScheduleAction | null => {
  const action = asRecord(input);
  if (action?.kind === 'messages') {
    try {
      return { kind: 'messages', messages: parseTransactionMessages(action.messages, owner) };
    }
    catch {
      return null;
    }
  }
  if (action?.kind !== 'swap') return null;
  const { inputToken, outputToken, amount, route, shares, slippageBps } = action;
  if (
    !isTokenKey(inputToken) || !isTokenKey(outputToken) || inputToken === outputToken
    || typeof amount !== 'string' || !(amount === 'all' || AMOUNT.test(amount))
    || !isRoute(route, shares, inputToken, outputToken)
    || !Number.isSafeInteger(slippageBps) || (slippageBps as number) < 0 || (slippageBps as number) > 10_000
  ) {
    return null;
  }
  return {
    kind: 'swap',
    inputToken,
    outputToken,
    amount,
    route: route as string,
    shares: shares as string,
    slippageBps: slippageBps as number,
  };
};

/** Copies only known, valid terms. Null when one is missing, invalid or of a later version. */
export const parseScheduleDraft = (input: unknown, owner: string): ScheduleDraft | null => {
  const draft = asRecord(input);
  if (!draft) return null;
  const { id, expiresAt, intervalSeconds, checks, maxRuns } = draft;
  const trigger = readTrigger(draft.trigger);
  const action = readAction(draft.action, owner);
  if (
    !trigger || !action || typeof id !== 'string' || !ID.test(id)
    || typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)
    || !isPositiveInteger(intervalSeconds) || !isPositiveInteger(checks) || !isPositiveInteger(maxRuns)
    || maxRuns > checks || (trigger.kind === 'interval' && maxRuns !== checks)
  ) {
    return null;
  }
  return { id, expiresAt, intervalSeconds, checks, maxRuns, trigger, action };
};

const fromWire = (input: unknown): JsonRecord | null => {
  const action = asRecord(input);
  return action && {
    kind: action.kind,
    messages: action.messages,
    inputToken: action.input_token,
    outputToken: action.output_token,
    amount: action.amount,
    route: action.route,
    shares: action.shares,
    slippageBps: action.slippage_bps,
  };
};

export const parseSchedule: CardParser<ScheduleCard> = (artifact, { owner }) => {
  if (artifact.account !== owner) return null;
  const draft = parseScheduleDraft({
    id: artifact.id,
    expiresAt: parseZonedDate(artifact.expires_at),
    intervalSeconds: artifact.interval_seconds,
    checks: artifact.checks,
    maxRuns: artifact.max_runs,
    trigger: artifact.trigger,
    action: fromWire(artifact.action),
  }, owner);
  return draft && { kind: 'schedule', ...draft };
};
