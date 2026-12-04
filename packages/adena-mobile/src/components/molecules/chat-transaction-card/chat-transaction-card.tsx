import React, { ReactElement } from 'react';

import { Button } from '../../atoms';
import { AmountTone, ChatTransactionView } from '../../view-models';
import { ActivityDetailCard } from '../activity-detail-card';

export interface ChatTransactionCardProps {
  transaction: ChatTransactionView;
  onCopy: (value: string, message?: string) => void;
  onOpenExplorer: (url: string) => void;
}

// A transaction the assistant looked up, shown in the chat as the Activity detail shows it, with no tap needed.
export const ChatTransactionCard = ({ transaction, onCopy, onOpenExplorer }: ChatTransactionCardProps): ReactElement => {
  const { explorerUrl } = transaction;

  return (
    <>
      <ActivityDetailCard
        title={transaction.title}
        amountLabel={transaction.amountLabel}
        amountColor={transaction.tone === AmountTone.POSITIVE ? 'success' : transaction.tone === AmountTone.MUTED ? 'disabled' : 'primary'}
        status={transaction.status}
        rows={transaction.rows.map(row => ({
          label: row.label,
          value: row.value,
          onCopy: row.copy ? (): void => onCopy(row.copy!.value, row.copy!.message) : undefined,
          copyLabel: row.copy?.label,
        }))}
      />
      {explorerUrl && (
        <Button label={`View on ${transaction.explorerName}`} tone='secondary' size='compact' trailingIcon='chevronRight' onPress={() => onOpenExplorer(explorerUrl)} />
      )}
    </>
  );
};
