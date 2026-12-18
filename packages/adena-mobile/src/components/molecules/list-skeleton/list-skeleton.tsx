import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { Skeleton } from '../../atoms';
import { styles } from './list-skeleton.styles';

export interface ListSkeletonProps {
  rows?: number;
  testID?: string;
}

// Placeholder list while rows are searched for: a circle and two lines per row.
export const ListSkeleton = ({ rows = 5, testID }: ListSkeletonProps): ReactElement => (
  <View style={styles.list} accessible accessibilityLabel='Loading' accessibilityState={{ busy: true }} testID={testID}>
    {Array.from({ length: rows }, (_, row) => (
      <View key={`row-${row}`} style={styles.row}>
        <Skeleton width={32} height={32} rounded />
        <View style={styles.lines}>
          <Skeleton width={136} height={10} rounded />
          <Skeleton width={80} height={10} rounded />
        </View>
      </View>
    ))}
  </View>
);
