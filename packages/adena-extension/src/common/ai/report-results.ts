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
  { ai, identity }: Pick<AiAccount, 'ai' | 'identity'>,
  signal: AbortSignal,
): Promise<void> => {
  // Read here, not from a screen, which can still hold another account's records.
  for (const activity of await deviceActivitySource.list(identity)) {
    const { id, state, proposalId, threadId, reported, createdAt } = activity;
    const result = toResult(activity);
    if (!threadId || !result || reported === state || Date.now() - createdAt > REPORT_PERIOD_MS) continue;
    try {
      await ai.reportProposalResult(identity, { threadId, proposalId }, result, signal);
    }
    catch (error) {
      if (!(error instanceof AiServiceError)) throw error;
      const isFinal = error.status === 404 || error.status === 409;
      if (!isFinal && error.kind !== 'rejected') throw error;
      console.warn(error);
      // Refused as it is, so the others go on and this one is tried again later.
      if (!isFinal) continue;
    }
    const message: AiActivityReportedMessage = { type: AI_ACTIVITY_REPORTED, id, state };
    await chrome.runtime.sendMessage(message);
  }
};
