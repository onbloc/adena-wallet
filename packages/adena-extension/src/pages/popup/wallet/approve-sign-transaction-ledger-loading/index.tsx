import {
  WalletResponseFailureType,
  WalletResponseRejectType,
  WalletResponseSuccessType,
} from '@adena-wallet/sdk';
import { closeApprovalSurface } from '@common/utils/side-panel-approval';
import { ApproveLedgerLoading } from '@components/molecules';
import { useAdenaContext, useWalletContext } from '@hooks/use-context';
import { useCurrentAccount } from '@hooks/use-current-account';
import { useLedgerRetryLifecycle } from '@hooks/use-ledger-retry-lifecycle';
import { InjectionMessage, InjectionMessageInstance } from '@inject/message';
import { AdenaLedgerConnector, Document, isLedgerAccount, LedgerError } from 'adena-module';
import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router';

interface ApproveSignTransactionLedgerLoadingState {
  requestData?: InjectionMessage;
  document?: Document;
}

const ApproveSignTransactionLedgerLoadingContainer: React.FC = () => {
  const location = useLocation();
  const { wallet } = useWalletContext();
  const { transactionService } = useAdenaContext();
  const { document, requestData } = location.state as ApproveSignTransactionLedgerLoadingState;
  const { currentAccount } = useCurrentAccount();
  const [completed, setCompleted] = useState(false);
  const { isActive, scheduleRetry } = useLedgerRetryLifecycle();

  useEffect(() => {
    if (currentAccount) {
      requestTransaction();
    }
  }, [currentAccount]);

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
    if (!currentAccount || !document || !wallet) {
      return false;
    }

    if (!isLedgerAccount(currentAccount)) {
      return false;
    }

    // Refuses while the device still shows a prompt that was cancelled in this panel.
    const connected = await AdenaLedgerConnector.openConnected().catch(() => null);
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
        .createTransactionWithLedger(ledgerConnector, currentAccount, document)
        .then(async ({ signed }) => {
          const encodedTransaction = transactionService.encodeTransaction(signed);
          chrome.runtime.sendMessage(
            InjectionMessageInstance.success(
              WalletResponseSuccessType.SIGN_SUCCESS,
              { encodedTransaction },
              requestData?.key,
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
              ),
            );
            return true;
          }
          if (error instanceof LedgerError && error.kind === 'UserRejected') {
            chrome.runtime.sendMessage(
              InjectionMessageInstance.failure(
                WalletResponseRejectType.SIGN_REJECTED,
                {},
                requestData?.key,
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
    if (!requestData) {
      closeApprovalSurface();
      return;
    }
    chrome.runtime.sendMessage(
      InjectionMessageInstance.failure(
        WalletResponseRejectType.SIGN_REJECTED,
        requestData.data,
        requestData.key,
      ),
    );
  };

  return <ApproveLedgerLoading document={document || null} onClickCancel={onClickCancel} />;
};

export default ApproveSignTransactionLedgerLoadingContainer;
