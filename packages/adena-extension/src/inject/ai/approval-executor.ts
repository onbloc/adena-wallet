import { WalletResponseRejectType } from '@adena-wallet/sdk';
import { AiTransactionError } from '@common/ai/ai-transaction-messages';
import { AI_REQUEST_PROTOCOL } from '@inject/agent-host/agent-host-protocol';
import { requirePopupFits } from '@inject/agent-host/agent-popup';
import { takeApprovalSlot } from '@inject/message/approval-slot';
import { InjectionMessage, InjectionMessageInstance } from '@inject/message/message';
import { createPopup } from '@inject/message/methods/common';
import { RoutePath } from '@types';

import type { TransactionAnswer, TransactionExecutor } from './ai-transactions';

/** Reads what the approval screen reported about its transaction. */
export const toTransactionAnswer = (response: unknown): TransactionAnswer => {
  const { status, data } = (response ?? {}) as { status?: unknown; data?: Record<string, unknown> };
  return {
    outcome: status === 'success' ? 'success' : 'failure',
    notSent: data?.notSent === true,
  };
};

/** The user approves every transaction in the wallet's approval screen. */
export const approvalExecutor: TransactionExecutor = {
  start: async ({ requestKey, request, context, requestWindowId }, { onWindow, onAnswer }) => {
    const release = await takeApprovalSlot();
    if (!release) throw new AiTransactionError('approval_pending');
    let answered = false;
    const finish = (answer: TransactionAnswer): void => {
      if (answered) return;
      answered = true;
      release();
      onAnswer(answer);
    };
    try {
      const message: InjectionMessage = {
        code: 0,
        key: requestKey,
        type: 'DO_CONTRACT' as InjectionMessage['type'],
        status: 'request',
        message: '',
        withNotification: false,
        hostname: 'adena',
        protocol: AI_REQUEST_PROTOCOL,
        data: {
          messages: request.messages,
          networkInfo: { chainId: context.chainId, rpcUrl: context.rpcUrl },
          signerAccountId: context.accountId,
          commit: true,
          expiresAt: request.expiresAt,
        },
      };
      requirePopupFits(message);
      // createPopup resolves before its window exists, and answers in place of
      // the user when there is none: that is a failure to open.
      await new Promise<void>((resolve, reject) => {
        let shown = false;
        const show = (): void => {
          shown = true;
          resolve();
        };
        createPopup(
          RoutePath.ApproveTransaction,
          message,
          InjectionMessageInstance.failure(WalletResponseRejectType.TRANSACTION_REJECTED, {}, requestKey),
          response => (shown
            ? finish(toTransactionAnswer(response))
            : reject(new Error('The approval could not be opened'))),
          (windowId) => {
            show();
            onWindow(windowId);
            // It may have closed before createPopup started listening for that.
            chrome.windows.get(windowId).catch(() => finish({ outcome: 'failure' }));
          },
          show,
          requestWindowId,
        ).catch(reject);
      });
    }
    catch (error) {
      answered = true;
      release();
      throw error;
    }
  },

  isStillOpen: async (windowId) => {
    const window = await chrome.windows.get(windowId, { populate: true }).catch(() => null);
    const popupPage = chrome.runtime.getURL('popup.html');
    return window?.type === 'popup'
      && !!window.tabs?.some(tab => (tab.url || tab.pendingUrl || '').startsWith(popupPage));
  },
};
