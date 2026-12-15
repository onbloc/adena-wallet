import {
  isResultAnswered,
  keepingApprovalOpen,
  markResultAnswered,
} from '@common/utils/approval-response';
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
  const answerRef = useRef<Promise<unknown> | null>(null);
  useEffect(() => {
    if (!response || answerRef.current) {
      return;
    }
    // Reached again (back from History, reload): the dApp already has it.
    if (isResultAnswered(location.key)) {
      answerRef.current = Promise.resolve();
      return;
    }
    markResultAnswered(location.key);
    answerRef.current = chrome.runtime.sendMessage(keepingApprovalOpen(response)).catch(() => undefined);
  }, [response, location.key]);

  // Closing before the answer is delivered can sever the message channel, and the
  // background would then reply TRANSACTION_REJECTED for a submitted transaction.
  const closeAfterAnswer = useCallback(async () => {
    await answerRef.current;
    closeApprovalSurface(response?.key);
  }, [response]);

  const onClickViewHistory = useCallback(() => {
    if (isSuccess) {
      navigate(RoutePath.History);
      return;
    }

    closeAfterAnswer();
  }, [navigate, isSuccess, closeAfterAnswer]);

  const onClickClose = useCallback(() => {
    closeAfterAnswer();
  }, [closeAfterAnswer]);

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
