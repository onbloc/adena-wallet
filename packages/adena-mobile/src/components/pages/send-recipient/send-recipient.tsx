import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { formatAddress } from '../../../utils/address';
import { InlineAlert, RecipientField, RecipientRow, Screen, SectionLabel, TopBar } from '../../molecules';
import { styles } from './send-recipient.styles';

export interface RecipientItem {
  key: string;
  label: string;
  address: string;
}

export interface SendRecipientPageProps {
  query: string;
  onChangeQuery: (value: string) => void;
  onScan: () => void;
  result?: RecipientItem;
  error?: string;
  // Latest recipients of this account's sends, newest first.
  recent: RecipientItem[];
  addressBook: RecipientItem[];
  myAccounts: RecipientItem[];
  onSelectRecipient: (address: string) => void;
  onClose: () => void;
}

interface RecipientSectionProps {
  label: string;
  items: RecipientItem[];
  icon: 'wallet' | 'user';
  onSelect: (address: string) => void;
}

const RecipientSection = ({ label, items, icon, onSelect }: RecipientSectionProps): ReactElement | null => {
  if (items.length === 0) {
    return null;
  }

  return (
    <View style={styles.section}>
      <SectionLabel label={label} />
      {items.map((item) => {
        const handlePress = (): void => onSelect(item.address);
        const shortAddress = formatAddress(item.address);

        // An unnamed recipient is titled by its short address alone.
        return <RecipientRow key={item.key} icon={icon} label={item.label} description={item.label === shortAddress ? undefined : shortAddress} onPress={handlePress} />;
      })}
    </View>
  );
};

export const SendRecipientPage = ({ query, onChangeQuery, onScan, result, error, recent, addressBook, myAccounts, onSelectRecipient, onClose }: SendRecipientPageProps): ReactElement => {
  const handleSelectResult = (): void => {
    if (result) {
      onSelectRecipient(result.address);
    }
  };

  return (
    <Screen header={<TopBar title='Select recipient' onBack={onClose} />}>
      <RecipientField
        value={query}
        onChangeText={onChangeQuery}
        onScan={onScan}
        placeholder='Search name or address'
        returnKeyType={result ? 'next' : 'done'}
        onSubmitEditing={result ? handleSelectResult : undefined}
        autoFocus
        testID='recipient-search'
      />
      {error && <InlineAlert tone='error' title={error} />}
      {result && (
        <RecipientRow
          testID='recipient-result'
          label={result.label}
          description={formatAddress(result.address)}
          onPress={handleSelectResult}
        />
      )}
      <RecipientSection label='Recent' items={recent} icon='wallet' onSelect={onSelectRecipient} />
      <RecipientSection label='Your wallets' items={myAccounts} icon='wallet' onSelect={onSelectRecipient} />
      <RecipientSection label='Address book' items={addressBook} icon='user' onSelect={onSelectRecipient} />
    </Screen>
  );
};
