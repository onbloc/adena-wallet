import { AiServiceError, type TransactionOutcome } from '@adena-wallet/ai-sdk';
import type { AiAccount } from '@common/provider/ai/ai-context';

import { activityAction } from './activity-result-line';
import { AiActivity, deviceActivitySource } from './ai-activity';
import { AI_ACTIVITY_UNLINK, AiActivityUnlinkMessage } from './ai-transaction-messages';
import { threadSyncStore } from './thread-sync-store';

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

// A request to delete can reach the service this long after it was made.
const DELETE_WAIT_MS = 60_000;

/** Deletes a chat. Noted first, so that the sync finishes it for a page closed before the answer. */
export const deleteThread = async (
  { ai, identity, key }: Pick<AiAccount, 'ai' | 'identity' | 'key'>,
  threadId: string,
): Promise<void> => {
  // Not asked without the note: a lost answer would leave nothing to finish it from.
  const note = await threadSyncStore.markDeleting(key, threadId);
  try {
    await ai.threads.delete(identity, threadId);
  }
  catch (error) {
    // Only a refusal shows that nothing was deleted. Otherwise the sync asks what happened.
    const refused = error instanceof AiServiceError && error.status !== undefined && error.status < 500;
    // It says nothing of an earlier try, whose note stays.
    if (refused) await threadSyncStore.clearDeleting(note).catch(console.warn);
    throw error;
  }
};

/** For deletions no page saw the end of: only the service not having the chat confirms one. */
const settleDeletions = async (
  { ai, identity, key }: Pick<AiAccount, 'ai' | 'identity' | 'key'>,
  signal: AbortSignal,
): Promise<boolean> => {
  let complete = true;
  const deletions = new Map<string, { since: number; note: string }[]>();
  for (const { threadId, ...tried } of await threadSyncStore.listDeleting(key)) {
    deletions.set(threadId, [...(deletions.get(threadId) ?? []), tried]);
  }
  for (const [threadId, tries] of deletions) {
    // What the service answers is at least this old.
    const readAt = Date.now();
    try {
      await ai.threads.get(identity, threadId, signal);
      const over = tries.filter(({ since }) => readAt - since >= DELETE_WAIT_MS);
      if (over.length < tries.length) complete = false;
      if (over.length > 0) await threadSyncStore.clearDeleting(...over.map(({ note }) => note));
    }
    catch (error) {
      if (error instanceof AiServiceError && error.kind === 'not_found') {
        await threadSyncStore.markGone(key, threadId);
        await threadSyncStore.clearDeleting(...tries.map(({ note }) => note));
      }
      else {
        if (!signal.aborted) console.warn(error);
        complete = false;
      }
    }
  }
  return complete;
};

/** Has the background unlink the records of a chat that is gone. The chat stays marked until it did. */
export const unlinkGoneThread = async (
  { identity: { chainId, owner }, key }: Pick<AiAccount, 'identity' | 'key'>,
  threadId: string,
): Promise<boolean> => {
  const message: AiActivityUnlinkMessage = { type: AI_ACTIVITY_UNLINK, chainId, owner, threadId };
  const reply: unknown = await chrome.runtime.sendMessage(message).catch(() => undefined);
  if ((reply as { unlinked?: unknown } | undefined)?.unlinked !== true) return false;
  await threadSyncStore.clearGone(key, threadId);
  return true;
};

/**
 * Adds to the threads what this device holds of them, for its other devices. A thread is
 * read once for each change of its records, however long ago. False when one failed and is
 * left for another call.
 */
export const syncThreadResults = async (
  { ai, identity, key }: Pick<AiAccount, 'ai' | 'identity' | 'key'>,
  signal: AbortSignal,
): Promise<boolean> => {
  let complete = await settleDeletions({ ai, identity, key }, signal);
  // First, so that no record of such a chat is read below.
  for (const threadId of await threadSyncStore.listGone(key)) {
    if (!(await unlinkGoneThread({ identity, key }, threadId))) complete = false;
  }
  const threads = new Map<string, AiActivity[]>();
  for (const activity of await deviceActivitySource.list(identity)) {
    const { threadId, state } = activity;
    if (!threadId || state === 'reviewing') continue;
    threads.set(threadId, [...(threads.get(threadId) ?? []), activity]);
  }
  const acted = new Set(await threadSyncStore.listActed(key));
  for (const threadId of new Set([...threads.keys(), ...acted])) {
    const records = threads.get(threadId) ?? [];
    const seen = records.map(({ proposalId, state }) => `${proposalId}|${state}`).sort().join();
    const marked = acted.has(threadId);
    if (signal.aborted) break;
    if (!marked && await threadSyncStore.getSynced(key, threadId) === seen) continue;
    try {
      const { result, outcomes = [] } = await ai.threads.get(identity, threadId, signal);
      // A thread without a result is from an older wallet, which may have acted on it elsewhere.
      if (result) {
        for (const record of records) {
          const missing = missingOutcome(record, outcomes);
          if (missing) await ai.threads.addOutcome(identity, threadId, missing, signal);
        }
        if (marked) await ai.threads.setActed(identity, threadId, signal);
      }
    }
    catch (error) {
      // A deleted chat has nothing left to write on.
      if (!(error instanceof AiServiceError && error.kind === 'not_found')) {
        if (!signal.aborted) console.warn(error);
        complete = false;
        continue;
      }
    }
    if (marked) await threadSyncStore.clearActed(key, threadId);
    if (records.length > 0) await threadSyncStore.setSynced(key, threadId, seen);
  }
  return complete;
};

/**
 * Something approved in a chat is being sent that no transaction record describes, such as a
 * schedule, so the chat is no longer one where nothing was done. Written by the sync.
 */
export const markThreadActed = async (
  key: string,
  /** Read when the approval began: another chat can be open by the time it is sent. */
  threadId: string | null,
): Promise<void> => {
  if (threadId) await threadSyncStore.markActed(key, threadId).catch(console.warn);
};
