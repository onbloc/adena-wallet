import {
  WalletResponseFailureType,
  WalletResponseRejectType,
  WalletResponseType,
} from '@adena-wallet/sdk';
import { closeApprovalSurface } from '@common/utils/side-panel-approval';
import { ApproveLedgerLoading } from '@components/molecules';
import useAppNavigate from '@hooks/use-app-navigate';
import { useAdenaContext } from '@hooks/use-context';
import { useCurrentAccount } from '@hooks/use-current-account';
import { useLedgerRetryLifecycle } from '@hooks/use-ledger-retry-lifecycle';
import { InjectionMessage, InjectionMessageInstance } from '@inject/message';
import { SignArbitraryExecuteType } from '@inject/types';
import { RoutePath } from '@types';
import { AdenaLedgerConnector, isLedgerAccount, LedgerError } from 'adena-module';
import React, { useEffect, useRef, useState } from 'react';

// Only the success response needs this, for the same reason as
// approve-sign-arbitrary/index.tsx: the SDK's `WalletMessageInfo` has no
// SIGN_ARBITRARY row. Failures use the SDK builder so one condition always
// answers with one shape. Consolidate once the SDK catches up.
function createSignArbitraryResponse(
  status: 'success' | 'failure',
  key: string | undefined,
  data?: Record<string, unknown>,
  message = '',
): InjectionMessage {
  return {
    code: status === 'success' ? 0 : 1,
    key,
    type: SignArbitraryExecuteType.SIGN_ARBITRARY as unknown as WalletResponseType,
    status,
    message,
    data,
  };
}

const ApproveSignArbitraryLedgerLoadingContainer: React.FC = () => {
  const { params } = useAppNavigate<RoutePath.ApproveSignArbitraryLedgerLoading>();
  const { transactionService } = useAdenaContext();
  const { currentAccount } = useCurrentAccount();
  const { chainId, signer, data, responseKey } = params;

  const [completed, setCompleted] = useState(false);
  // Stops the retry loop firing a second request at the device while one is
  // already in flight.
  const inFlightRef = useRef(false);
  const { isActive, scheduleRetry } = useLedgerRetryLifecycle();

  useEffect(() => {
    if (!currentAccount || completed) {
      return;
    }
    requestLedgerSign();
  }, [currentAccount]);

  const requestLedgerSign = async (): Promise<void> => {
    if (inFlightRef.current || !isActive()) {
      return;
    }
    inFlightRef.current = true;
    const done = await signWithLedger();
    inFlightRef.current = false;
    if (!isActive()) {
      return;
    }
    setCompleted(done);
    // Mirrors the other Ledger loading pages: transport hiccups (app locked,
    // cable jostled) surface as errors and retry after a second, while terminal
    // outcomes flip `completed` and break the loop.
    if (!done) {
      scheduleRetry(() => requestLedgerSign());
    }
  };

  const signWithLedger = async (): Promise<boolean> => {
    if (!currentAccount || !chainId || !signer || !data) {
      return false;
    }
    if (!isLedgerAccount(currentAccount)) {
      return false;
    }

    const connected = await AdenaLedgerConnector.openConnected();
    // Release the device afterwards: a side panel stays open for the next approval.
    try {
      // The approval may have been left or replaced while looking for the device.
      if (!connected || !isActive()) {
        return false;
      }
      const ledgerConnector = AdenaLedgerConnector.fromTransport(connected);

      try {
        const response = await transactionService.signArbitraryDocWithLedger(
          ledgerConnector,
          currentAccount,
          chainId,
          signer,
          data,
        );
        chrome.runtime.sendMessage(
          createSignArbitraryResponse('success', responseKey, { ...response }),
        );
        closeApprovalSurface(responseKey);
        return true;
      }
      catch (error) {
        const message = (error as Error)?.message ?? String(error);
        if (error instanceof LedgerError && error.kind === 'UserRejected') {
          chrome.runtime.sendMessage(
            InjectionMessageInstance.failure(WalletResponseRejectType.SIGN_REJECTED, {}, responseKey),
          );
          closeApprovalSurface(responseKey);
          return true;
        }
        // A device holding a different seed never succeeds on retry, so answer
        // the request rather than re-prompting it every second.
        if (error instanceof LedgerError && error.kind === 'AccountMismatch') {
          chrome.runtime.sendMessage(
            InjectionMessageInstance.failure(
              WalletResponseFailureType.ACCOUNT_MISMATCH,
              { error: message },
              responseKey,
            ),
          );
          closeApprovalSurface(responseKey);
          return true;
        }
        return false;
      }
    }
    finally {
      await connected?.close().catch(() => undefined);
    }
  };

  const onClickCancel = (): void => {
    chrome.runtime.sendMessage(
      InjectionMessageInstance.failure(WalletResponseRejectType.SIGN_REJECTED, {}, responseKey),
    );
    closeApprovalSurface(responseKey);
  };

  return <ApproveLedgerLoading document={null} onClickCancel={onClickCancel} />;
};

export default ApproveSignArbitraryLedgerLoadingContainer;
