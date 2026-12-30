import type { ScheduleAction, ScheduleTrigger } from '@adena-wallet/ai-sdk';

import { AiSchedule, AiScheduleFailure, AiScheduleLimit, AiScheduleWait } from './ai-schedule';
import type { AiScheduleRefusal } from './ai-schedule-messages';
import { MAX_RATE_LOSS_PERCENT, tokenSymbol } from './schedule-swap';
import { AiScheduleError } from './start-ai-schedule';
import { formatCoins, shortenAddress, transactionErrorText } from './transaction-text';

const FAILURE_TEXT: Record<AiScheduleFailure, string> = {
  not_created: 'The permission was not found on chain, so nothing was run.',
  insufficient_funds: 'There was not enough GNOT for the next run.',
  rejected: 'The network refused the next run. Its fee may have gone up, or a command cannot succeed any more.',
  run_failed: 'A run failed on chain. Its network fee may have been charged.',
  result_unknown: 'The result of the last run was not found. It may have been made, so check it first.',
  session_missing: 'The permission is no longer on chain.',
  account_removed: 'The account was removed from this wallet.',
  key_lost: 'The key of this schedule could not be opened.',
  no_balance: 'The account does not hold enough of the token to swap.',
  allowance_changed: 'GnoSwap may no longer spend enough of the token. Its allowance was changed or used elsewhere.',
  disabled: 'The AI features were turned off.',
};

const WAIT_TEXT: Record<AiScheduleWait, string> = {
  not_met: 'not met yet',
  no_price: 'there was no current price',
  no_quote: 'the pool gave no quote',
  bad_rate: `the swap was more than ${MAX_RATE_LOSS_PERCENT}% below the market price, or that was unknown`,
  refused: 'the network refused the run',
};

const UNITS: [number, string][] = [[86_400, 'day'], [3_600, 'hour'], [60, 'minute'], [1, 'second']];

/** `90` → `1 minute 30 seconds` */
export const durationText = (seconds: number): string => {
  const parts: string[] = [];
  let rest = seconds;
  for (const [size, name] of UNITS) {
    const amount = Math.floor(rest / size);
    if (amount > 0) parts.push(`${amount} ${name}${amount === 1 ? '' : 's'}`);
    rest %= size;
  }
  return parts.join(' ') || '0 seconds';
};

export const intervalText = (seconds: number): string => `Every ${durationText(seconds).replace(/^1 (\w+)$/, '$1')}`;

export const NOT_STOPPED_TEXT = 'Adena could not confirm that this schedule stopped, so it may still run. Try again.';

export const REMOVAL_UNCONFIRMED_TEXT = 'Adena could not confirm that the permission was removed.';

export const failureText = (schedule: Pick<AiSchedule, 'reason'>): string =>
  schedule.reason ? FAILURE_TEXT[schedule.reason] : 'It was stopped.';

export const LIMIT_TEXT: Record<AiScheduleLimit, string> = {
  interval: 'Adena checks and runs once a minute at most.',
  count: 'A repeated schedule needs at least two runs.',
  duration: 'A repeated schedule can run for 24 hours at most.',
  watch: 'Adena can wait for a condition for 30 days at most.',
  messages: 'One run can have 8 commands at most.',
  coins: 'A schedule can send no coins other than GNOT.',
  slippage: 'A scheduled swap can allow 10% slippage at most.',
  all: 'Swapping everything you hold can run only once.',
  allowance: 'A schedule cannot let others spend your tokens.',
  transfer: 'Adena cannot check how many tokens this schedule sends.',
  total: 'One schedule can cost 100 GNOT at most, network fees and storage deposits included.',
};

export const refusalText = (reason: AiScheduleRefusal): string => {
  switch (reason) {
    case 'wallet_locked':
      return 'Unlock your wallet and try again.';
    case 'disabled':
      return 'The AI features are turned off.';
    case 'limit':
      return 'This schedule is over the limits of Adena.';
    case 'expired':
      return 'This draft has expired. Ask the AI for a new one.';
    case 'already_started':
      return 'This draft was already used.';
    case 'too_many':
      return 'Three schedules are running. Stop one first.';
    case 'unsupported':
      return 'The selected account or network cannot run schedules.';
    case 'failed':
      return 'The schedule could not be prepared. Please try again.';
  }
};

/** For an approval or a removal that did not happen. */
export const scheduleErrorText = (error: unknown): string => {
  if (!(error instanceof AiScheduleError)) return transactionErrorText(error);
  switch (error.reason) {
    case 'fee':
      return 'The network could not simulate it, so its costs are unknown. Check your balance and the commands.';
    case 'balance':
      return 'Not enough GNOT for all runs and their costs.';
    case 'balance_reserved':
      return 'Your other schedules may still spend GNOT, so not enough is free for this one and its costs. Stop them or try again later.';
    case 'token_balance':
      return 'This account does not hold enough of the token for every run.';
    case 'token_reserved':
      return 'Your other schedules may still spend this token, so not enough is free for this one. Stop them or try again later.';
    case 'swap_quote':
      return 'GnoSwap gives no quote for this swap now. Ask the AI for a new one.';
    case 'swap_rate':
      return `The swap is more than ${MAX_RATE_LOSS_PERCENT}% below the market price now, or that price is unknown.`;
    case 'refused':
      return 'Nothing was sent. The approval expired, or the account, network, lock state or another schedule changed. Try again.';
    case 'removal_rejected':
      // It may have failed inside a block, which costs the fee.
      return 'The network refused the removal. A network fee may have been charged.';
    case 'limit':
      return error.limit ? LIMIT_TEXT[error.limit] : refusalText('limit');
    default:
      return refusalText(error.reason);
  }
};

/** `GNOT`, or the full key of a token, as anyone can choose a symbol. */
export const assetText = (asset: string): string => (asset === 'gno-land' ? 'GNOT' : asset);

export const conditionText = ({ asset, direction, usd }: Extract<ScheduleTrigger, { kind: 'price' }>): string =>
  `${assetText(asset)} is $${usd} or ${direction === 'at_or_above' ? 'more' : 'less'}`;

/** One line for lists and notifications. The card shows everything. */
export const actionText = (action: ScheduleAction): string => {
  if (action.kind === 'swap') {
    return `Swap ${action.amount === 'all' ? 'all ' : ''}${tokenSymbol(action.inputToken)} to ${tokenSymbol(action.outputToken)}`;
  }
  const [{ type, value }] = action.messages;
  if (action.messages.length > 1) return `${action.messages.length} commands`;
  return type === '/bank.MsgSend'
    ? `${formatCoins(value.amount)} to ${shortenAddress(value.to_address)}`
    : `${value.func} of ${value.pkg_path}`;
};

/** `3 of 60 runs made, 2 skipped` */
export const progressText = ({ completed, maxRuns, nextSlot, pending, state, trigger }: AiSchedule): string => {
  // A failed or stopped one may have used an interval for a run that was not made.
  const isCounted = trigger.kind === 'interval' && (state === 'active' || state === 'done');
  const skipped = !isCounted ? 0 : state === 'done' ? maxRuns - completed : nextSlot - completed;
  const rest = skipped - (pending ? 1 : 0);
  return `${completed} of ${maxRuns} run${maxRuns === 1 ? '' : 's'} made${rest > 0 ? `, ${rest} skipped` : ''}`;
};

/** `Last check at 10:32: $1.9, not met yet` */
export const checkText = ({ lastCheck }: Pick<AiSchedule, 'lastCheck'>): string | null => {
  if (!lastCheck) return null;
  const time = new Date(lastCheck.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `Last check at ${time}: ${lastCheck.price ? `$${lastCheck.price}, ` : ''}${WAIT_TEXT[lastCheck.wait]}.`;
};

/** `60%: GNS → wugnot (0.3% pool)`, one line for each route of a swap. */
export const routeText = ({ route, shares }: Extract<ScheduleAction, { kind: 'swap' }>): string => {
  const parts = shares.split(',');
  return route.split(',').map((path, index) => {
    const pools = path.split('*POOL*').map(pool => pool.split(':'));
    const hops = pools.map(([, to, fee]) => ` → ${tokenSymbol(to)} (${Number(fee) / 10_000}% pool)`);
    return `${parts[index]}%: ${tokenSymbol(pools[0][0])}${hops.join('')}`;
  }).join('\n');
};

/** What the browser notification says when a schedule ends by itself. */
export const scheduleNotice = (schedule: AiSchedule): { title: string; text: string } => {
  const text = `${actionText(schedule.action)}: ${progressText(schedule)}.`;
  if (schedule.state !== 'done') return { title: 'Schedule stopped', text: `${failureText(schedule)} ${text}` };
  return schedule.trigger.kind === 'price' && schedule.completed === 0
    ? { title: 'Schedule ended', text: `Its condition was not met while Adena was unlocked. ${text}` }
    : { title: 'Schedule finished', text };
};
