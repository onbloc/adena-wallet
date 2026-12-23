import { AiActivityOwner } from '@common/ai/ai-activity';
import { toHexHash } from '@common/utils/hash-utils';
import { useAiActivities } from '@hooks/ai/use-ai-activities';
import { useWalletHistory } from '@hooks/ai/use-wallet-history';
import useAppNavigate from '@hooks/use-app-navigate';
import useLink from '@hooks/use-link';
import { getTheme } from '@styles/theme';
import { RoutePath, TransactionInfo } from '@types';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

import { AiActivityList } from './ai-activity-list';
import { AiButton } from './ai-button';
import { AiIconName } from './ai-icons';
import { AiLabel } from './ai-layout';
import { AiRow } from './ai-row';

const iconOf = ({ type, valueType }: TransactionInfo): AiIconName => {
  if (type === 'TRANSFER' || type === 'TRANSFER_GRC721') return valueType === 'ACTIVE' ? 'deposit' : 'send';
  return 'swap';
};

export const activityTitle = ({ type, title, amount, amountUnresolved }: TransactionInfo): string =>
  type === 'TRANSFER' && amount.value && !amountUnresolved
    ? `${title} ${amount.value.replace(/^[+-]/, '')} ${amount.denom}`
    : title;

const descriptionOf = ({ status, description, date }: TransactionInfo): string =>
  [status === 'FAIL' ? 'Failed' : null, description, date.slice(11, 16)].filter(Boolean).join(' · ');

/** The wallet's transactions, with the ones made from a proposal marked. */
export const AiActivityTab = ({ owner }: { owner: AiActivityOwner }): ReactElement => {
  const activities = useAiActivities(owner);
  const { data, status, isSupported, isLoadingError, hasNextPage, isFetching, fetchNextPage } = useWalletHistory();
  const { navigate } = useAppNavigate();
  const { openScannerLink } = useLink();

  if (activities === undefined) return <Hint role='status'>Loading activity...</Hint>;
  const failed = isSupported && (isLoadingError || status === 'error');
  // The records of this device do not wait for the wallet's history.
  const loading = isSupported && !failed && data === null;

  const groups = data ?? [];
  const onChain = new Set(groups.flatMap(({ transactions }) => transactions.map(({ hash }) => toHexHash(hash))));
  const byAi = new Set((activities ?? []).flatMap(({ hash }) => (hash ? [toHexHash(hash)] : [])));
  // Not in the wallet's history: open, unsent, or not found there yet.
  const local = (activities ?? []).filter(({ hash }) => !hash || !onChain.has(toHexHash(hash)));

  return (
    <>
      {local.length > 0 && (
        <>
          <Heading as='h2'>From AI chats</Heading>
          <AiActivityList
            activities={local}
            onOpenScanner={(txhash): void => openScannerLink('/transactions/details', { txhash })}
          />
        </>
      )}
      {groups.map(({ title, transactions }) => (
        <React.Fragment key={title}>
          <Heading as='h2'>{title}</Heading>
          {transactions.map(transaction => (
            <AiRow
              key={transaction.hash}
              icon={iconOf(transaction)}
              title={activityTitle(transaction)}
              tag={byAi.has(toHexHash(transaction.hash)) ? 'AI' : undefined}
              description={descriptionOf(transaction)}
              onClick={(): void =>
                navigate(RoutePath.TransactionDetail, { state: { transactionInfo: transaction } })}
            />
          ))}
        </React.Fragment>
      ))}
      {activities === null && <Hint role='alert'>The activity of this device could not be read.</Hint>}
      {loading && <Hint role='status'>Loading activity...</Hint>}
      {failed && <Hint role='alert'>The transactions could not be loaded.</Hint>}
      {activities && local.length === 0 && groups.length === 0 && !failed && !loading && <Hint>No activity yet.</Hint>}
      {hasNextPage && (
        <AiButton
          disabled={isFetching}
          onClick={(): void => {
            fetchNextPage().catch(console.warn);
          }}
        >
          {isFetching ? 'Loading...' : 'Show more'}
        </AiButton>
      )}
    </>
  );
};

const Heading = styled(AiLabel)`
  margin-top: 6px;
  padding: 0 2px;
`;

const Hint = styled.p`
  padding: 16px 0;
  font-size: 12px;
  line-height: 17px;
  text-align: center;
  color: ${getTheme('neutral', '_3')};
`;
