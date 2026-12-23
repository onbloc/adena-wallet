import {
  WalletResponseFailureType,
  WalletResponseRejectType,
  WalletResponseSuccessType,
} from '@adena-wallet/sdk';
import { AI_NOT_SENT_MESSAGE, readAiApproval, submitAiTransaction } from '@common/ai/ai-approval';
import {
  beginAnsweringApproval,
  closeApprovalSurface,
  isApprovalSuperseded,
} from '@common/utils/side-panel-approval';
import { ApproveLedgerLoading } from '@components/molecules';
import { TM2Error } from '@gnolang/tm2-js-client';
import useAppNavigate from '@hooks/use-app-navigate';
import { useAdenaContext, useWalletContext } from '@hooks/use-context';
import { useCurrentAccount } from '@hooks/use-current-account';
import { useLedgerRetryLifecycle } from '@hooks/use-ledger-retry-lifecycle';
import { useNetwork } from '@hooks/use-network';
import { InjectionMessage, InjectionMessageInstance } from '@inject/message';
import { RoutePath } from '@types';
import { Account, AdenaLedgerConnector, isLedgerAccount, LedgerError } from 'adena-module';
import React, { useEffect, useMemo, useRef, useState } from 'react';

const ApproveTransactionLedgerLoadingContainer: React.FC = () => {
  const { params, navigate } = useAppNavigate<RoutePath.ApproveTransactionLoading>();
  const { wallet } = useWalletContext();
  const { transactionService } = useAdenaContext();
  const { document, requestData } = params;
  const { currentAccount } = useCurrentAccount();
  const [completed, setCompleted] = useState(false);
  // Cancel rejects the request only until the broadcast starts; after that the
  // transaction may already be on chain, so the result is awaited instead.
  const cancelledRef = useRef(false);
  const broadcastingRef = useRef(false);
  const [broadcasting, setBroadcasting] = useState(false);
  const { isActive, scheduleRetry } = useLedgerRetryLifecycle();
  const { currentNetwork } = useNetwork();
  const requestedSignerAccountId = useMemo(() => {
    const value = requestData?.data?.signerAccountId;
    return typeof value === 'string' && value.length > 0 ? value : null;
  }, [requestData?.data?.signerAccountId]);
  const aiApproval = useMemo(() => readAiApproval(requestData), [requestData]);
  const shouldBroadcastCommit = requestData?.data?.commit === true;
  // Like the non-Ledger approval: show the result first, answer the dApp when
  // the user leaves it, unless the dApp asked to skip the result.
  const showResult = requestData?.data?.isVisibleResult !== false;
  const respondWithResult = (response: InjectionMessage): void => {
    // A newer approval may have replaced this screen while broadcasting, or be
    // about to: the panel switches before React unmounts this screen.
    if (!isActive() || isApprovalSuperseded(requestData?.key)) {
      return;
    }
    if (showResult) {
      navigate(RoutePath.ApproveTransactionResult, { state: { response }, replace: true });
      return;
    }
    chrome.runtime.sendMessage(response);
  };
  const signingAccount = useMemo<Account | null>(() => {
    if (requestedSignerAccountId) {
      return wallet?.accounts.find(account => account.id === requestedSignerAccountId) ?? null;
    }
    return currentAccount;
  }, [currentAccount, requestedSignerAccountId, wallet]);

  useEffect(() => {
    if (signingAccount) {
      requestTransaction();
    }
  }, [signingAccount]);

  const requestTransaction = async (): Promise<void> => {
    if (completed || !isActive()) {
      return;
    }
    const result = await createLedgerTransaction();
    if (!isActive()) {
      return;
    }
    setCompleted(result);
    if (!result) {
      scheduleRetry(() => requestTransaction());
    }
  };

  const createLedgerTransaction = async (): Promise<boolean> => {
    if (!signingAccount || !document || !currentNetwork || !wallet) {
      return false;
    }
    if (!isLedgerAccount(signingAccount)) {
      return false;
    }

    const connected = await AdenaLedgerConnector.openConnected();
    // Release the device afterwards: a side panel stays open for the next approval.
    try {
      if (!connected) {
        console.log('Ledger not found');
        return false;
      }
      // The approval may have been left or replaced while looking for the device.
      if (!isActive()) {
        return false;
      }
      const ledgerConnector = AdenaLedgerConnector.fromTransport(connected);

      const result = await transactionService
        .createTransactionWithLedger(ledgerConnector, signingAccount, document)
        .then(async ({ signed }) => {
          // Signing waits on the device. If the approval was left or replaced
          // meanwhile, its request is already cancelled: do not broadcast.
          if (
            !isActive()
            || cancelledRef.current
            || !(await beginAnsweringApproval(requestData?.key))
            || !isActive()
            || cancelledRef.current
          ) {
            return true;
          }
          broadcastingRef.current = true;
          setBroadcasting(true);
          const hash = transactionService.createHash(signed);
          if (aiApproval && !(await submitAiTransaction(requestData?.key, hash))) {
            respondWithResult(
              InjectionMessageInstance.failure(
                WalletResponseRejectType.TRANSACTION_REJECTED,
                { error: AI_NOT_SENT_MESSAGE, notSent: true },
                requestData?.key,
              ),
            );
            return true;
          }
          const response = await transactionService
            .sendTransactionByLedger(ledgerConnector, signingAccount, signed, shouldBroadcastCommit)
            .catch((error: TM2Error | Error) => {
              return error;
            });

          if (!response) {
            respondWithResult(
              InjectionMessageInstance.failure(
                WalletResponseFailureType.TRANSACTION_FAILED,
                {
                  hash,
                  error: null,
                },
                requestData?.key,
                requestData?.withNotification,
              ),
            );
            return true;
          }
          if (response instanceof TM2Error || response instanceof Error) {
            respondWithResult(
              InjectionMessageInstance.failure(
                WalletResponseFailureType.TRANSACTION_FAILED,
                {
                  hash,
                  error: response,
                  ...(aiApproval ? { rejectedByChain: response instanceof TM2Error } : {}),
                },
                requestData?.key,
                requestData?.withNotification,
              ),
            );
            return true;
          }

          respondWithResult(
            InjectionMessageInstance.success(
              WalletResponseSuccessType.TRANSACTION_SUCCESS,
              response,
              requestData?.key,
              requestData?.withNotification,
            ),
          );
          return true;
        })
        .catch((error: Error) => {
          // A device holding a different seed never succeeds on retry, so answer
          // the request instead of re-prompting the device every second.
          if (error instanceof LedgerError && error.kind === 'AccountMismatch') {
            chrome.runtime.sendMessage(
              InjectionMessageInstance.failure(
                WalletResponseFailureType.ACCOUNT_MISMATCH,
                {},
                requestData?.key,
                requestData?.withNotification,
              ),
            );
            return true;
          }
          if (error instanceof LedgerError && error.kind === 'UserRejected') {
            chrome.runtime.sendMessage(
              InjectionMessageInstance.failure(
                WalletResponseRejectType.TRANSACTION_REJECTED,
                {},
                requestData?.key,
                requestData?.withNotification,
              ),
            );
            return true;
          }
          if (error.message.includes('Ledger')) {
            return false;
          }
          return false;
        });
      return result;
    }
    finally {
      await connected?.close().catch(() => undefined);
    }
  };

  const onClickCancel = (): void => {
    if (broadcastingRef.current) {
      return;
    }
    cancelledRef.current = true;
    if (!requestData) {
      closeApprovalSurface();
      return;
    }
    chrome.runtime.sendMessage(
      InjectionMessageInstance.failure(
        WalletResponseRejectType.TRANSACTION_REJECTED,
        {},
        requestData.key,
      ),
    );
  };

  return (
    <ApproveLedgerLoading
      document={document || null}
      broadcasting={broadcasting}
      onClickCancel={onClickCancel}
    />
  );
};

export default ApproveTransactionLedgerLoadingContainer;
