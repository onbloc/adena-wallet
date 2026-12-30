import { AI_CHAIN_IDS, AI_SERVICE_URL, aiUnsupportedReason } from '@common/ai/ai-config';
import type { AiSchedule } from '@common/ai/ai-schedule';
import {
  AI_SCHEDULE_APPROVE,
  AI_SCHEDULE_DISCARD,
  AI_SCHEDULE_PREPARE,
  AI_SCHEDULE_STOP,
  AI_SCHEDULE_TICK,
  AI_SCHEDULE_UNSENT,
  AiScheduleMessage,
} from '@common/ai/ai-schedule-messages';
import { scheduleNotice } from '@common/ai/ai-schedule-text';
import {
  getAiSettings,
  isAiAllowed,
  isAiEnabled,
  setAiLabsEnabled,
  watchAiSettings,
} from '@common/ai/ai-settings';
import { clearAiTokens } from '@common/ai/ai-token-store';
import {
  AI_ACTIVITY_CLEAR,
  AI_ACTIVITY_REFRESH,
  AI_ACTIVITY_REPORTED,
  AI_ACTIVITY_UNLINK,
  AI_SEND_PORT,
  AI_TRANSACTION_SUBMIT,
  AiBackgroundMessage,
  AiSendPortMessage,
  AiSendRequestMessage,
  AiTransactionError,
  AiTransactionReply,
  TransactionAnswer,
} from '@common/ai/ai-transaction-messages';
import { hasDataConsent, watchDataConsentRemoved } from '@common/ai/firefox-data-consent';
import { MemoryProvider } from '@common/provider/memory/memory-provider';
import { getWalletFundingAddress } from '@common/utils/account-address';
import { isSessionMasterAccount, isSessionSupportedNetwork } from '@common/utils/account-session';
import { runAllSteps } from '@common/utils/run-all-steps';
import { takeApprovalSlot } from '@inject/message/approval-slot';
import { InjectCore } from '@inject/message/methods/core';
import { createNotification } from '@inject/message/methods/notification';
import { keepSidePanels } from '@inject/side-panel/side-panel-host';

import { AiSchedules } from './ai-schedules';
import { AiTransactions, AiWalletContext, AiWalletSelection } from './ai-transactions';
import { lookupTransaction } from './lookup-transaction';
import { createScheduleChain } from './schedule-chain';

const KEY_PREFIX = 'adena-ai-';

const AI_MESSAGE_TYPES: readonly unknown[]
  = [
    AI_TRANSACTION_SUBMIT, AI_ACTIVITY_REFRESH, AI_ACTIVITY_REPORTED, AI_ACTIVITY_UNLINK, AI_ACTIVITY_CLEAR,
    AI_SCHEDULE_PREPARE, AI_SCHEDULE_APPROVE, AI_SCHEDULE_DISCARD, AI_SCHEDULE_STOP, AI_SCHEDULE_TICK,
    AI_SCHEDULE_UNSENT,
  ];

export const isAiBackgroundMessage = (message: unknown): message is AiBackgroundMessage | AiScheduleMessage =>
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

const getScheduleContext = async (memory: MemoryProvider): Promise<AiWalletContext | null> => {
  const core = new InjectCore(memory);
  const [context, account, network] = await Promise.all([
    getContext(memory),
    core.getInMemoryKey().then(key => core.getCurrentAccount(key)),
    core.getCurrentNetwork(),
  ]);
  if (!context || !account) return null;
  if (!isSessionMasterAccount(account) || !isSessionSupportedNetwork(network) || account.id !== context.accountId) {
    throw new AiTransactionError('unsupported_account');
  }
  return context;
};

/** A data consent taken back in the browser turns the AI off, as it does in an open page. */
const applyDataConsent = async (): Promise<void> => {
  // Before the first consent the browser has not been asked either.
  const { consents } = await getAiSettings();
  if (consents.length === 0 || (await hasDataConsent()) !== false) return;
  await setAiLabsEnabled(false);
  await clearAiTokens();
};

const notifySchedule = (schedule: AiSchedule): void => {
  const { title, text } = scheduleNotice(schedule);
  createNotification(`adena-ai-schedule-${schedule.sessionAddress}`, title, text);
};

export interface AiBackground {
  /** Call it for every alarm. */
  tick(): void;
  handleMessage(
    message: AiBackgroundMessage | AiScheduleMessage,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: unknown) => void,
  ): void;
}

export const initAiBackground = (memory: MemoryProvider, serviceUrl = AI_SERVICE_URL): AiBackground => {
  const isAllowed = async (owner: unknown): Promise<boolean> => Boolean(serviceUrl) && isAiAllowed(owner);
  const transactions = new AiTransactions({
    getContext: () => getContext(memory),
    getSelection: () => getSelection(memory),
    isAllowed,
    lookup: lookupTransaction,
    createKey: () => KEY_PREFIX + crypto.randomUUID(),
  });
  const reconcile = (includeUnknown = false): void => {
    transactions.reconcile(includeUnknown).catch(console.warn);
  };

  if (serviceUrl) reconcile();

  const schedules = new AiSchedules({
    getContext: () => getScheduleContext(memory),
    getSelection: () => getSelection(memory),
    getVaultKey: () => new InjectCore(memory).getAgentPolicyKey(),
    getUnlockCheck: () => new InjectCore(memory).getUnlockCheck(),
    hasAccount: async (accountId) => {
      const core = new InjectCore(memory);
      const accounts = await core.getAccounts(await core.getInMemoryKey());
      return accounts?.some(({ id }) => id === accountId) ?? false;
    },
    isAllowed,
    isEnabled: async () => Boolean(serviceUrl) && isAiEnabled(),
    chain: createScheduleChain(new InjectCore(memory).walletService),
    notify: notifySchedule,
  });
  const tick = (): void => {
    schedules.tick().catch(console.warn);
  };
  // Turning the AI off deletes the keys at once.
  watchAiSettings(() => {
    schedules.withdraw();
    tick();
  });

  if (serviceUrl) {
    const checkDataConsent = (): void => {
      applyDataConsent().catch(console.warn);
    };
    // Registered while the worker starts, so that Firefox can wake it for this.
    watchDataConsentRemoved(() => {
      schedules.withdraw();
      checkDataConsent();
    });
    // It may have been taken back while nothing was running.
    checkDataConsent();
  }

  const request = async (message: AiSendRequestMessage): Promise<AiTransactionReply> => {
    const { owner } = (message.request ?? {}) as { owner?: unknown };
    if (!(await isAllowed(owner))) return { ok: false, reason: 'disabled' };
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
    tick,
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
        case AI_ACTIVITY_UNLINK:
          // The page asks again until it hears that the link is gone.
          transactions.unlinkThread(message, message.threadId).then(
            () => sendResponse({ unlinked: true }),
            (error) => {
              console.warn(error);
              sendResponse({ unlinked: false });
            },
          );
          return;
        case AI_ACTIVITY_CLEAR:
          runAllSteps([() => transactions.clear(), () => schedules.clear()]).then(
            () => sendResponse({ cleared: true }),
            () => sendResponse({ cleared: false }),
          );
          return;
        case AI_SCHEDULE_PREPARE:
          schedules.prepare(message.draft, message.limits)
            .catch((error) => {
              console.warn(error);
              return { ok: false, reason: error instanceof AiTransactionError ? 'unsupported' : 'failed' };
            })
            .then(sendResponse);
          return;
        case AI_SCHEDULE_APPROVE:
          schedules.approve(message.id, message.sessionAddress, message.hash, message.allowances, message.createCost, message.createSequence)
            .catch(() => false)
            .then(accepted => sendResponse({ accepted }));
          return;
        case AI_SCHEDULE_DISCARD:
          schedules.discard(message.id, message.sessionAddress)
            .catch(console.warn)
            .then(() => sendResponse(undefined));
          return;
        case AI_SCHEDULE_STOP:
          schedules.stop(message.id)
            .catch(() => false)
            .then(stopped => sendResponse({ stopped }));
          return;
        case AI_SCHEDULE_UNSENT:
          schedules.releaseUnsent(message.id, message.hash)
            .catch(() => false)
            .then(released => sendResponse({ released }));
          return;
        case AI_SCHEDULE_TICK:
          tick();
          sendResponse(undefined);
      }
    },
  };
};
