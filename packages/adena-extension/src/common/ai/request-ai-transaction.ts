import type { WalletActionHandlers } from '@adena-wallet/ai-sdk';

import {
  AI_TRANSACTION_REQUEST,
  AiTransactionError,
  AiTransactionReply,
  AiTransactionRequestMessage,
} from './ai-transaction-messages';

/** Hands a proposal to the background, which checks it again and opens the approval. */
export const requestAiTransaction: NonNullable<WalletActionHandlers['requestTransaction']> = async (
  request,
  { identity, threadId },
) => {
  const { id: windowId } = await chrome.windows.getCurrent();
  const message: AiTransactionRequestMessage = {
    type: AI_TRANSACTION_REQUEST,
    request,
    signer: identity.signer,
    threadId,
    windowId,
  };
  const reply = await chrome.runtime.sendMessage(message) as AiTransactionReply | undefined;
  if (!reply?.ok) throw new AiTransactionError(reply?.reason ?? 'failed');
  return { status: reply.status };
};
