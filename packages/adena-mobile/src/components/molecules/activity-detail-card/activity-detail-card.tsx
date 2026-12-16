import React, { Fragment, ReactElement, useState } from 'react';
import { Pressable, View } from 'react-native';

import { LocalTokenIcon } from '../../../domain/token';
import { useThemeColors } from '../../../theme';
import { Badge, Divider, Icon, IconName, Text, TextColor } from '../../atoms';
import { KeyValueRow, KeyValueRowProps } from '../key-value-row';
import { PopoverMenu, PopoverMenuItem } from '../popover-menu';
import { TokenImage } from '../token-image';
import { styles } from './activity-detail-card.styles';

// Truncated values carry `onCopy` so the full string stays reachable.
export type ActivityDetailRow = Omit<KeyValueRowProps, 'emphasis' | 'labelEmphasis'>;

export interface ActivityDetailToken {
  symbol: string;
  localIcon?: LocalTokenIcon;
  imageUrl?: string;
}

export interface ActivityDetailSwapSide {
  // Caption above the amount, e.g. the token name.
  label?: string;
  amountLabel: string;
  fiatLabel?: string;
}

export interface ActivityDetailCardProps {
  // Type line, e.g. "Sent" or "Received +2"; a looked-up call carries none, since the indexer does not say which function it called.
  title?: string;
  // Headline amount; without one the page is titled "Transaction details".
  amountLabel?: string;
  amountColor: TextColor;
  // USD value of the amount, e.g. "$5.00".
  amountFiatLabel?: string;
  status: 'Confirmed' | 'Failed';
  icon?: IconName;
  // Shown instead of `icon` for a transfer of a known token.
  token?: ActivityDetailToken;
  // Swap: sent and received blocks; the always-visible rows then follow "Show more".
  swap?: { sent: ActivityDetailSwapSide; received: ActivityDetailSwapSide };
  caption?: string;
  // e.g. "November 8, 2024 1:42 PM".
  dateLabel?: string;
  rows: ActivityDetailRow[];
  labelEmphasis?: boolean;
  // Secondary rows behind "Show more".
  moreRows?: ActivityDetailRow[];
  onCopyHash?: () => void;
  onOpenExplorer?: () => void;
  // e.g. "Gnoscan" or "Mintscan".
  explorerName?: string;
  onGetHelp?: () => void;
}

const RowList = ({ rows, labelEmphasis }: { rows: ActivityDetailRow[]; labelEmphasis: boolean }): ReactElement => {
  if (!labelEmphasis) {
    return (
      <View style={styles.rows}>
        {rows.map(row => <KeyValueRow key={row.label} {...row} emphasis />)}
      </View>
    );
  }

  return (
    <View>
      {rows.map((row, index) => (
        <Fragment key={row.label}>
          {index > 0 && <Divider />}
          <View style={styles.dividedRow}><KeyValueRow {...row} labelEmphasis /></View>
        </Fragment>
      ))}
    </View>
  );
};

const SwapSide = ({ side }: { side: ActivityDetailSwapSide }): ReactElement => (
  <View style={styles.swapSide}>
    {side.label && <Text variant='meta' color='secondary' numberOfLines={1}>{side.label}</Text>}
    <Text variant='title' tabular adjustsFontSizeToFit numberOfLines={1}>{side.amountLabel}</Text>
    {side.fiatLabel && <Text variant='meta' color='secondary' tabular>{side.fiatLabel}</Text>}
  </View>
);

// A transaction as the Activity detail shows it: amount, type and date, the main rows, the rest behind "Show more".
// The detail page and the assistant's in-place card draw the same thing.
export const ActivityDetailCard = ({
  title,
  amountLabel,
  amountColor,
  amountFiatLabel,
  status,
  icon = 'activity',
  token,
  swap,
  caption,
  dateLabel,
  rows,
  labelEmphasis = false,
  moreRows = [],
  onCopyHash,
  onOpenExplorer,
  explorerName = 'explorer',
  onGetHelp,
}: ActivityDetailCardProps): ReactElement => {
  const colors = useThemeColors();
  const [expanded, setExpanded] = useState(false);
  const failed = status === 'Failed';
  const headline = swap ? undefined : amountLabel;
  const menuItems: PopoverMenuItem[] = [
    ...(onCopyHash ? [{ key: 'copy', label: 'Copy transaction ID', icon: 'copy' as const, onPress: onCopyHash, testID: 'activity-copy-hash' }] : []),
    ...(onOpenExplorer ? [{ key: 'explorer', label: `View on ${explorerName}`, icon: 'externalLink' as const, onPress: onOpenExplorer, testID: 'activity-open-explorer' }] : []),
    ...(onGetHelp ? [{ key: 'help', label: 'Get help', icon: 'info' as const, onPress: onGetHelp, testID: 'activity-get-help' }] : []),
  ];

  const handleToggle = (): void => setExpanded(current => !current);

  const more = moreRows.length > 0 && (
    <>
      <Pressable accessibilityRole='button' accessibilityState={{ expanded }} onPress={handleToggle} style={styles.toggle} hitSlop={8}>
        <Text variant='meta' color='secondary'>{expanded ? 'Show less' : 'Show more'}</Text>
        <Icon name={expanded ? 'chevronUp' : 'chevronDown'} size={16} color={colors.icon.secondary} />
      </Pressable>
      {expanded && <RowList rows={moreRows} labelEmphasis={labelEmphasis} />}
    </>
  );

  return (
    <View style={styles.body}>
      <Text variant='largeTitle' tabular color={headline ? amountColor : 'primary'} adjustsFontSizeToFit numberOfLines={headline ? 1 : 2} accessibilityRole='header'>
        {headline ?? 'Transaction details'}
      </Text>
      <View style={styles.typeRow}>
        {token && !failed
          ? <TokenImage symbol={token.symbol} localIcon={token.localIcon} imageUrl={token.imageUrl} size={32} />
          : <Icon name={failed ? 'error' : icon} size={24} color={failed ? colors.status.error : colors.icon.primary} />}
        <View style={styles.typeTexts}>
          {title ? <Text variant='row' numberOfLines={1}>{title}</Text> : null}
          {caption && <Text variant='meta' color='secondary' numberOfLines={1}>{caption}</Text>}
          {(dateLabel || failed) && (
            <View style={styles.dateRow}>
              {dateLabel && <Text variant='meta' color='secondary' numberOfLines={1} style={styles.date}>{dateLabel}</Text>}
              {failed && <Badge label={status} tone='error' />}
            </View>
          )}
        </View>
        {menuItems.length > 0 && <PopoverMenu items={menuItems} testID='activity-menu' />}
      </View>
      {swap
        ? (
            <>
              <View style={styles.swap}>
                <SwapSide side={swap.sent} />
                <Icon name='arrowDown' size={20} color={colors.icon.secondary} />
                <SwapSide side={swap.received} />
              </View>
              {more}
              <RowList rows={rows} labelEmphasis={labelEmphasis} />
            </>
          )
        : (
            <>
              {headline && amountFiatLabel && <Text variant='body' color='secondary' tabular>{amountFiatLabel}</Text>}
              <RowList rows={rows} labelEmphasis={labelEmphasis} />
              {more}
            </>
          )}
    </View>
  );
};
