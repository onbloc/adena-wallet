import React, { ReactElement } from 'react';
import { Pressable, PressableStateCallbackType, StyleProp, useWindowDimensions, View, ViewStyle } from 'react-native';

import { LocalTokenIcon } from '../../../domain/token';
import { useThemeColors } from '../../../theme';
import { formatAddress } from '../../../utils/address';
import { Button, Divider, Icon, Text } from '../../atoms';
import { QrCode, SheetFrame, TokenImage } from '../../molecules';
import { useStyles } from './receive.styles';

// 'options': the account with Copy address / Show QR. 'qr': the address as a QR code.
export type ReceiveView = 'options' | 'qr';

export interface ReceivePageProps {
  view: ReceiveView;
  accountName: string;
  address: string;
  networkName: string;
  // Native coin of the network, shown beside its name.
  tokenSymbol?: string;
  tokenLocalIcon?: LocalTokenIcon;
  tokenImageUrl?: string;
  onCopy: () => void;
  onShowQr: () => void;
  onClose: () => void;
  onOpenNetworks?: () => void;
  onScan?: () => void;
}

// Presented as a native form sheet (see the Receive route). The sheet does not scroll, so short screens get a smaller code to keep every action visible.
const COMPACT_HEIGHT = 720;

type ViewProps = Omit<ReceivePageProps, 'view' | 'onClose'>;

const ReceiveOptions = ({ accountName, address, onCopy, onShowQr }: ViewProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();

  return (
    <View style={styles.body}>
      <View>
        <View style={styles.account} accessible accessibilityLabel={`${accountName}, ${formatAddress(address)}`} testID='receive-account'>
          <Icon name='wallet' size={22} color={colors.icon.primary} />
          <View style={styles.accountTexts}>
            <Text variant='row' numberOfLines={1}>{accountName}</Text>
            <Text variant='meta' color='secondary' tabular numberOfLines={1}>{formatAddress(address)}</Text>
          </View>
        </View>
        <Divider />
      </View>
      <View style={styles.actions}>
        <Button label='Copy address' tone='secondary' size='compact' fullWidth={false} style={styles.action} onPress={onCopy} testID='receive-copy' />
        <Button label='Show QR' tone='secondary' size='compact' fullWidth={false} style={styles.action} onPress={onShowQr} testID='receive-show-qr' />
      </View>
    </View>
  );
};

const ReceiveQr = ({ address, networkName, tokenSymbol, tokenLocalIcon, tokenImageUrl, onOpenNetworks, onScan }: ViewProps): ReactElement => {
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
    <View style={styles.body}>
      <View style={[styles.qr, compact && styles.qrCompact]} accessible accessibilityLabel={`QR code of ${address}`}>
        <QrCode value={address} size={compact ? 150 : 208} />
      </View>
      {onOpenNetworks
        ? <Pressable accessibilityRole='button' accessibilityLabel={networkName} onPress={onOpenNetworks} style={styleNetwork}>{network}</Pressable>
        : <View style={styles.network}>{network}</View>}
      {onScan && <Button label='Scan a QR code' tone='secondary' onPress={onScan} />}
    </View>
  );
};

export const ReceivePage = ({ view, onClose, ...props }: ReceivePageProps): ReactElement => (
  view === 'qr'
    ? (
        <SheetFrame title='Receive' description={`Only send ${props.networkName} assets to this address.`} hideClose onClose={onClose}>
          <ReceiveQr {...props} />
        </SheetFrame>
      )
    : (
        <SheetFrame title='Receive crypto' description='Fund your wallet by transferring crypto from another wallet or account.' hideClose onClose={onClose}>
          <ReceiveOptions {...props} />
        </SheetFrame>
      )
);
