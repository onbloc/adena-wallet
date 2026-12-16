import React, { ReactElement } from 'react';
import { Pressable, View } from 'react-native';

import { useThemeColors } from '../../../theme';
import { formatAddress } from '../../../utils/address';
import { Avatar, Button, Icon, Skeleton, Text } from '../../atoms';
import { ListSkeleton, PageHeading, Screen, TopBar } from '../../molecules';
import { useStyles } from './select-accounts.styles';

export interface SelectAccountOption {
  hdIndex: number;
  name: string;
  address: string;
  // Formatted native balance; undefined while loading, null when it could not be read.
  balance?: string | null;
  selected: boolean;
}

export interface SelectAccountsPageProps {
  accounts: SelectAccountOption[];
  // True while the first page of addresses is derived.
  loading: boolean;
  loadingMore: boolean;
  // Import stays off until every listed balance has loaded, since funded accounts get selected then.
  checkingBalances?: boolean;
  // Continue was pressed and is waiting for the cloud check before choosing the next step.
  submitting?: boolean;
  onToggle: (hdIndex: number) => void;
  onLoadMore: () => void;
  onSubmit: () => void;
  onBack: () => void;
}

const plural = (count: number): string => `${count} ${count === 1 ? 'account' : 'accounts'}`;

const AccountOptionRow = ({ option, onToggle }: { option: SelectAccountOption; onToggle: (hdIndex: number) => void }): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();

  return (
    <Pressable
      accessibilityRole='checkbox'
      accessibilityState={{ checked: option.selected }}
      accessibilityLabel={`${option.name}, ${option.address}`}
      onPress={() => onToggle(option.hdIndex)}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      testID={`select-account-${option.hdIndex}`}
    >
      <Avatar name={option.name} size={40} labelVariant='row' />
      <View style={styles.texts}>
        <Text variant='row' numberOfLines={1}>{option.name}</Text>
        <Text variant='meta' color='secondary' numberOfLines={1} style={styles.address}>{formatAddress(option.address)}</Text>
      </View>
      <View style={styles.trailing}>
        {option.balance === undefined
          ? <Skeleton width={64} height={16} />
          : <Text variant='meta' tabular numberOfLines={1}>{option.balance ?? '—'}</Text>}
        <View style={[styles.check, !option.selected && styles.checkOff]}>
          {option.selected && <Icon name='check' size={20} color={colors.icon.primary} />}
        </View>
      </View>
    </Pressable>
  );
};

export const SelectAccountsPage = ({ accounts, loading, loadingMore, checkingBalances = false, submitting = false, onToggle, onLoadMore, onSubmit, onBack }: SelectAccountsPageProps): ReactElement => {
  const styles = useStyles();
  const selectedCount = accounts.filter(account => account.selected).length;

  return (
    <Screen
      header={<TopBar onBack={onBack} />}
      footer={(
        <>
          {!loading && (
            <Text variant='meta' color='secondary' align='center' testID='select-accounts-count'>
              {`${plural(selectedCount)} selected. Accounts with a balance are selected for you.`}
            </Text>
          )}
          <Button
            label='Continue'
            disabled={selectedCount === 0 || checkingBalances}
            loading={(checkingBalances || submitting) && !loading}
            loadingLabel={submitting ? 'Continue' : 'Checking balances…'}
            onPress={onSubmit}
            testID='select-accounts-submit'
          />
        </>
      )}
    >
      {loading
        ? (
            <>
              <PageHeading title='Searching for wallets' description='Your wallets will appear below.' />
              <ListSkeleton testID='select-accounts-searching' />
            </>
          )
        : (
            <>
              <PageHeading title='Select wallets to import' icon='wallet' />
              <View style={styles.list}>
                {accounts.map(option => <AccountOptionRow key={option.hdIndex} option={option} onToggle={onToggle} />)}
              </View>
            </>
          )}
      {!loading && (
        <Button label='Load 5 more' tone='tertiary' leadingIcon='plus' loading={loadingMore} loadingLabel='Loading…' onPress={onLoadMore} testID='select-accounts-more' />
      )}
    </Screen>
  );
};
