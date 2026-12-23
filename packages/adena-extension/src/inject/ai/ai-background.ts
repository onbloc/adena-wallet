import { AI_CHAIN_IDS, AI_SERVICE_URL, aiUnsupportedReason } from '@common/ai/ai-config';
import { getAiSettings } from '@common/ai/ai-settings';
import {
  AI_ACTIVITY_CLEAR,
  AI_ACTIVITY_REFRESH,
  AI_ACTIVITY_REPORTED,
  AI_TRANSACTION_REQUEST,
  AI_TRANSACTION_SUBMIT,
  AiBackgroundMessage,
  AiTransactionError,
  AiTransactionReply,
} from '@common/ai/ai-transaction-messages';
import { MemoryProvider } from '@common/provider/memory/memory-provider';
import { getWalletFundingAddress } from '@common/utils/account-address';
import { takeKeepApprovalOpen } from '@common/utils/approval-response';
import { InjectCore } from '@inject/message/methods/core';

import { AiTransactions, AiWalletContext, AiWalletSelection } from './ai-transactions';
import { approvalExecutor, toTransactionAnswer } from './approval-executor';
import { lookupTransaction } from './lookup-transaction';

const KEY_PREFIX = 'adena-ai-';

const AI_MESSAGE_TYPES: readonly unknown[]
  = [AI_TRANSACTION_REQUEST, AI_TRANSACTION_SUBMIT, AI_ACTIVITY_REFRESH, AI_ACTIVITY_REPORTED, AI_ACTIVITY_CLEAR];

export const isAiBackgroundMessage = (message: unknown): message is AiBackgroundMessage =>
  AI_MESSAGE_TYPES.includes((message as { type?: unknown } | null | undefined)?.type);

/** Content scripts run for web pages, so they are refused like the pages themselves. */
const isAdenaPage = (sender: chrome.runtime.MessageSender): boolean =>
  sender.id === chrome.runtime.id && (sender.url ?? '').startsWith(chrome.runtime.getURL(''));

const getContext = async (memory: MemoryProvider): Promise<AiWalletContext | null> => {
  const core = new InjectCore(memory);
  const account = await core.getCurrentAccount(await core.getInMemoryKey());
  if (!account) return null;
  if (aiUnsupportedReason(account)) throw new AiTransactionError('unsupported_account');
  const network = await core.getCurrentNetwork();
  if (!network || !AI_CHAIN_IDS.includes(network.chainId)) throw new AiTransactionError('chain_mismatch');
  return {
    accountId: account.id,
    chainId: network.chainId,
    rpcUrl: network.rpcUrl,
    fallbackRpcUrl: network.fallbackRPCUrl,
    owner: await getWalletFundingAddress(account, network.addressPrefix),
    signer: await account.getAddress(network.addressPrefix),
  };
};

const getSelection = async (memory: MemoryProvider): Promise<AiWalletSelection> => {
  const core = new InjectCore(memory);
  const [locked, accountId, network] = await Promise.all([
    core.getInMemoryKey().then(key => core.isLockedBy(key)),
    core.getCurrentAccountId(),
    core.getCurrentNetwork(),
  ]);
  return { locked, accountId, chainId: network?.chainId ?? '', rpcUrl: network?.rpcUrl ?? '' };
};

export interface AiBackground {
  handleMessage(
    message: AiBackgroundMessage,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: unknown) => void,
  ): void;
  /** Hears an approval whose listeners a worker restart dropped. */
  handleAnswer(message: unknown, sender: chrome.runtime.MessageSender): void;
}

export const initAiBackground = (memory: MemoryProvider, serviceUrl = AI_SERVICE_URL): AiBackground => {
  const transactions = new AiTransactions({
    executor: approvalExecutor,
    getContext: () => getContext(memory),
    getSelection: () => getSelection(memory),
    lookup: lookupTransaction,
    createKey: () => KEY_PREFIX + crypto.randomUUID(),
  });
  const reconcile = (includeUnknown = false): void => {
    transactions.reconcile(includeUnknown).catch(console.warn);
  };

  if (serviceUrl) {
    reconcile();
    // An approval window from before a restart can close without anyone listening.
    chrome.windows.onRemoved.addListener(() => reconcile());
  }

  const request = async (
    message: Extract<AiBackgroundMessage, { type: typeof AI_TRANSACTION_REQUEST }>,
  ): Promise<AiTransactionReply> => {
    const { labsEnabled, consents } = await getAiSettings();
    const { owner } = (message.request ?? {}) as { owner?: unknown };
    if (!serviceUrl || !labsEnabled || !consents.some(address => address === owner)) {
      return { ok: false, reason: 'disabled' };
    }
    return transactions.request(message.request, message.signer, message.windowId, message.threadId);
  };

  return {
    handleMessage: (message, sender, sendResponse) => {
      if (!isAdenaPage(sender)) {
        sendResponse(undefined);
        return;
      }
      switch (message.type) {
        case AI_TRANSACTION_REQUEST:
          request(message)
            .catch((): AiTransactionReply => ({ ok: false, reason: 'failed' }))
            .then(sendResponse);
          return;
        case AI_TRANSACTION_SUBMIT:
          transactions.markSubmitted(message.requestKey, message.hash)
            .catch(() => false)
            .then(accepted => sendResponse({ accepted }));
          return;
        case AI_ACTIVITY_REFRESH:
          if (serviceUrl) reconcile(true);
          sendResponse(undefined);
          return;
        case AI_ACTIVITY_REPORTED:
          transactions.markReported(message.id, message.state)
            .catch(console.warn)
            .then(() => sendResponse(undefined));
          return;
        case AI_ACTIVITY_CLEAR:
          transactions.clear().catch(console.warn).then(() => sendResponse(undefined));
      }
    },

    handleAnswer: (message, sender) => {
      const { key, status } = (message ?? {}) as { key?: unknown; status?: unknown };
      if (
        typeof key !== 'string' || !key.startsWith(KEY_PREFIX) || (status !== 'success' && status !== 'failure')
        || !isAdenaPage(sender) || transactions.isHandled(key)
      ) {
        return;
      }
      const windowId = sender.tab?.windowId;
      transactions.findWindow(key)
        .then(async (approvalWindowId) => {
          if (windowId === undefined || windowId !== approvalWindowId) return;
          await transactions.answer(key, toTransactionAnswer(message));
          if (!takeKeepApprovalOpen(message).keepOpen) {
            await chrome.windows.remove(windowId).catch(() => undefined);
          }
        })
        .catch(console.warn);
    },
  };
};
