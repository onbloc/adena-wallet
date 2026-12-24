import { clearAiActivities } from './ai-activity';
import { clearAiLastChats } from './ai-last-chat';
import { clearSchedules } from './ai-schedule-store';
import { setAiLabsEnabled } from './ai-settings';
import { clearAiTokens } from './ai-token-store';
import { AI_ACTIVITY_CLEAR } from './ai-transaction-messages';
import { threadSyncStore } from './thread-sync-store';

/** Everything the AI beta stored, for a wallet reset. */
export const clearAiStorage = async (): Promise<void> => {
  await setAiLabsEnabled(false);
  await clearAiLastChats();
  await clearAiActivities();
  await clearSchedules();
  await threadSyncStore.clear();
  // Again behind the background's writes, which could have brought them back.
  await chrome.runtime.sendMessage({ type: AI_ACTIVITY_CLEAR }).catch(() => undefined);
  await clearAiTokens();
};
