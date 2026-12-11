import { keepingApprovalOpen } from '@common/utils/approval-response';
import { closeApprovalSurface } from '@common/utils/side-panel-approval';
import TransactionResult from '@components/molecules/transaction-result';
import useAppNavigate from '@hooks/use-app-navigate';
import useLink from '@hooks/use-link';
import { InjectionMessage } from '@inject/message';
import { RoutePath } from '@types';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { useLocation } from 'react-router';

const ApproveTransactionResult: React.FC = () => {
  const { navigate } = useAppNavigate();
  const { openScannerLink } = useLink();
  const location = useLocation();
  const response: InjectionMessage | undefined = location.state?.response;
  const isSuccess = response?.status === 'success';
  const failureErrorMessage = useMemo(() => {
    const error = response?.data?.error;

    if (!error) {
      return 'Unknown error';
    }

    if (typeof error === 'string') {
      return error;
    }

    if (typeof error?.message === 'string') {
      return error.message;
    }

    return 'Unknown error';
  }, [response]);

  // The dApp gets its answer as soon as the result shows; the screen stays
  // until the user closes it.
  const answeredRef = useRef(false);
  useEffect(() => {
    if (!response || answeredRef.current) {
      return;
    }
    answeredRef.current = true;
    chrome.runtime.sendMessage(keepingApprovalOpen(response)).catch(() => undefined);
  }, [response]);

  const onClickViewHistory = useCallback(() => {
    if (isSuccess) {
      navigate(RoutePath.History);
      return;
    }

    closeApprovalSurface(response?.key);
  }, [response, navigate, isSuccess]);

  const onClickClose = useCallback(() => {
    closeApprovalSurface(response?.key);
  }, [response]);

  const onClickViewGnoscan = useCallback(() => {
    if (!response || response.status !== 'success') {
      return;
    }

    const txHash
      = response?.data?.hash
        || response?.data?.txhash
        || response?.data?.txHash
        || response?.data?.transactionHash;

    if (!txHash || typeof txHash !== 'string') {
      return;
    }

    openScannerLink('/transactions/details', { txhash: txHash });
  }, [response, openScannerLink]);

  return (
    <TransactionResult
      status={isSuccess ? 'SUCCESS' : 'FAILED'}
      errorMessage={failureErrorMessage}
      onClickViewHistory={onClickViewHistory}
      onClickViewGnoscan={onClickViewGnoscan}
      onClickClose={onClickClose}
    />
  );
};

export default ApproveTransactionResult;
