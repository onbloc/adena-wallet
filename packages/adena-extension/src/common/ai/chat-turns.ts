import type { ChatMessage } from '@adena-wallet/ai-sdk';

/** Splits a chat so that each part starts with a question of the user. */
export const toChatTurns = (messages: readonly ChatMessage[]): ChatMessage[][] => {
  const turns: ChatMessage[][] = [];
  for (const message of messages) {
    if (message.kind === 'user' || turns.length === 0) turns.push([]);
    turns[turns.length - 1].push(message);
  }
  return turns;
};
