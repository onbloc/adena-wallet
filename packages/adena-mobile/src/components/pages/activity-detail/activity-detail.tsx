import React, { Fragment, ReactElement, useState } from 'react';
import { Pressable, View } from 'react-native';

import { LocalTokenIcon } from '../../../domain/token';
import { useThemeColors } from '../../../theme';
import { Badge, Divider, Icon, IconName, Text, TextColor } from '../../atoms';
import { KeyValueRow, KeyValueRowProps, PopoverMenu, PopoverMenuItem, Screen, TokenImage, TopBar } from '../../molecules';
import { styles, SWAP_ICON_SIZE, TOKEN_ICON_SIZE } from './activity-detail.styles';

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

export interface ActivityDetailPageProps {
  // Type line, e.g. "Sent" or "Received +2".
  title: string;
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
  // Who carried it out, e.g. "GnoSwap", under the type line.
  caption?: string;
  // e.g. "November 8, 2024 1:42 PM".
  dateLabel?: string;
  rows: ActivityDetailRow[];
  // Bold labels and muted values between dividers; otherwise grey labels with semibold values.
  labelEmphasis?: boolean;
  // Secondary rows behind "Show more".
  moreRows?: ActivityDetailRow[];
  onCopyHash?: () => void;
  onOpenExplorer?: () => void;
  // e.g. "Gnoscan" or "Mintscan".
  explorerName?: string;
  onGetHelp?: () => void;
  onBack: () => void;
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

export const ActivityDetailPage = ({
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
  onBack,
}: ActivityDetailPageProps): ReactElement => {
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
    <Screen header={<TopBar onBack={onBack} />}>
      <Text variant='largeTitle' tabular color={headline ? amountColor : 'primary'} adjustsFontSizeToFit numberOfLines={headline ? 1 : 2} accessibilityRole='header'>
        {headline ?? 'Transaction details'}
      </Text>
      <View style={[styles.typeRow, swap && styles.swapTypeRow]}>
        {token && !failed
          ? <TokenImage symbol={token.symbol} localIcon={token.localIcon} imageUrl={token.imageUrl} size={TOKEN_ICON_SIZE} />
          : <Icon name={failed ? 'error' : icon} size={swap ? SWAP_ICON_SIZE : 24} color={failed ? colors.status.error : colors.icon.primary} />}
        <View style={styles.typeTexts}>
          <Text variant='row' numberOfLines={1}>{title}</Text>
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
    </Screen>
  );
};
