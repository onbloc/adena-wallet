import { AI_CHAIN_IDS, AI_SERVICE_URL, aiUnsupportedReason } from '@common/ai/ai-config';
import { getAiSettings } from '@common/ai/ai-settings';
import {
  AI_ACTIVITY_CLEAR,
  AI_ACTIVITY_REFRESH,
  AI_ACTIVITY_REPORTED,
  AI_SEND_PORT,
  AI_TRANSACTION_SUBMIT,
  AiBackgroundMessage,
  AiSendPortMessage,
  AiSendRequestMessage,
  AiTransactionError,
  AiTransactionReply,
  TransactionAnswer,
} from '@common/ai/ai-transaction-messages';
import { MemoryProvider } from '@common/provider/memory/memory-provider';
import { getWalletFundingAddress } from '@common/utils/account-address';
import { takeApprovalSlot } from '@inject/message/approval-slot';
import { InjectCore } from '@inject/message/methods/core';
import { keepSidePanels } from '@inject/side-panel/side-panel-host';

import { AiTransactions, AiWalletContext, AiWalletSelection } from './ai-transactions';
import { lookupTransaction } from './lookup-transaction';

const KEY_PREFIX = 'adena-ai-';

const AI_MESSAGE_TYPES: readonly unknown[]
  = [AI_TRANSACTION_SUBMIT, AI_ACTIVITY_REFRESH, AI_ACTIVITY_REPORTED, AI_ACTIVITY_CLEAR];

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
}

export const initAiBackground = (memory: MemoryProvider, serviceUrl = AI_SERVICE_URL): AiBackground => {
  const transactions = new AiTransactions({
    getContext: () => getContext(memory),
    getSelection: () => getSelection(memory),
    lookup: lookupTransaction,
    createKey: () => KEY_PREFIX + crypto.randomUUID(),
  });
  const reconcile = (includeUnknown = false): void => {
    transactions.reconcile(includeUnknown).catch(console.warn);
  };

  if (serviceUrl) reconcile();

  const request = async (message: AiSendRequestMessage): Promise<AiTransactionReply> => {
    const { labsEnabled, consents } = await getAiSettings();
    const { owner } = (message.request ?? {}) as { owner?: unknown };
    if (!serviceUrl || !labsEnabled || !consents.some(address => address === owner)) {
      return { ok: false, reason: 'disabled' };
    }
    return transactions.request(message.request, message.signer, message.rpcUrl, message.threadId);
  };

  /** Follows one send from its request to its answer. A page that closes counts as a failure. */
  const handleSend = (port: chrome.runtime.Port): void => {
    let requested = false;
    let requestKey: string | null = null;
    let release: (() => void) | null = null;
    // Set once, by the page's answer or by its end, also while the request is still checked.
    let answer: TransactionAnswer | null = null;

    const finish = (): void => {
      if (!answer) return;
      release?.();
      release = null;
      if (requestKey === null) return;
      transactions.answer(requestKey, answer).catch(console.warn);
      requestKey = null;
    };
    const start = async (message: AiSendRequestMessage): Promise<AiTransactionReply> => {
      const releasePanels = keepSidePanels();
      release = releasePanels;
      const releaseSlot = await takeApprovalSlot();
      if (!releaseSlot) {
        releasePanels();
        release = null;
        return { ok: false, reason: 'approval_pending' };
      }
      release = (): void => {
        releasePanels();
        releaseSlot();
      };
      const reply = await request(message);
      if (reply.ok && reply.status === 'started') {
        requestKey = reply.requestKey;
      }
      else {
        release?.();
        release = null;
      }
      return reply;
    };

    port.onMessage.addListener((message: AiSendPortMessage) => {
      if (message.type === 'request' && !requested) {
        requested = true;
        start(message)
          .catch((error): AiTransactionReply => {
            console.warn(error);
            release?.();
            release = null;
            return { ok: false, reason: 'failed' };
          })
          .then((reply) => {
            if (answer) finish();
            else port.postMessage(reply);
          })
          .catch(console.warn);
      }
      if (message.type === 'answer' && !answer) {
        answer = { outcome: message.outcome === 'success' ? 'success' : 'failure', notSent: message.notSent === true };
        finish();
      }
    });
    port.onDisconnect.addListener(() => {
      answer ??= { outcome: 'failure' };
      finish();
    });
  };

  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== AI_SEND_PORT) return;
    if (port.sender && isAdenaPage(port.sender)) handleSend(port);
    else port.disconnect();
  });

  return {
    handleMessage: (message, sender, sendResponse) => {
      if (!isAdenaPage(sender)) {
        sendResponse(undefined);
        return;
      }
      switch (message.type) {
        case AI_TRANSACTION_SUBMIT:
          transactions.markSubmitted(message.requestKey, message.hash)
            .catch(() => false)
            .then(accepted => sendResponse({ accepted }));
          return;
        case AI_ACTIVITY_REFRESH:
          if (typeof message.notSent === 'string') {
            transactions.answer(message.notSent, { outcome: 'failure', notSent: true }).catch(console.warn);
          }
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
  };
};
