import React, { ReactElement } from 'react';
import { Pressable, PressableStateCallbackType, StyleProp, useWindowDimensions, View, ViewStyle } from 'react-native';

import { LocalTokenIcon } from '../../../domain/token';
import { useThemeColors } from '../../../theme';
import { Button, Icon, Text } from '../../atoms';
import { QrCode, SheetFrame, TokenImage } from '../../molecules';
import { useStyles } from './receive.styles';

export interface ReceivePageProps {
  accountName: string;
  address: string;
  networkName: string;
  // Native coin of the network, shown beside its name.
  tokenSymbol?: string;
  tokenLocalIcon?: LocalTokenIcon;
  tokenImageUrl?: string;
  onCopy: () => void;
  onShare: () => void;
  onClose: () => void;
  onOpenNetworks?: () => void;
  onScan?: () => void;
}

// Presented as a native form sheet (see the Receive route). The sheet does not scroll, so short screens get a smaller code to keep every action visible.
const COMPACT_HEIGHT = 720;

export const ReceivePage = ({
  accountName,
  address,
  networkName,
  tokenSymbol,
  tokenLocalIcon,
  tokenImageUrl,
  onCopy,
  onShare,
  onClose,
  onOpenNetworks,
  onScan,
}: ReceivePageProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const { height } = useWindowDimensions();
  const compact = height < COMPACT_HEIGHT;
  const network = (
    <>
      {tokenSymbol && <TokenImage symbol={tokenSymbol} localIcon={tokenLocalIcon} imageUrl={tokenImageUrl} size={24} />}
      <Text variant='row' numberOfLines={1} style={styles.networkName}>{networkName}</Text>
      {onOpenNetworks && <Icon name='chevronDown' size={18} color={colors.icon.primary} />}
    </>
  );
  const styleNetwork = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.network, pressed && styles.pressed];

  return (
    <SheetFrame title='Receive' description={`Only send ${networkName} assets to this address.`} onClose={onClose}>
      <View style={styles.body}>
        <View style={[styles.qr, compact && styles.qrCompact]}>
          <QrCode value={address} size={compact ? 150 : 208} />
        </View>
        {onOpenNetworks
          ? <Pressable accessibilityRole='button' accessibilityLabel={networkName} onPress={onOpenNetworks} style={styleNetwork}>{network}</Pressable>
          : <View style={styles.network}>{network}</View>}
        <View style={styles.identity}>
          <Text variant='row' align='center' numberOfLines={1}>{accountName}</Text>
          <Text variant='meta' color='secondary' align='center' tabular selectable>{address}</Text>
        </View>
        <View style={styles.actions}>
          <Button label='Copy address' leadingIcon='copy' tone='secondary' size='compact' fullWidth={false} style={styles.action} onPress={onCopy} />
          <Button label='Share' leadingIcon='share' tone='secondary' size='compact' fullWidth={false} style={styles.action} onPress={onShare} />
        </View>
        {onScan && <Button label='Scan a QR code' tone='secondary' onPress={onScan} />}
      </View>
    </SheetFrame>
  );
};
