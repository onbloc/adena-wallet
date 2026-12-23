import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQueries } from '@tanstack/react-query';
import React, { ReactElement } from 'react';

import { JS_SHEET, SheetPresentation } from '../../../components/molecules';
import { AccountListItem, AccountsPage } from '../../../components/pages';
import { useContainer } from '../../../di/container-provider';
import { Account, isWatchAccount, TokenBalance } from '../../../domain/account';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { toAvatarColor } from '../../../presenters/account.presenter';
import { queryKeys } from '../../../queries/query-keys';
import { useSessionStore } from '../../../stores/session.store';
import { formatTokenAmount } from '../../../utils/amount';

// "Switch wallet" sheet over Home.
export const AccountsScreen = ({ navigation }: NativeStackScreenProps<MainStackParamList, 'Accounts'>): ReactElement => {
  const { accountService, accountPhotoService, balanceService } = useContainer();
  const { accounts, account: current, network } = useWalletSnapshot();
  const bumpRevision = useSessionStore(state => state.bumpRevision);
  const others = accounts.filter(item => item.id !== current?.id);
  const balances = useQueries({
    queries: others.map(item => ({
      queryKey: queryKeys.nativeBalance(network.id, item.id),
      queryFn: (): Promise<TokenBalance> => balanceService.getNativeBalance(item, network),
      staleTime: 30_000,
    })),
  });

  const toItem = (item: Account, balance?: string): AccountListItem => ({
    id: item.id,
    name: item.name,
    address: accountService.getAddress(item, network),
    viewOnly: isWatchAccount(item),
    balance,
    avatarColor: toAvatarColor(item),
    avatarPhoto: accountPhotoService.get(item.id),
  });

  const handleSelect = (accountId: string): void => {
    accountService.selectAccount(accountId);
    bumpRevision();
    navigation.goBack();
  };

  // The sheet is replaced rather than stacked under the next one.
  const handleAddWallet = (): void => navigation.replace('AddWallet');

  const handleOpenWalletSettings = (): void => {
    if (current) {
      navigation.replace('AccountSettings', { accountId: current.id });
    }
  };

  const page = (
    <AccountsPage
      current={current ? toItem(current) : null}
      accounts={others.map((item, index) => {
        const balance = balances[index]?.data;

        return toItem(item, balance ? `${formatTokenAmount(balance.amount, balance.decimals, 4)} ${balance.symbol}` : undefined);
      })}
      onSelect={handleSelect}
      onAddWallet={handleAddWallet}
      onOpenWalletSettings={handleOpenWalletSettings}
    />
  );

  return JS_SHEET ? <SheetPresentation dismissible onDismiss={navigation.goBack}>{page}</SheetPresentation> : page;
};
