import React, { ReactElement, useState } from 'react';
import { View } from 'react-native';

import { AvatarColor } from '../../../domain/account';
import { formatAddress } from '../../../utils/address';
import { Text } from '../../atoms';
import { BottomSheet, Screen, SheetMenuRow, TopBar } from '../../molecules';
import { styles } from './settings.styles';
import { SettingsGroup, SettingsRow, SettingsSwitchRow } from './settings-group';
import { OptionSheet, SettingsOptionView, ToggleSheet } from './settings-sheets';

export type { SettingsOptionView };

export const SettingsSheet = {
  THEME: 'theme',
  CURRENCY: 'currency',
  LANGUAGE: 'language',
  BALANCES: 'balances',
  ABOUT: 'about',
} as const;

export type SettingsSheet = (typeof SettingsSheet)[keyof typeof SettingsSheet];

export interface SettingsAccountView {
  name: string;
  address: string;
  avatarColor?: AvatarColor;
  avatarPhoto?: string;
}

export interface SettingsWalletView extends SettingsAccountView {
  id: string;
}

// Action rows render only when their handler is set.
export interface SettingsPageProps {
  account?: SettingsAccountView;
  onOpenAccount?: () => void;
  // Every account for the "Wallet settings" card; `account` is the fallback without it.
  wallets?: SettingsWalletView[];
  onOpenWallet?: (id: string) => void;
  networkName: string;
  connectedAppCount: number;
  themeOptions: SettingsOptionView[];
  theme: string;
  onSelectTheme: (value: string) => void;
  currencyOptions: SettingsOptionView[];
  currency: string;
  onSelectCurrency: (value: string) => void;
  languageOptions: SettingsOptionView[];
  language: string;
  onSelectLanguage: (value: string) => void;
  hideSmallBalances: boolean;
  onToggleHideSmallBalances: (value: boolean) => void;
  hideUnknownTokens: boolean;
  onToggleHideUnknownTokens: (value: boolean) => void;
  hapticsEnabled: boolean;
  onToggleHaptics: (value: boolean) => void;
  appVersion: string;
  onOpenNetworks?: () => void;
  onOpenConnectedApps?: () => void;
  onOpenAddressBook?: () => void;
  onOpenRecoveryPhrase?: () => void;
  onOpenChangePassword?: () => void;
  onOpenNotifications?: () => void;
  onLock?: () => void;
  onOpenReset?: () => void;
  // "iCloud backup" / "Google Drive backup"; the row is hidden without it.
  cloudBackupLabel?: string;
  cloudBackupValue?: string;
  onOpenCloudBackup?: () => void;
  onOpenHelp?: () => void;
  // About sheet rows.
  onOpenPrivacyPolicy?: () => void;
  onOpenTerms?: () => void;
  onBack: () => void;
}

const titleOf = (options: SettingsOptionView[], value: string): string => options.find(option => option.value === value)?.title ?? value;

const codeOf = (options: SettingsOptionView[], value: string): string => options.find(option => option.value === value)?.code ?? value;

export const SettingsPage = (props: SettingsPageProps): ReactElement => {
  const [sheet, setSheet] = useState<SettingsSheet | null>(null);

  const open = (next: SettingsSheet) => (): void => setSheet(next);

  const close = (): void => setSheet(null);

  // Single-choice sheets close once a value is picked.
  const pick = (onSelect: (value: string) => void) => (value: string): void => {
    onSelect(value);
    setSheet(null);
  };

  const wallets: SettingsWalletView[] = props.wallets ?? [];
  const walletRows: ReactElement[] = props.onOpenWallet && wallets.length > 0
    ? wallets.map((wallet) => {
        const handlePress = (): void => props.onOpenWallet?.(wallet.id);

        return <SettingsRow key={wallet.id} icon='wallet' label={wallet.name} description={formatAddress(wallet.address)} onPress={handlePress} />;
      })
    : props.account && props.onOpenAccount
      ? [<SettingsRow key='account' icon='wallet' label={props.account.name} description={formatAddress(props.account.address)} onPress={props.onOpenAccount} />]
      : [];
  const hasPrivacyRows = [props.onOpenChangePassword, props.onOpenRecoveryPhrase, props.onOpenCloudBackup && props.cloudBackupLabel, props.onOpenConnectedApps, props.onLock].some(Boolean);
  const hasGeneralRows = [props.onOpenNetworks, props.onOpenAddressBook, props.onOpenReset].some(Boolean);
  const hasAboutRows = [props.onOpenPrivacyPolicy, props.onOpenTerms].some(Boolean);

  // The sheet closes first so the browser does not open over it.
  const openLink = (onOpen?: () => void) => (): void => {
    setSheet(null);
    onOpen?.();
  };

  return (
    <Screen header={<TopBar title='Settings' onBack={props.onBack} />}>
      <View style={styles.groups}>
        {walletRows.length > 0 && <SettingsGroup title='Wallet settings'>{walletRows}</SettingsGroup>}
        <SettingsGroup title='Preferences'>
          <SettingsRow label='Theme' value={titleOf(props.themeOptions, props.theme)} onPress={open(SettingsSheet.THEME)} />
          <SettingsRow label='Local currency' value={codeOf(props.currencyOptions, props.currency)} onPress={open(SettingsSheet.CURRENCY)} />
          <SettingsRow label='Language' value={titleOf(props.languageOptions, props.language)} onPress={open(SettingsSheet.LANGUAGE)} />
          {props.onOpenNotifications && <SettingsRow icon='bell' label='Notifications' onPress={props.onOpenNotifications} testID='settings-notifications' />}
          <SettingsRow label='Balances and activity' onPress={open(SettingsSheet.BALANCES)} />
          <SettingsSwitchRow label='Haptic touch' value={props.hapticsEnabled} onChange={props.onToggleHaptics} />
        </SettingsGroup>
        {hasPrivacyRows && (
          <SettingsGroup title='Privacy and security'>
            {props.onOpenChangePassword && <SettingsRow icon='lock' label='Change password' onPress={props.onOpenChangePassword} />}
            {props.onOpenRecoveryPhrase && <SettingsRow icon='key' label='Recovery phrase' onPress={props.onOpenRecoveryPhrase} />}
            {props.cloudBackupLabel && props.onOpenCloudBackup && (
              <SettingsRow icon='cloud' label={props.cloudBackupLabel} value={props.cloudBackupValue} valueColor='warning' onPress={props.onOpenCloudBackup} />
            )}
            {props.onOpenConnectedApps && <SettingsRow icon='globe' label='Connected apps' value={String(props.connectedAppCount)} onPress={props.onOpenConnectedApps} />}
            {props.onLock && <SettingsRow icon='lock' label='Lock wallet' onPress={props.onLock} />}
          </SettingsGroup>
        )}
        {hasGeneralRows && (
          <SettingsGroup title='General'>
            {props.onOpenNetworks && <SettingsRow label='Networks' value={props.networkName} onPress={props.onOpenNetworks} />}
            {props.onOpenAddressBook && <SettingsRow label='Address book' onPress={props.onOpenAddressBook} />}
            {props.onOpenReset && <SettingsRow label='Reset wallet' destructive onPress={props.onOpenReset} />}
          </SettingsGroup>
        )}
        {(props.onOpenHelp || hasAboutRows) && (
          <SettingsGroup title='Support'>
            {props.onOpenHelp && <SettingsRow icon='help' label='Get help' onPress={props.onOpenHelp} testID='settings-help' />}
            {hasAboutRows && <SettingsRow icon='info' label='About' onPress={open(SettingsSheet.ABOUT)} testID='settings-about' />}
          </SettingsGroup>
        )}
      </View>
      <Text variant='meta' color='secondary' align='center'>{`Version ${props.appVersion}`}</Text>
      <OptionSheet
        visible={sheet === SettingsSheet.THEME}
        title='Theme'
        options={props.themeOptions}
        selected={props.theme}
        onSelect={pick(props.onSelectTheme)}
        onClose={close}
      />
      <OptionSheet
        visible={sheet === SettingsSheet.CURRENCY}
        title='Local currency'
        options={props.currencyOptions}
        selected={props.currency}
        onSelect={pick(props.onSelectCurrency)}
        onClose={close}
      />
      <OptionSheet
        visible={sheet === SettingsSheet.LANGUAGE}
        title='Language'
        options={props.languageOptions}
        selected={props.language}
        onSelect={pick(props.onSelectLanguage)}
        onClose={close}
      />
      <ToggleSheet
        visible={sheet === SettingsSheet.BALANCES}
        title='Balances and activity'
        onClose={close}
        toggles={[
          {
            key: 'hide-small',
            title: 'Hide small balances',
            description: 'Balances under 1 USD will be hidden from your portfolio.',
            value: props.hideSmallBalances,
            onChange: props.onToggleHideSmallBalances,
          },
          {
            key: 'hide-unknown',
            title: 'Hide unknown tokens',
            description: 'Potential scam tokens will be hidden from your portfolio.',
            value: props.hideUnknownTokens,
            onChange: props.onToggleHideUnknownTokens,
          },
        ]}
      />
      <BottomSheet visible={sheet === SettingsSheet.ABOUT} title='About' onClose={close}>
        <View>
          {props.onOpenPrivacyPolicy && <SheetMenuRow icon='lock' label='Privacy Policy' onPress={openLink(props.onOpenPrivacyPolicy)} testID='settings-privacy-policy' />}
          {props.onOpenTerms && <SheetMenuRow icon='document' label='Terms of Service' onPress={openLink(props.onOpenTerms)} testID='settings-terms' />}
        </View>
      </BottomSheet>
    </Screen>
  );
};
