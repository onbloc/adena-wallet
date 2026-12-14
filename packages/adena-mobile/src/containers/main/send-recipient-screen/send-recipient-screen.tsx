import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useEffect, useState } from 'react';

import { RecipientItem, SendRecipientPage } from '../../../components/pages';
import { useContainer } from '../../../di/container-provider';
import { ActivityFilterKind } from '../../../domain/activity';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { recentRecipients } from '../../../presenters/activity.presenter';
import { useActivitiesQuery } from '../../../queries/activity.queries';
import { formatAddress } from '../../../utils/address';

const ALL_ACTIVITY = { kind: ActivityFilterKind.ALL } as const;
const RECENT_LIMIT = 3;

export const SendRecipientScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'SendRecipient'>): ReactElement => {
  const tokenId = route.params?.tokenId;
  const scannedAddress = route.params?.scannedAddress;
  const { accountService, chainRegistry, addressBookService } = useContainer();
  const { accounts, account: current, address: currentAddress, network } = useWalletSnapshot();
  const [query, setQuery] = useState('');
  // Recent recipients come from the account's on-chain send history (shared with Activity), so they follow
  // the account across devices and reinstalls; networks without a history API show none.
  const history = useActivitiesQuery(current, network, ALL_ACTIVITY);

  const [appliedScan, setAppliedScan] = useState<string>();

  // The scanner writes its result onto this route; apply it once, then clear it so a repeat scan applies again.
  if (scannedAddress !== appliedScan) {
    setAppliedScan(scannedAddress);

    if (scannedAddress) {
      setQuery(scannedAddress);
    }
  }

  useEffect(() => {
    if (!scannedAddress) {
      return;
    }

    navigation.setParams({ scannedAddress: undefined });
    // A valid scan goes straight to the amount step; otherwise it stays in the field to fix.
    const scanned = chainRegistry.forNetwork(network).normalizeAddress(scannedAddress.trim(), network);

    if (scanned) {
      navigation.navigate('SendAmount', { toAddress: scanned, tokenId });
    }
  }, [chainRegistry, navigation, network, scannedAddress, tokenId]);

  const trimmed = query.trim();
  // Canonical lowercase form, so `G1…` input matches own accounts and saved entries and is what gets signed.
  const address = trimmed.length > 0 ? chainRegistry.forNetwork(network).normalizeAddress(trimmed, network) : null;
  const valid = address !== null;
  const own = address ? accounts.find(item => accountService.getAddress(item, network) === address) : undefined;
  const saved = address ? addressBookService.findByAddress(address) : undefined;

  // Saved and own entries narrow by name or address as the user types.
  const needle = trimmed.toLowerCase();
  const matches = (item: RecipientItem): boolean => needle.length === 0 || item.label.toLowerCase().includes(needle) || item.address.includes(needle);
  // Own wallets are left to "Your wallets", so no recipient is listed twice.
  const ownAddresses = [currentAddress, ...accounts.map(item => accountService.getAddress(item, network))].filter(Boolean);
  const recent = recentRecipients(history.data?.pages, RECENT_LIMIT, ownAddresses)
    .map(item => ({ key: item, label: addressBookService.findByAddress(item)?.name ?? formatAddress(item), address: item }))
    .filter(matches);
  const addressBook = addressBookService.getEntriesFor(network)
    .map(entry => ({ key: entry.id, label: entry.name, address: entry.address }))
    .filter(matches);
  const myAccounts = accounts
    .filter(item => item.id !== current?.id)
    .map(item => ({ key: item.id, label: item.name, address: accountService.getAddress(item, network) }))
    .filter(matches);

  const handleSelectRecipient = (toAddress: string): void => navigation.navigate('SendAmount', { toAddress, tokenId });

  const handleScan = (): void => navigation.navigate('QrScanner', { returnKey: route.key });

  return (
    <SendRecipientPage
      query={query}
      onChangeQuery={setQuery}
      onScan={handleScan}
      result={address ? { key: address, label: saved?.name ?? own?.name ?? 'Address', address } : undefined}
      error={trimmed.length > 0 && !valid && recent.length === 0 && addressBook.length === 0 && myAccounts.length === 0 ? `Enter a valid ${network.chainName} address.` : undefined}
      recent={recent}
      addressBook={addressBook}
      myAccounts={myAccounts}
      onSelectRecipient={handleSelectRecipient}
      onClose={navigation.goBack}
    />
  );
};
