import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { Text } from '../../atoms';
import { ChatRankingRowView, ChatRankingView } from '../../view-models';
import { AssetRow } from '../asset-row';
import { TokenImage } from '../token-image';
import { useStyles } from './chat-ranking-list.styles';

export interface ChatRankingListProps {
  ranking: ChatRankingView;
}

const RankingRow = ({ row }: { row: ChatRankingRowView }): ReactElement => {
  const styles = useStyles();
  const { token } = row;

  return (
    <AssetRow
      // A token's icon leaves no room for the rank, so it goes in front of the name.
      name={token ? `${row.rank}. ${row.name}` : row.name}
      quantity={row.caption}
      value={row.value}
      change={row.detail ? { label: row.detail, trend: row.trend } : undefined}
      valueLoading={row.valueLoading}
      icon={token
        ? <TokenImage symbol={token.symbol} localIcon={token.localIcon} imageUrl={token.imageUrl} />
        : <View style={styles.badge}><Text variant='meta' tabular>{row.rank}</Text></View>}
    />
  );
};

// What a chain trend lookup returned (tokens or NFT collections by activity, holders or age, the latest mints), drawn like the home token list.
export const ChatRankingList = ({ ranking }: ChatRankingListProps): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.ranking} testID='chat-ranking'>
      <Text variant='meta' color='secondary'>{ranking.title}</Text>
      {ranking.rows.map(row => <RankingRow key={row.key} row={row} />)}
      {ranking.truncated && <Text variant='meta' color='secondary'>Lower-ranked rows are not shown.</Text>}
    </View>
  );
};
