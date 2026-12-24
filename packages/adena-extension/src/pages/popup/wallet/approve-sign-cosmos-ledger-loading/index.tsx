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
import { InjectionMessage } from '@inject/message';
import { CosmosResponseExecuteType } from '@inject/types';
import { RoutePath } from '@types';
import { AdenaLedgerConnector, isLedgerAccount, LedgerError } from 'adena-module';
import React, { useEffect, useRef, useState } from 'react';

// Duplicated from approve-sign-cosmos/index.tsx and inject/message/methods/
// cosmos.ts because the SDK's `WalletMessageInfo` table still throws on
// Cosmos response types. Consolidate once the SDK catches up.
function createCosmosResponse(
  type: CosmosResponseExecuteType,
  status: 'success' | 'failure',
  key: string | undefined,
  data?: Record<string, unknown>,
  message = '',
): InjectionMessage {
  return {
    code: status === 'success' ? 0 : 1,
    key,
    type: type as unknown as WalletResponseType,
    status,
    message,
    data,
  };
}

const ApproveSignCosmosLedgerLoadingContainer: React.FC = () => {
  const { params } = useAppNavigate<RoutePath.ApproveSignCosmosLedgerLoading>();
  const { transactionService } = useAdenaContext();
  const { currentAccount } = useCurrentAccount();
  const { signDoc, responseKey } = params;

  const [completed, setCompleted] = useState(false);
  // Prevent the retry loop from firing signRaw twice if the effect re-runs
  // while a request is already in flight on the device.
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
    // Mirror approve-sign-ledger-loading's retry cadence: transport hiccups
    // (app locked, cable jostled) surface as "Ledger …" errors and retry
    // after 1s. Terminal outcomes (success / user reject) flip `completed`
    // and break the loop.
    if (!done) {
      scheduleRetry(() => requestLedgerSign());
    }
  };

  const signWithLedger = async (): Promise<boolean> => {
    if (!currentAccount || !signDoc) {
      return false;
    }
    if (!isLedgerAccount(currentAccount)) {
      return false;
    }

    // Refuses while the device still shows a prompt that was cancelled in this panel.
    const connected = await AdenaLedgerConnector.openConnected().catch(() => null);
    // Release the device afterwards: a side panel stays open for the next approval.
    try {
      // The approval may have been left or replaced while looking for the device.
      if (!connected || !isActive()) {
        return false;
      }
      const ledgerConnector = AdenaLedgerConnector.fromTransport(connected);

      try {
        const response = await transactionService.signCosmosAminoDocWithLedger(
          ledgerConnector,
          currentAccount,
          signDoc,
        );
        chrome.runtime.sendMessage(
          createCosmosResponse(CosmosResponseExecuteType.SIGN_COSMOS_AMINO, 'success', responseKey, {
            signed: response.signed,
            signature: response.signature,
          }),
        );
        closeApprovalSurface(responseKey);
        return true;
      }
      catch (error) {
        const message = (error as Error)?.message ?? String(error);
        if (error instanceof LedgerError && error.kind === 'UserRejected') {
          chrome.runtime.sendMessage(
            createCosmosResponse(
              CosmosResponseExecuteType.SIGN_COSMOS_AMINO,
              'failure',
              responseKey,
              undefined,
              WalletResponseRejectType.SIGN_REJECTED,
            ),
          );
          closeApprovalSurface(responseKey);
          return true;
        }
        // A device holding a different seed never succeeds on retry, so answer
        // the request instead of re-prompting the device every second.
        if (error instanceof LedgerError && error.kind === 'AccountMismatch') {
          chrome.runtime.sendMessage(
            createCosmosResponse(
              CosmosResponseExecuteType.SIGN_COSMOS_AMINO,
              'failure',
              responseKey,
              undefined,
              WalletResponseFailureType.ACCOUNT_MISMATCH,
            ),
          );
          closeApprovalSurface(responseKey);
          return true;
        }
        if (message.includes('Ledger')) {
          return false;
        }
        chrome.runtime.sendMessage(
          createCosmosResponse(
            CosmosResponseExecuteType.SIGN_COSMOS_AMINO,
            'failure',
            responseKey,
            { error: message },
            WalletResponseFailureType.UNEXPECTED_ERROR,
          ),
        );
        closeApprovalSurface(responseKey);
        return true;
      }
    }
    finally {
      await connected?.close().catch(() => undefined);
    }
  };

  const onClickCancel = (): void => {
    chrome.runtime.sendMessage(
      createCosmosResponse(
        CosmosResponseExecuteType.SIGN_COSMOS_AMINO,
        'failure',
        responseKey,
        undefined,
        WalletResponseRejectType.SIGN_REJECTED,
      ),
    );
    closeApprovalSurface(responseKey);
  };

  return <ApproveLedgerLoading document={null} onClickCancel={onClickCancel} />;
};

export default ApproveSignCosmosLedgerLoadingContainer;
