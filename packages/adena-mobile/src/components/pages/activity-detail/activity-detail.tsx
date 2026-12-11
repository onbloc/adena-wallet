import React, { ReactElement } from 'react';

import { ActivityDetailCard, ActivityDetailCardProps, Screen, TopBar } from '../../molecules';

export type { ActivityDetailRow, ActivityDetailSwapSide, ActivityDetailToken } from '../../molecules';

export interface ActivityDetailPageProps extends ActivityDetailCardProps {
  onBack: () => void;
}

export const ActivityDetailPage = ({ onBack, ...detail }: ActivityDetailPageProps): ReactElement => (
  <Screen header={<TopBar onBack={onBack} />}>
    <ActivityDetailCard {...detail} />
  </Screen>
);
