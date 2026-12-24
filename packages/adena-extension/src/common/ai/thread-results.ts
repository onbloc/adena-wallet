import type { ThreadResult } from '@adena-wallet/ai-sdk';
import type { AiAccount } from '@common/provider/ai/ai-context';

import { activityAction, latestActivities } from './activity-result-line';
import { AiActivity, deviceActivitySource } from './ai-activity';

// An outcome found while the wallet was closed is still written when it opens within this time.
const RECENT_MS = 7 * 24 * 60 * 60 * 1000;

/** Null when nothing was sent. */
const resultOf = (activity: AiActivity): ThreadResult | null => {
  const { state, proposalId, updatedAt: at } = activity;
  if (state === 'submitted' || state === 'failed' || state === 'unknown') return { state, at, proposalId };
  return state === 'confirmed' ? { state, at, proposalId, ...activityAction(activity) } : null;
};

/**
 * What to write over the result of a thread, or null to leave it. `rejected` holds
 * when this device learned that a proposal was not sent.
 */
const nextResult = (
  current: ThreadResult | undefined,
  activity: AiActivity,
  rejected: ReadonlyMap<string, number>,
): ThreadResult | null => {
  // A thread without one is from an older wallet, which may have acted on it elsewhere.
  if (!current) return null;
  const next = resultOf(activity);
  if (current.state === 'viewed') return next;
  // Told as sent from here, and then it was not.
  const unsent = (current.state === 'submitted' || current.state === 'unknown')
    && current.at <= (rejected.get(current.proposalId) ?? 0);
  if (unsent) return next ?? { state: 'viewed' };
  // Another device can have written a later one.
  if (!next || next.state === 'viewed' || next.at <= current.at) return null;
  // It can still turn out unsent, which must not take an earlier result with it.
  if (next.state === 'submitted' && current.state !== 'submitted' && current.state !== 'unknown') return null;
  const same = 'proposalId' in current && 'proposalId' in next
    && current.proposalId === next.proposalId && current.state === next.state;
  return same ? null : next;
};

/**
 * Keeps the results on the threads in step with the records of this device, for its
 * other devices. `written` remembers what was looked at, so a thread is read once
 * for each state. A failure is left for the next change.
 */
export const syncThreadResults = async (
  { ai, identity }: Pick<AiAccount, 'ai' | 'identity'>,
  written: Map<string, string>,
  signal: AbortSignal,
): Promise<void> => {
  const activities = await deviceActivitySource.list(identity);
  const recent = new Set(activities
    .filter(({ updatedAt }) => Date.now() - updatedAt < RECENT_MS)
    .map(({ threadId }) => threadId));
  const rejected = new Map(activities
    .filter(({ state }) => state === 'rejected')
    .map(({ proposalId, updatedAt }) => [proposalId, updatedAt]));
  for (const [threadId, activity] of latestActivities(activities)) {
    const seen = `${activity.proposalId}|${activity.state}`;
    if (signal.aborted) return;
    if (!recent.has(threadId) || written.get(threadId) === seen) continue;
    try {
      const { result } = await ai.threads.get(identity, threadId, signal);
      const next = nextResult(result, activity, rejected);
      if (next) await ai.threads.setResult(identity, threadId, next, signal);
      written.set(threadId, seen);
    }
    catch (error) {
      if (!signal.aborted) console.warn(error);
    }
  }
};

/**
 * Something was approved in the open chat that no transaction record describes, such
 * as a schedule, so the chat is no longer one where nothing was done.
 */
export const markThreadActed = async (
  { ai, identity }: Pick<AiAccount, 'ai' | 'identity'>,
  /** Read when the approval began: another chat can be open by the time it ends. */
  threadId: string | null,
): Promise<void> => {
  if (!threadId) return;
  try {
    const { result } = await ai.threads.get(identity, threadId);
    if (result?.state !== 'viewed') return;
    await ai.threads.setResult(identity, threadId, { state: 'other', at: Date.now() });
  }
  catch (error) {
    console.warn(error);
  }
};
