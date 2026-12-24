import type { TransactionOutcome } from '@adena-wallet/ai-sdk';
import type { AiAccount } from '@common/provider/ai/ai-context';

import { activityAction } from './activity-result-line';
import { AiActivity, deviceActivitySource } from './ai-activity';

// An outcome found while the wallet was closed is still written when it opens within this time.
const RECENT_MS = 7 * 24 * 60 * 60 * 1000;

/** What the thread lacks of a record of this device, or null. */
const missingOutcome = (
  activity: AiActivity,
  outcomes: readonly TransactionOutcome[],
): TransactionOutcome | null => {
  const { state, proposalId, updatedAt: at } = activity;
  if (state === 'reviewing') return null;
  const noted = (name: TransactionOutcome['state']): number =>
    outcomes.find(outcome => outcome.proposalId === proposalId && outcome.state === name)?.at ?? 0;
  const unsentAt = noted('unsent');
  // Only what a window told as sent needs taking back.
  if (state === 'rejected') {
    const told = [noted('submitted'), noted('unknown')].some(sentAt => sentAt > unsentAt && sentAt <= at);
    return told ? { state: 'unsent', at, proposalId } : null;
  }
  // Noted already, unless it was sent again after turning out unsent.
  const notedAt = noted(state);
  if (notedAt > 0 && (notedAt > unsentAt || at <= unsentAt)) return null;
  return state === 'confirmed'
    ? { state, at, proposalId, ...activityAction(activity) }
    : { state, at, proposalId };
};

/**
 * Adds to the threads what the records of this device hold, for its other devices.
 * `written` remembers what was looked at, so a thread is read once for each change.
 * A failure is left for the next change.
 */
export const syncThreadResults = async (
  { ai, identity }: Pick<AiAccount, 'ai' | 'identity'>,
  written: Map<string, string>,
  signal: AbortSignal,
): Promise<void> => {
  const threads = new Map<string, AiActivity[]>();
  for (const activity of await deviceActivitySource.list(identity)) {
    const { threadId, state, updatedAt } = activity;
    if (!threadId || state === 'reviewing' || Date.now() - updatedAt >= RECENT_MS) continue;
    threads.set(threadId, [...(threads.get(threadId) ?? []), activity]);
  }
  for (const [threadId, records] of threads) {
    const seen = records.map(({ proposalId, state }) => `${proposalId}|${state}`).sort().join();
    if (signal.aborted) return;
    if (written.get(threadId) === seen) continue;
    try {
      const { result, outcomes = [] } = await ai.threads.get(identity, threadId, signal);
      // A thread without a result is from an older wallet, which may have acted on it elsewhere.
      for (const record of result ? records : []) {
        const missing = missingOutcome(record, outcomes);
        if (missing) await ai.threads.addOutcome(identity, threadId, missing, signal);
      }
      written.set(threadId, seen);
    }
    catch (error) {
      if (!signal.aborted) console.warn(error);
    }
  }
};

/**
 * Something was approved in a chat that no transaction record describes, such as a
 * schedule, so the chat is no longer one where nothing was done. A thread without a
 * result is left alone: it is one of an older wallet.
 */
export const markThreadActed = async (
  { ai, identity }: Pick<AiAccount, 'ai' | 'identity'>,
  /** Read when the approval began: another chat can be open by the time it ends. */
  threadId: string | null,
): Promise<void> => {
  if (!threadId) return;
  try {
    const { result } = await ai.threads.get(identity, threadId);
    if (result) await ai.threads.setActed(identity, threadId);
  }
  catch (error) {
    console.warn(error);
  }
};
