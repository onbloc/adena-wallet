import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { Badge, Text } from '../../atoms';
import { ChatLookupItemView, ChatLookupView } from '../../view-models';
import { ChatOwnerLabel } from '../chat-asset-list';
import { KeyValueRow } from '../key-value-row';
import { TokenImage } from '../token-image';
import { useStyles } from './chat-lookup-card.styles';

export interface ChatLookupCardProps {
  lookup: ChatLookupView;
}

const ICON_SIZE = 24;

const LookupItem = ({ item }: { item: ChatLookupItemView }): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.item} testID='chat-lookup-item'>
      <View style={styles.itemHeader}>
        {item.tokens.length > 0 && (
          <View style={styles.icons}>
            {item.tokens.map((token, index) => (
              <View key={token.key} style={index > 0 ? styles.overlap : undefined}>
                <TokenImage symbol={token.symbol} localIcon={token.localIcon} imageUrl={token.imageUrl} size={ICON_SIZE} />
              </View>
            ))}
          </View>
        )}
        <View style={styles.titles}>
          <Text variant='row'>{item.title}</Text>
          {item.subtitle ? <Text variant='meta' color='secondary'>{item.subtitle}</Text> : null}
        </View>
        {item.badge ? <Badge label={item.badge.label} tone={item.badge.tone} /> : null}
      </View>
      {item.progress !== undefined && (
        <View style={styles.track} accessibilityRole='progressbar' accessibilityValue={{ min: 0, max: 100, now: Math.round(item.progress * 100) }}>
          <View style={[styles.fill, { width: `${item.progress * 100}%` }]} />
        </View>
      )}
      <View style={styles.rows}>
        {item.rows.map(row => <KeyValueRow key={row.label} label={row.label} value={row.value} />)}
      </View>
    </View>
  );
};

// A GnoSwap order or liquidity lookup the assistant made: what the wallet verified from the result, nothing to confirm.
export const ChatLookupCard = ({ lookup }: ChatLookupCardProps): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.card} testID='chat-lookup'>
      <View style={styles.header}>
        <Text variant='row'>{lookup.title}</Text>
        {lookup.owner && <ChatOwnerLabel owner={lookup.owner} testID='chat-lookup-owner' />}
      </View>
      {lookup.items.map(item => <LookupItem key={item.key} item={item} />)}
      {lookup.more > 0 && <Text variant='meta' color='secondary' testID='chat-lookup-more'>{`+${lookup.more} more`}</Text>}
      {lookup.notice ? <Text variant='meta' color='secondary'>{lookup.notice}</Text> : null}
    </View>
  );
};
