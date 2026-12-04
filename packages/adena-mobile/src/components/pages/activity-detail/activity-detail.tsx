import React, { ReactElement } from 'react';

import { Button, TextColor } from '../../atoms';
import { ActivityDetailCard, KeyValueRowProps, Screen, TopBar } from '../../molecules';

export interface ActivityDetailPageProps {
  title: string;
  amountLabel?: string;
  amountColor: TextColor;
  status: 'Confirmed' | 'Failed';
  // Truncated values carry `onCopy` so the full string stays reachable.
  rows: KeyValueRowProps[];
  onOpenExplorer?: () => void;
  // e.g. "Gnoscan" or "Mintscan".
  explorerName?: string;
  onBack: () => void;
}

export const ActivityDetailPage = ({ title, amountLabel, amountColor, status, rows, onOpenExplorer, explorerName = 'explorer', onBack }: ActivityDetailPageProps): ReactElement => (
  <Screen
    header={<TopBar title='Activity detail' onBack={onBack} />}
    footer={onOpenExplorer && <Button label={`View on ${explorerName}`} tone='secondary' trailingIcon='chevronRight' onPress={onOpenExplorer} />}
  >
    <ActivityDetailCard title={title} amountLabel={amountLabel} amountColor={amountColor} status={status} rows={rows} />
  </Screen>
);
