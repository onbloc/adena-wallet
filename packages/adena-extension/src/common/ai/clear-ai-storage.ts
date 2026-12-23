import { clearAiActivities } from './ai-activity';
import { clearAiLastChats } from './ai-last-chat';
import { setAiLabsEnabled } from './ai-settings';
import { clearAiTokens } from './ai-token-store';

/** Everything the AI beta stored, for a wallet reset. */
export const clearAiStorage = async (): Promise<void> => {
  await setAiLabsEnabled(false);
  await clearAiLastChats();
  await clearAiActivities();
  await clearAiTokens();
};
