import type { TransactionMessage, TransactionRequest } from '@adena-wallet/ai-sdk';
import { AiActivity } from '@common/ai/ai-activity';
import { ACTIVITY_STATE_TEXT, formatCoins, transactionErrorText } from '@common/ai/transaction-text';
import mixins from '@styles/mixins';
import { fonts, getTheme } from '@styles/theme';
import React, { ReactElement, useEffect, useRef, useState } from 'react';
import styled from 'styled-components';

export interface AiProposalCardProps {
  request: TransactionRequest;
  activity?: AiActivity;
  /** Activity has been read, so a proposal without one was never opened. */
  ready: boolean;
  onReview: (request: TransactionRequest) => Promise<void>;
  onOpenScanner: (hash: string) => void;
}

const useNow = (until: number): number => {
  const [now, setNow] = useState(Date.now);
  const expired = now >= until;
  useEffect(() => {
    if (expired) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [expired]);
  return now;
};

const expiryText = (milliseconds: number): string => {
  const minutes = Math.floor(milliseconds / 60_000);
  if (minutes < 1) return 'Expires in less than a minute';
  if (minutes < 60) return `Expires in ${minutes} min`;
  return `Expires in ${Math.floor(minutes / 60)} h`;
};

/** Drawn from the checked transaction itself, not from what the AI wrote about it. */
export const AiProposalCard = ({
  request,
  activity,
  ready,
  onReview,
  onOpenScanner,
}: AiProposalCardProps): ReactElement => {
  const now = useNow(request.expiresAt);
  const [opening, setOpening] = useState(false);
  const openingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const expired = now >= request.expiresAt;
  const state = activity?.state;
  const canReview = ready && !expired && (state === undefined || state === 'rejected');
  const status = state && (state !== 'rejected' || !expired) ? ACTIVITY_STATE_TEXT[state] : null;

  const review = async (): Promise<void> => {
    if (openingRef.current) return;
    openingRef.current = true;
    setOpening(true);
    setError(null);
    try {
      await onReview(request);
    }
    catch (reason) {
      setError(transactionErrorText(reason));
    }
    finally {
      openingRef.current = false;
      setOpening(false);
    }
  };

  return (
    <Card aria-label='Proposed transaction'>
      <Title>Proposed transaction</Title>
      {request.messages.map((message, index) => <Message key={index} message={message} />)}
      {status && <Status role='status' $failed={state === 'failed'}>{status}</Status>}
      {!status && <Status>{expired ? 'This proposal has expired.' : expiryText(request.expiresAt - now)}</Status>}
      {error && <Status role='alert' $failed>{error}</Status>}
      {canReview && (
        <ReviewButton
          type='button'
          disabled={opening}
          onClick={(): void => {
            review().catch(console.warn);
          }}
        >
          {opening ? 'Opening...' : 'Review transaction'}
        </ReviewButton>
      )}
      {activity?.hash && (
        <ScanButton type='button' onClick={(): void => onOpenScanner(activity.hash ?? '')}>
          View on GnoScan
        </ScanButton>
      )}
    </Card>
  );
};

const Message = ({ message: { type, value } }: { message: TransactionMessage }): ReactElement =>
  type === '/bank.MsgSend'
    ? (
        <Rows>
          <Row name='Send' value={formatCoins(value.amount)} />
          <Row name='To' value={value.to_address} />
        </Rows>
      )
    : (
        <Rows>
          <Row name='Realm' value={value.pkg_path} />
          <Row name='Function' value={value.func} />
          {(value.args ?? []).map((arg, index) => <Row key={index} name={`Arg ${index + 1}`} value={arg} />)}
          {value.send && <Row name='Send' value={formatCoins(value.send)} />}
          {value.max_deposit && <Row name='Max deposit' value={formatCoins(value.max_deposit)} />}
        </Rows>
      );

const Row = ({ name, value }: { name: string; value: string }): ReactElement => (
  <>
    <dt>{name}</dt>
    <dd>{value || '""'}</dd>
  </>
);

const Card = styled.section`
  ${mixins.flex({ align: 'stretch' })};
  gap: 10px;
  padding: 12px;
  border: 1px solid ${getTheme('neutral', '_7')};
  border-radius: 12px;
  background-color: ${getTheme('neutral', '_9')};
`;

const Title = styled.h3`
  ${fonts.body2Bold};
`;

const Rows = styled.dl`
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 6px 12px;
  max-height: 200px;
  padding-top: 10px;
  overflow-y: auto;
  border-top: 1px solid ${getTheme('neutral', '_7')};
  ${fonts.body3Reg};

  dt {
    color: ${getTheme('neutral', '_3')};
  }

  dd {
    min-width: 0;
    text-align: right;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
`;

const Status = styled.p<{ $failed?: boolean }>`
  ${fonts.captionReg};
  color: ${({ $failed, theme }): string => ($failed ? theme.red._3 : theme.neutral._3)};
`;

const ReviewButton = styled.button`
  ${fonts.body2Bold};
  height: 36px;
  border-radius: 10px;
  background-color: ${getTheme('primary', '_6')};

  &:disabled {
    opacity: 0.4;
  }
`;

const ScanButton = styled(ReviewButton)`
  background-color: ${getTheme('neutral', '_7')};
`;
