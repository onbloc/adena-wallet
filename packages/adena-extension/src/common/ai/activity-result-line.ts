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

const confirmedText = ({ items, updatedAt }: AiActivity): string => {
  const calls = items.flatMap(item => (item.kind === 'call' ? [item] : []));
  if (calls.some(({ realm, func }) => GNOSWAP_ROUTER.test(realm) && func.endsWith('SwapRoute'))) {
    return 'Swapped on GnoSwap · confirmed';
  }
  return calls.length === 0
    ? `Sent · confirmed ${formatTime(updatedAt)}`
    : `Called ${calls[calls.length - 1].func} · confirmed`;
};

const toLine = (activity: AiActivity): ActivityResultLine => activity.state === 'confirmed'
  ? { text: confirmedText(activity), executed: true }
  : { text: ACTIVITY_STATE_TEXT[activity.state], executed: false };

/**
 * What came of each chat, from the records of this device: the latest transaction,
 * or a declined one when nothing else was done. By thread id.
 */
export const activityResultLines = (activities: readonly AiActivity[]): Map<string, ActivityResultLine> => {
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
  return new Map([...latest].map(([threadId, activity]) => [threadId, toLine(activity)]));
};
