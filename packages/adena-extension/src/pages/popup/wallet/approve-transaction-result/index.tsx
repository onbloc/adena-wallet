import { closeApprovalSurface } from '@common/utils/side-panel-approval';
import TransactionResult from '@components/molecules/transaction-result';
import useAppNavigate from '@hooks/use-app-navigate';
import useLink from '@hooks/use-link';
import { InjectionMessage } from '@inject/message';
import { RoutePath } from '@types';
import React, { useCallback, useMemo } from 'react';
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

  const onClickViewHistory = useCallback(() => {
    if (response) {
      chrome.runtime.sendMessage(response);
    }
    if (isSuccess) {
      navigate(RoutePath.History);
      return;
    }

    closeApprovalSurface(response?.key);
  }, [response, navigate, isSuccess]);

  // Answer first: closing can sever the message channel mid-flight.
  const onClickClose = useCallback(async () => {
    if (response) {
      await chrome.runtime.sendMessage(response).catch(() => undefined);
    }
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
