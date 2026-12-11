import React, { ReactElement } from 'react';

import { ActivityDetailRowView, ChatTransactionView } from '../../view-models';
import { ActivityDetailCard, ActivityDetailRow } from '../activity-detail-card';

export interface ChatTransactionCardProps {
  transaction: ChatTransactionView;
  onCopy: (value: string, message?: string) => void;
  onOpenExplorer: (url: string) => void;
}

// A row with what a tap on it does: copy the full value, or open the transaction on its explorer.
const toRows = (
  rows: ActivityDetailRowView[],
  onCopy: ChatTransactionCardProps['onCopy'],
  onOpen: ChatTransactionCardProps['onOpenExplorer'],
): ActivityDetailRow[] => rows.map(({ copy, open, ...row }) => ({
  ...row,
  onCopy: copy ? (): void => onCopy(copy.value, copy.message) : undefined,
  copyLabel: copy?.label,
  onOpen: open ? (): void => onOpen(open.url) : undefined,
  openLabel: open?.label,
}));

// A transaction the assistant looked up, shown in the chat as the Activity detail shows it, with no tap needed.
export const ChatTransactionCard = ({ transaction, onCopy, onOpenExplorer }: ChatTransactionCardProps): ReactElement => {
  const { explorerUrl } = transaction;

  return (
    <ActivityDetailCard
      title={transaction.title}
      amountLabel={transaction.amountLabel}
      amountColor={transaction.status === 'Failed' ? 'disabled' : 'primary'}
      status={transaction.status}
      icon={transaction.icon}
      dateLabel={transaction.dateLabel}
      rows={toRows(transaction.rows, onCopy, onOpenExplorer)}
      moreRows={toRows(transaction.moreRows, onCopy, onOpenExplorer)}
      onCopyHash={(): void => onCopy(transaction.hash, 'Transaction hash copied')}
      onOpenExplorer={explorerUrl ? (): void => onOpenExplorer(explorerUrl) : undefined}
      explorerName={transaction.explorerName}
    />
  );
};
