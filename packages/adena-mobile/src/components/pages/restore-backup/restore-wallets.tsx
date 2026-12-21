import React, { ReactElement } from 'react';
import { Pressable, View } from 'react-native';

import { useThemeColors } from '../../../theme';
import { formatAddress } from '../../../utils/address';
import { Button, Icon, Skeleton, Text } from '../../atoms';
import { ListSkeleton, Screen, TopBar } from '../../molecules';
import { useStyles } from './restore-backup.styles';

export interface RestoreWalletOption {
  id: string;
  name: string;
  address: string;
  // Formatted native balance; undefined while loading, null when it could not be read.
  balance?: string | null;
  selected: boolean;
}

export interface RestoreWalletsPageProps {
  // Undefined while the wallets of the backup are derived.
  wallets?: RestoreWalletOption[];
  onToggle: (id: string) => void;
  onSubmit: () => void;
  onBack: () => void;
}

const WalletRow = ({ wallet, onToggle }: { wallet: RestoreWalletOption; onToggle: (id: string) => void }): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();

  return (
    <Pressable
      accessibilityRole='checkbox'
      accessibilityState={{ checked: wallet.selected }}
      accessibilityLabel={`${wallet.name}, ${wallet.address}`}
      onPress={() => onToggle(wallet.id)}
      style={({ pressed }) => [styles.walletRow, pressed && styles.rowPressed]}
      testID={`restore-wallet-${wallet.id}`}
    >
      <View style={styles.walletTexts}>
        <Text variant='row' numberOfLines={1}>{wallet.name}</Text>
        <Text variant='meta' color='secondary' numberOfLines={1}>{formatAddress(wallet.address)}</Text>
      </View>
      <View style={styles.walletTrailing}>
        {wallet.balance === undefined
          ? <Skeleton width={56} height={14} />
          : <Text variant='meta' color='secondary' tabular numberOfLines={1}>{wallet.balance ?? '—'}</Text>}
        <View style={[styles.check, !wallet.selected && styles.checkOff]}>
          {wallet.selected && <Icon name='check' size={20} color={colors.icon.primary} />}
        </View>
      </View>
    </Pressable>
  );
};

const Heading = ({ title, description }: { title: string; description: string }): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.heading}>
      <Text variant='title' accessibilityRole='header'>{title}</Text>
      <Text variant='body' color='secondary'>{description}</Text>
    </View>
  );
};

// The wallets in a decrypted backup: a picker for several, a confirmation for one.
export const RestoreWalletsPage = ({ wallets, onToggle, onSubmit, onBack }: RestoreWalletsPageProps): ReactElement => {
  const styles = useStyles();
  const single = wallets?.length === 1;
  const selectedCount = wallets?.filter(wallet => wallet.selected).length ?? 0;

  return (
    <Screen
      header={<TopBar onBack={onBack} />}
      footer={<Button label='Continue' disabled={!wallets || selectedCount === 0} onPress={onSubmit} testID='restore-wallets-submit' />}
    >
      {!wallets && (
        <>
          <Heading title='Select wallets to import' description='Select the wallets you would like to import.' />
          <ListSkeleton rows={3} testID='restore-wallets-loading' />
        </>
      )}
      {wallets && single && (
        <>
          <Heading title='One wallet found' description='Please confirm that the wallet below is the one you’d like to import.' />
          <View style={[styles.walletRow, styles.singleWalletRow, styles.walletList]} accessible accessibilityLabel={wallets[0].address} testID={`restore-wallet-${wallets[0].id}`}>
            <Text variant='row' numberOfLines={1}>{formatAddress(wallets[0].address)}</Text>
          </View>
        </>
      )}
      {wallets && !single && (
        <>
          <Heading title='Select wallets to import' description='Select the wallets you would like to import.' />
          <View style={styles.walletList}>
            {wallets.map(wallet => <WalletRow key={wallet.id} wallet={wallet} onToggle={onToggle} />)}
          </View>
        </>
      )}
    </Screen>
  );
};
