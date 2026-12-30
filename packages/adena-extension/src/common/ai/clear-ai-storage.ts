import { runAllSteps } from '@common/utils/run-all-steps';

import { clearAiActivities } from './ai-activity';
import { clearAiLastChats } from './ai-last-chat';
import { clearSchedules } from './ai-schedule-store';
import { clearAiSettings } from './ai-settings';
import { clearAiTabHandoffs } from './ai-tab-handoffs';
import { clearAiTokens } from './ai-token-store';
import { AI_ACTIVITY_CLEAR } from './ai-transaction-messages';
import { threadSyncStore } from './thread-sync-store';

/** Everything the AI beta stored, for a wallet reset. */
export const clearAiStorage = (): Promise<void> => runAllSteps([
  clearAiSettings,
  clearAiLastChats,
  clearAiActivities,
  clearSchedules,
  threadSyncStore.clear,
  // Again behind the background's writes, which could have brought them back.
  async () => {
    // No answer means no background that could write.
    const answer = await chrome.runtime.sendMessage({ type: AI_ACTIVITY_CLEAR }).catch(() => undefined);
    if (answer?.cleared === false) throw new Error('The background did not clear the AI records');
  },
  clearAiTokens,
  clearAiTabHandoffs,
]);
