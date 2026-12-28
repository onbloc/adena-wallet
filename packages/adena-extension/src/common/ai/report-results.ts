import { AiServiceError, type ProposalResult } from '@adena-wallet/ai-sdk';
import type { AiAccount } from '@common/provider/ai/ai-context';

import { AiActivity, deviceActivitySource } from './ai-activity';
import { AI_ACTIVITY_REPORTED, AiActivityReportedMessage } from './ai-transaction-messages';

// The service forgets a proposal after this long.
const REPORT_PERIOD_MS = 7 * 24 * 60 * 60 * 1000;

/** Only final outcomes. An open or unknown one is reported once it is settled. */
const toResult = ({ state, hash }: AiActivity): ProposalResult | null => {
  switch (state) {
    case 'rejected': return { status: 'rejected' };
    case 'failed': return { status: 'failed', txHash: hash };
    case 'confirmed': return hash ? { status: 'confirmed', txHash: hash } : null;
    default: return null;
  }
};

/**
 * Sends the outcomes the service does not have yet. Throws when it should be
 * tried again later. The background marks what was sent, for the state it was
 * sent in, so an outcome that changed meanwhile is sent again.
 */
export const reportAiResults = async (
  account: Pick<AiAccount, 'ai' | 'identity' | 'session'>,
  signal: AbortSignal,
): Promise<void> => {
  const { identity, session } = account;
  // Read here, not from a screen, which can still hold another account's records.
  const activities = await deviceActivitySource.list(identity);
  try {
    await reportEach(account, activities, signal);
  }
  finally {
    // Whatever stopped it, no reply comes to a result the service did not get now.
    if (!signal.aborted) {
      activities
        .filter(({ state, proposalId }) => (state === 'confirmed' || state === 'failed') && session.expectsResult(proposalId))
        .forEach(({ proposalId }) => session.reportFailed(proposalId));
    }
  }
};

const reportEach = async (
  { ai, identity, session }: Pick<AiAccount, 'ai' | 'identity' | 'session'>,
  activities: readonly AiActivity[],
  signal: AbortSignal,
): Promise<void> => {
  for (const activity of activities) {
    const { id, state, proposalId, threadId, reported, createdAt } = activity;
    const result = toResult(activity);
    // Another window can have reported it first; saying it again tells whether the chat can go on.
    const expected = state !== 'rejected' && session.expectsResult(proposalId);
    if (!threadId || !result || (reported === state && !expected) || Date.now() - createdAt > REPORT_PERIOD_MS) continue;
    try {
      const { canFollowUp } = await ai.reportProposalResult(identity, { threadId, proposalId }, result, signal);
      if (expected && canFollowUp) session.followUp(proposalId);
      else if (expected) session.dropResult(proposalId);
    }
    catch (error) {
      if (!(error instanceof AiServiceError)) throw error;
      const isFinal = error.status === 404 || error.status === 409;
      if (!isFinal && error.kind !== 'rejected') throw error;
      console.warn(error);
      session.dropResult(proposalId);
      // Refused as it is, so the others go on and this one is tried again later.
      if (!isFinal) continue;
    }
    if (reported === state) continue;
    const message: AiActivityReportedMessage = { type: AI_ACTIVITY_REPORTED, id, state };
    await chrome.runtime.sendMessage(message);
  }
};
