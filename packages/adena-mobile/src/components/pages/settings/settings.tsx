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
  FACE_ID: 'faceId',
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

// Biometric settings; the row is hidden on devices without biometrics.
export interface SettingsBiometricsView {
  // "Face ID", "Touch ID", "Fingerprint"…
  label: string;
  appAccess: boolean;
  transactions: boolean;
  onChangeAppAccess: (value: boolean) => void;
  onChangeTransactions: (value: boolean) => void;
  // A change is being applied; the switches wait for it.
  busy?: boolean;
}

// Action rows render only when their handler is set.
export interface SettingsPageProps {
  account?: SettingsAccountView;
  onOpenAccount?: () => void;
  // Every account for the "Wallet settings" card; `account` is the fallback without it.
  wallets?: SettingsWalletView[];
  onOpenWallet?: (id: string) => void;
  biometrics?: SettingsBiometricsView;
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
  // Connected apps.
  onOpenPermissions?: () => void;
  onOpenRecoveryPhrase?: () => void;
  onOpenNotifications?: () => void;
  // Change password, lock, networks, address book and reset.
  onOpenAdvanced?: () => void;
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
  const biometrics = props.biometrics;
  const hasPrivacyRows = [biometrics, props.onOpenRecoveryPhrase, props.onOpenCloudBackup && props.cloudBackupLabel, props.onOpenPermissions].some(Boolean);
  const hasAboutRows = [props.onOpenPrivacyPolicy, props.onOpenTerms].some(Boolean);

  // Changes that ask for the password close the sheet first, so the password sheet never stacks on it;
  // turning Transactions on only shows the system prompt, so the sheet stays.
  const changeAppAccess = (value: boolean): void => {
    setSheet(null);
    biometrics?.onChangeAppAccess(value);
  };

  const changeTransactions = (value: boolean): void => {
    if (!value) {
      setSheet(null);
    }

    biometrics?.onChangeTransactions(value);
  };

  // The sheet closes first so the browser does not open over it.
  const openLink = (onOpen?: () => void) => (): void => {
    setSheet(null);
    onOpen?.();
  };

  return (
    <Screen header={<TopBar title='Settings' onBack={props.onBack} />}>
      <View style={styles.groups}>
        {walletRows.length > 0 && <SettingsGroup title='Wallet settings'>{walletRows}</SettingsGroup>}
        {hasPrivacyRows && (
          <SettingsGroup title='Privacy and security'>
            {biometrics && <SettingsRow icon='lock' label={biometrics.label} onPress={open(SettingsSheet.FACE_ID)} testID='settings-biometrics' />}
            {props.onOpenRecoveryPhrase && <SettingsRow icon='copy' label='Recovery phrase' onPress={props.onOpenRecoveryPhrase} />}
            {props.cloudBackupLabel && props.onOpenCloudBackup && (
              <SettingsRow icon='cloud' label={props.cloudBackupLabel} value={props.cloudBackupValue} valueColor='warning' onPress={props.onOpenCloudBackup} />
            )}
            {props.onOpenPermissions && <SettingsRow label='Permissions' onPress={props.onOpenPermissions} testID='settings-permissions' />}
          </SettingsGroup>
        )}
        <SettingsGroup title='General'>
          <SettingsRow label='Local currency' value={codeOf(props.currencyOptions, props.currency)} onPress={open(SettingsSheet.CURRENCY)} />
          <SettingsRow label='Language' value={titleOf(props.languageOptions, props.language)} onPress={open(SettingsSheet.LANGUAGE)} />
          <SettingsRow label='Theme' value={titleOf(props.themeOptions, props.theme)} onPress={open(SettingsSheet.THEME)} />
          {props.onOpenNotifications && <SettingsRow icon='bell' label='Notifications' onPress={props.onOpenNotifications} testID='settings-notifications' />}
          <SettingsRow label='Balances and activity' onPress={open(SettingsSheet.BALANCES)} />
          <SettingsSwitchRow label='Haptic touch' value={props.hapticsEnabled} onChange={props.onToggleHaptics} />
          {props.onOpenAdvanced && <SettingsRow label='Advanced' onPress={props.onOpenAdvanced} testID='settings-advanced' />}
        </SettingsGroup>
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
        variant='radio'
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
      {biometrics && (
        <ToggleSheet
          visible={sheet === SettingsSheet.FACE_ID}
          title={biometrics.label}
          leadingSwitch
          onClose={close}
          toggles={[
            {
              key: 'app-access',
              title: 'App access',
              description: `Require ${biometrics.label} to open app.`,
              value: biometrics.appAccess,
              onChange: changeAppAccess,
              disabled: biometrics.busy,
            },
            {
              key: 'transactions',
              title: 'Transactions',
              description: `Require ${biometrics.label} to transact.`,
              value: biometrics.transactions,
              onChange: changeTransactions,
              disabled: biometrics.busy,
            },
          ]}
        />
      )}
      <BottomSheet visible={sheet === SettingsSheet.ABOUT} title='About' onClose={close}>
        <View>
          {props.onOpenPrivacyPolicy && <SheetMenuRow icon='lock' label='Privacy Policy' onPress={openLink(props.onOpenPrivacyPolicy)} testID='settings-privacy-policy' />}
          {props.onOpenTerms && <SheetMenuRow icon='document' label='Terms of Service' onPress={openLink(props.onOpenTerms)} testID='settings-terms' />}
        </View>
      </BottomSheet>
    </Screen>
  );
};
