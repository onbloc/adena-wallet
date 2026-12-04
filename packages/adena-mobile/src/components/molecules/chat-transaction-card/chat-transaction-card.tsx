import React, { ReactElement } from 'react';

import { ChatTransactionView } from '../../view-models';
import { ActivityDetailCard, toDetailRows } from '../activity-detail-card';

export interface ChatTransactionCardProps {
  transaction: ChatTransactionView;
  onCopy: (value: string, message?: string) => void;
  onOpenExplorer: (url: string) => void;
}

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
      rows={toDetailRows(transaction.rows, onCopy, onOpenExplorer)}
      moreRows={toDetailRows(transaction.moreRows, onCopy, onOpenExplorer)}
      onCopyHash={() => onCopy(transaction.hash, 'Transaction hash copied')}
      onOpenExplorer={explorerUrl ? () => onOpenExplorer(explorerUrl) : undefined}
      explorerName={transaction.explorerName}
    />
  );
};
