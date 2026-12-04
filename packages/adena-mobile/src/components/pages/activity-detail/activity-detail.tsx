import React, { ReactElement } from 'react';

import { ActivityDetailCard, ActivityDetailCardProps, Screen, TopBar } from '../../molecules';

export type { ActivityDetailRow } from '../../molecules';

export interface ActivityDetailPageProps extends Omit<ActivityDetailCardProps, 'title'> {
  // Type line, e.g. "Sent" or "Received +2".
  title: string;
  onBack: () => void;
}

export const ActivityDetailPage = ({ onBack, ...detail }: ActivityDetailPageProps): ReactElement => (
  <Screen header={<TopBar onBack={onBack} />}>
    <ActivityDetailCard {...detail} />
  </Screen>
);
