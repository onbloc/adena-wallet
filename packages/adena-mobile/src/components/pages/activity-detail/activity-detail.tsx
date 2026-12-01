import React, { ReactElement, useState } from 'react';
import { Pressable, View } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Badge, Divider, Icon, IconName, Text, TextColor } from '../../atoms';
import { KeyValueRow, KeyValueRowProps, PopoverMenu, PopoverMenuItem, Screen, TopBar } from '../../molecules';
import { styles } from './activity-detail.styles';

// Truncated values carry `onCopy` so the full string stays reachable.
export type ActivityDetailRow = Omit<KeyValueRowProps, 'emphasis'>;

export interface ActivityDetailPageProps {
  // Type line, e.g. "Sent" or "Received +2".
  title: string;
  // Headline amount; without one the page is titled "Transaction details".
  amountLabel?: string;
  amountColor: TextColor;
  status: 'Confirmed' | 'Failed';
  icon?: IconName;
  // e.g. "November 8, 2024 1:42 PM".
  dateLabel?: string;
  rows: ActivityDetailRow[];
  // Secondary rows behind "Show more".
  moreRows?: ActivityDetailRow[];
  onCopyHash?: () => void;
  onOpenExplorer?: () => void;
  // e.g. "Gnoscan" or "Mintscan".
  explorerName?: string;
  onBack: () => void;
}

const RowList = ({ rows }: { rows: ActivityDetailRow[] }): ReactElement => (
  <View>
    {rows.map((row, index) => (
      <View key={row.label}>
        {index > 0 && <Divider />}
        <KeyValueRow {...row} labelEmphasis />
      </View>
    ))}
  </View>
);

export const ActivityDetailPage = ({
  title,
  amountLabel,
  amountColor,
  status,
  icon = 'activity',
  dateLabel,
  rows,
  moreRows = [],
  onCopyHash,
  onOpenExplorer,
  explorerName = 'explorer',
  onBack,
}: ActivityDetailPageProps): ReactElement => {
  const colors = useThemeColors();
  const [expanded, setExpanded] = useState(false);
  const failed = status === 'Failed';
  const menuItems: PopoverMenuItem[] = [
    ...(onCopyHash ? [{ key: 'copy', label: 'Copy transaction ID', icon: 'copy' as const, onPress: onCopyHash, testID: 'activity-copy-hash' }] : []),
    ...(onOpenExplorer ? [{ key: 'explorer', label: `View on ${explorerName}`, icon: 'externalLink' as const, onPress: onOpenExplorer, testID: 'activity-open-explorer' }] : []),
  ];

  const handleToggle = (): void => setExpanded(current => !current);

  return (
    <Screen header={<TopBar onBack={onBack} />}>
      <Text variant='largeTitle' tabular color={amountLabel ? amountColor : 'primary'} adjustsFontSizeToFit numberOfLines={amountLabel ? 1 : 2} accessibilityRole='header'>
        {amountLabel ?? 'Transaction details'}
      </Text>
      <View style={styles.typeRow}>
        <Icon name={failed ? 'error' : icon} size={24} color={failed ? colors.status.error : colors.icon.primary} />
        <View style={styles.typeTexts}>
          <Text variant='row' numberOfLines={1}>{title}</Text>
          {(dateLabel || failed) && (
            <View style={styles.dateRow}>
              {dateLabel && <Text variant='meta' color='secondary' numberOfLines={1} style={styles.date}>{dateLabel}</Text>}
              {failed && <Badge label={status} tone='error' />}
            </View>
          )}
        </View>
        {menuItems.length > 0 && <PopoverMenu items={menuItems} testID='activity-menu' />}
      </View>
      <RowList rows={rows} />
      {moreRows.length > 0 && (
        <>
          <Pressable accessibilityRole='button' accessibilityState={{ expanded }} onPress={handleToggle} style={styles.toggle} hitSlop={8}>
            <Text variant='meta' color='secondary'>{expanded ? 'Show less' : 'Show more'}</Text>
            <Icon name={expanded ? 'chevronUp' : 'chevronDown'} size={16} color={colors.icon.secondary} />
          </Pressable>
          {expanded && <RowList rows={moreRows} />}
        </>
      )}
    </Screen>
  );
};
