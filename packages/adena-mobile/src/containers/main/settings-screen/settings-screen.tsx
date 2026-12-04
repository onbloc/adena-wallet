import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';
import React, { ReactElement, useEffect, useReducer } from 'react';
import { Linking } from 'react-native';

import packageJson from '../../../../package.json';
import { SettingsOptionView, SettingsPage } from '../../../components/pages';
import { ADENA_LINKS } from '../../../config/endpoints';
import { FEATURES } from '../../../config/features';
import { KeyringType } from '../../../crypto/keyring';
import { useContainer } from '../../../di/container-provider';
import { isKeyAccount } from '../../../domain/account';
import {
  isCurrencyCode,
  isLanguageCode,
  isThemePreference,
  SUPPORTED_CURRENCIES,
  SUPPORTED_LANGUAGES,
  THEME_OPTIONS,
} from '../../../domain/preferences';
import { usePreference } from '../../../hooks/use-preference';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { toAvatarColor } from '../../../presenters/account.presenter';
import { cloudProviderName } from '../../../presenters/cloud-backup.presenter';
import { useCloudBackupAvailableQuery } from '../../../queries/cloud-backup.queries';
import { SessionStatus, useSessionStore } from '../../../stores/session.store';
import { useToastStore } from '../../../stores/toast.store';

const THEME_VIEWS: SettingsOptionView[] = THEME_OPTIONS.map(option => ({
  value: option.value,
  title: option.name,
  description: option.description,
}));

const CURRENCY_VIEWS: SettingsOptionView[] = SUPPORTED_CURRENCIES.map(option => ({ value: option.code, title: option.name, code: option.code }));

const LANGUAGE_VIEWS: SettingsOptionView[] = SUPPORTED_LANGUAGES.map(option => ({ value: option.code, title: option.name }));

export const SettingsScreen = ({ navigation }: NativeStackScreenProps<MainStackParamList, 'Settings'>): ReactElement => {
  const { walletService, accountService, preferenceService, connectedAppService, accountPhotoService, cloudBackupService } = useContainer();
  const { data: cloudBackupAvailable } = useCloudBackupAvailableQuery();
  // Re-render on focus so returning from account changes shows an outdated backup.
  const [, refreshOnFocus] = useReducer((count: number) => count + 1, 0);

  useEffect(() => navigation.addListener('focus', refreshOnFocus), [navigation]);
  const backupStatus = cloudBackupService.getLocalStatus();
  const { network, accounts, account, address } = useWalletSnapshot();
  const { setStatus } = useSessionStore();
  const queryClient = useQueryClient();
  const showToast = useToastStore(state => state.show);

  const theme = usePreference('theme');
  const currency = usePreference('currency');
  const language = usePreference('language');
  const hideSmallBalances = usePreference('hideSmallBalances');
  const hideUnknownTokens = usePreference('hideUnknownTokens');
  const hapticsEnabled = usePreference('hapticsEnabled');

  const recoveryKeyringId = isKeyAccount(account) && account.keyringType === KeyringType.HD_WALLET
    ? account.keyringId
    : accounts.filter(isKeyAccount).find(item => item.keyringType === KeyringType.HD_WALLET)?.keyringId;

  // Counted per origin, matching the Connected apps list.
  const connectedAppCount = new Set(connectedAppService.getConnectedApps().map(app => app.origin)).size;

  const handleSelectTheme = (value: string): void => {
    if (isThemePreference(value)) {
      preferenceService.update({ theme: value });
    }
  };

  const handleSelectCurrency = (value: string): void => {
    if (isCurrencyCode(value)) {
      preferenceService.update({ currency: value });
    }
  };

  const handleSelectLanguage = (value: string): void => {
    if (isLanguageCode(value)) {
      preferenceService.update({ language: value });
    }
  };

  const handleToggleHideSmallBalances = (value: boolean): void => void preferenceService.update({ hideSmallBalances: value });

  const handleToggleHideUnknownTokens = (value: boolean): void => void preferenceService.update({ hideUnknownTokens: value });

  const handleToggleHaptics = (value: boolean): void => void preferenceService.update({ hapticsEnabled: value });

  const handleOpenAccount = (): void => {
    if (account) {
      navigation.navigate('AccountSettings', { accountId: account.id });
    }
  };

  const handleOpenWallet = (accountId: string): void => navigation.navigate('AccountSettings', { accountId });

  const handleOpenNetworks = (): void => navigation.navigate('Networks');

  const handleOpenNotifications = (): void => navigation.navigate('NotificationSettings');

  // Same destination as Account settings > Manage connections.
  const handleOpenConnectedApps = (): void => navigation.navigate('ConnectedApps');

  const handleOpenRecoveryPhrase = recoveryKeyringId ? (): void => navigation.navigate('RecoveryPhrase', { keyringId: recoveryKeyringId }) : undefined;

  const handleOpenChangePassword = (): void => navigation.navigate('ChangePassword');

  const handleLock = (): void => {
    walletService.lock();
    queryClient.clear();
    setStatus(SessionStatus.LOCKED);
  };

  const handleOpenAddressBook = (): void => navigation.navigate('AddressBook');

  const handleOpenReset = (): void => navigation.navigate('ResetWallet');

  const handleOpenCloudBackup = (): void => navigation.navigate('CloudBackup');

  const openLink = (url: string) => (): void => {
    Linking.openURL(url).catch(() => showToast('Couldn’t open the link', 'error'));
  };

  return (
    <SettingsPage
      account={account
        ? { name: account.name, address, avatarColor: toAvatarColor(account), avatarPhoto: accountPhotoService.get(account.id) }
        : undefined}
      onOpenAccount={handleOpenAccount}
      wallets={accounts.map(item => ({ id: item.id, name: item.name, address: accountService.getAddress(item, network) }))}
      onOpenWallet={handleOpenWallet}
      networkName={network.networkName}
      connectedAppCount={connectedAppCount}
      themeOptions={THEME_VIEWS}
      theme={theme}
      onSelectTheme={handleSelectTheme}
      currencyOptions={CURRENCY_VIEWS}
      currency={currency}
      onSelectCurrency={handleSelectCurrency}
      languageOptions={LANGUAGE_VIEWS}
      language={language}
      onSelectLanguage={handleSelectLanguage}
      hideSmallBalances={hideSmallBalances}
      onToggleHideSmallBalances={handleToggleHideSmallBalances}
      hideUnknownTokens={hideUnknownTokens}
      onToggleHideUnknownTokens={handleToggleHideUnknownTokens}
      hapticsEnabled={hapticsEnabled}
      onToggleHaptics={handleToggleHaptics}
      appVersion={packageJson.version}
      onOpenNetworks={handleOpenNetworks}
      onOpenNotifications={FEATURES.pushNotifications ? handleOpenNotifications : undefined}
      onOpenConnectedApps={handleOpenConnectedApps}
      onOpenRecoveryPhrase={handleOpenRecoveryPhrase}
      onOpenChangePassword={handleOpenChangePassword}
      onLock={handleLock}
      onOpenAddressBook={handleOpenAddressBook}
      onOpenReset={handleOpenReset}
      cloudBackupLabel={cloudBackupAvailable ? `${cloudProviderName(cloudBackupService.provider)} backup` : undefined}
      cloudBackupValue={backupStatus?.kind === 'backedUp' ? (backupStatus.uploading ? 'Uploading' : backupStatus.outdated ? 'Out of date' : undefined) : undefined}
      onOpenCloudBackup={handleOpenCloudBackup}
      onOpenHelp={openLink(ADENA_LINKS.help)}
      onOpenPrivacyPolicy={openLink(ADENA_LINKS.privacyPolicy)}
      onOpenTerms={openLink(ADENA_LINKS.termsOfService)}
      onBack={navigation.goBack}
    />
  );
};
