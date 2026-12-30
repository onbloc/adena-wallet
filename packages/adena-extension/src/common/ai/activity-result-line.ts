import type { ChatThread } from '@adena-wallet/ai-sdk';

import type { AiActivity } from './ai-activity';
import { ACTIVITY_STATE_TEXT } from './transaction-text';

export interface ActivityResultLine {
  text: string;
  /** The transaction is on the chain and succeeded. */
  executed: boolean;
}

const GNOSWAP_ROUTER = /^gno\.land\/r\/gnoswap\/(?:v\d+\/)?router$/;

const formatTime = (time: number): string =>
  new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(time);

/** What a confirmed transaction did, as its line names it. */
export type ActivityAction = { action: 'send' | 'swap' } | { action: 'call'; func: string };

export const activityAction = ({ items }: AiActivity): ActivityAction => {
  const calls = items.flatMap(item => (item.kind === 'call' ? [item] : []));
  if (calls.some(({ realm, func }) => GNOSWAP_ROUTER.test(realm) && func.endsWith('SwapRoute'))) {
    return { action: 'swap' };
  }
  return calls.length === 0 ? { action: 'send' } : { action: 'call', func: calls[calls.length - 1].func };
};

const confirmedLine = (done: ActivityAction, time: number): ActivityResultLine => {
  if (done.action === 'swap') return { text: 'Swapped on GnoSwap · confirmed', executed: true };
  const text = done.action === 'call' ? `Called ${done.func} · confirmed` : `Sent · confirmed ${formatTime(time)}`;
  return { text, executed: true };
};

const toLine = (activity: AiActivity): ActivityResultLine => activity.state === 'confirmed'
  ? confirmedLine(activityAction(activity), activity.updatedAt)
  : { text: ACTIVITY_STATE_TEXT[activity.state], executed: false };

/** The line of the result kept on a thread, for a chat this device has no record of. */
export const threadResultLine = (
  { result, acted }: Pick<ChatThread, 'result' | 'acted'>,
): ActivityResultLine | undefined => {
  if (!result) return undefined;
  if (result.state === 'viewed') {
    return acted ? undefined : { text: 'Viewed · no action taken', executed: false };
  }
  if (result.state === 'confirmed') return confirmedLine(result, result.at);
  return { text: ACTIVITY_STATE_TEXT[result.state], executed: false };
};

/**
 * The record that stands for each chat: its latest transaction, or a declined one
 * when nothing else was done. By thread id.
 */
export const latestActivities = (activities: readonly AiActivity[]): Map<string, AiActivity> => {
  const latest = new Map<string, AiActivity>();
  const rank = ({ state }: AiActivity): number => (state === 'rejected' ? 0 : 1);
  for (const activity of activities) {
    const { threadId, state } = activity;
    if (!threadId || state === 'reviewing') continue;
    const kept = latest.get(threadId);
    const newer = !kept || rank(activity) > rank(kept)
      || (rank(activity) === rank(kept) && activity.updatedAt > kept.updatedAt);
    if (newer) latest.set(threadId, activity);
  }
  return latest;
};

/** What came of each chat, from the records of this device. By thread id. */
export const activityResultLines = (activities: readonly AiActivity[]): Map<string, ActivityResultLine> =>
  new Map([...latestActivities(activities)].map(([threadId, activity]) => [threadId, toLine(activity)]));
