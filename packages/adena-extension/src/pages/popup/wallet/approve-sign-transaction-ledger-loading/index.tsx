import {
  WalletResponseFailureType,
  WalletResponseRejectType,
  WalletResponseSuccessType,
} from '@adena-wallet/sdk';
import { closeApprovalSurface } from '@common/utils/side-panel-approval';
import { ApproveLedgerLoading } from '@components/molecules';
import { useAdenaContext, useWalletContext } from '@hooks/use-context';
import { useCurrentAccount } from '@hooks/use-current-account';
import { InjectionMessage, InjectionMessageInstance } from '@inject/message';
import { AdenaLedgerConnector, Document, isLedgerAccount, LedgerError } from 'adena-module';
import React, { useEffect, useRef, useState } from 'react';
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

  useEffect(() => {
    if (currentAccount) {
      requestTransaction();
    }
  }, [currentAccount]);

  // In the side panel a newer request can replace this screen; stop retrying
  // the device for the request it left behind.
  const unmountedRef = useRef(false);
  useEffect(() => {
    unmountedRef.current = false;
    return (): void => {
      unmountedRef.current = true;
    };
  }, []);

  const requestTransaction = async (): Promise<void> => {
    if (completed || unmountedRef.current) {
      return;
    }
    const result = await createLedgerTransaction();
    if (unmountedRef.current) {
      return;
    }
    setCompleted(result);
    setTimeout(() => !result && requestTransaction(), 1000);
  };

  const createLedgerTransaction = async (): Promise<boolean> => {
    if (!currentAccount || !document || !wallet) {
      return false;
    }

    if (!isLedgerAccount(currentAccount)) {
      return false;
    }

    const connected = await AdenaLedgerConnector.openConnected();
    if (!connected) {
      console.log('Ledger not found');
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
