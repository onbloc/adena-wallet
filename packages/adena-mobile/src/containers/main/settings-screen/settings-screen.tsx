import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';
import React, { ReactElement, useEffect, useReducer, useRef, useState } from 'react';
import { Linking } from 'react-native';

import packageJson from '../../../../package.json';
import { PasswordSheet } from '../../../components/molecules';
import { SettingsBiometricsView, SettingsOptionView, SettingsPage } from '../../../components/pages';
import { ADENA_LINKS } from '../../../config/endpoints';
import { FEATURES } from '../../../config/features';
import { toErrorMessage } from '../../../core/error-message';
import { AppErrorCode, isAppError } from '../../../core/errors';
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
import { usePasswordGate } from '../../../hooks/use-password-gate';
import { usePreference } from '../../../hooks/use-preference';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { toAvatarColor } from '../../../presenters/account.presenter';
import { cloudProviderName } from '../../../presenters/cloud-backup.presenter';
import { useCloudBackupAvailableQuery } from '../../../queries/cloud-backup.queries';
import { queryKeys } from '../../../queries/query-keys';
import { useBiometricStatusQuery } from '../../../queries/wallet.queries';
import { useToastStore } from '../../../stores/toast.store';
import { getBiometryLabel } from '../../../utils/biometry';

const THEME_VIEWS: SettingsOptionView[] = THEME_OPTIONS.map(option => ({
  value: option.value,
  title: option.name,
  description: option.description,
}));

const CURRENCY_VIEWS: SettingsOptionView[] = SUPPORTED_CURRENCIES.map(option => ({ value: option.code, title: option.name, code: option.code }));

const LANGUAGE_VIEWS: SettingsOptionView[] = SUPPORTED_LANGUAGES.map(option => ({ value: option.code, title: option.name }));

type BiometricSetting = 'appAccess' | 'transactions';

export const SettingsScreen = ({ navigation }: NativeStackScreenProps<MainStackParamList, 'Settings'>): ReactElement => {
  const { walletService, accountService, preferenceService, accountPhotoService, cloudBackupService } = useContainer();
  const { data: cloudBackupAvailable } = useCloudBackupAvailableQuery();
  // Re-render on focus so returning from account changes shows an outdated backup.
  const [, refreshOnFocus] = useReducer((count: number) => count + 1, 0);

  useEffect(() => navigation.addListener('focus', refreshOnFocus), [navigation]);
  const backupStatus = cloudBackupService.getLocalStatus();
  const { network, accounts, account, address } = useWalletSnapshot();
  const queryClient = useQueryClient();
  const showToast = useToastStore(state => state.show);
  const biometricStatus = useBiometricStatusQuery().data;
  const biometryLabel = getBiometryLabel(biometricStatus?.kind ?? null);
  const appAccess = Boolean(biometricStatus?.enabled);
  const [transactions, setTransactions] = useState(() => walletService.isTransactionBiometricsEnabled());
  const [enablingTransactions, setEnablingTransactions] = useState(false);
  const enablingRef = useRef(false);
  // Which setting the password sheet turns off.
  const [turningOff, setTurningOff] = useState<BiometricSetting | null>(null);
  const label = biometryLabel ?? 'Biometrics';

  const done = (message: string): void => showToast(message, 'success', { placement: 'top' });

  // App access escrows the wallet password, so turning it on asks for it, then for biometrics.
  const enableAppAccessGate = usePasswordGate(async (password) => {
    await walletService.enableBiometricUnlock(password, { title: `Turn on ${label}`, cancel: 'Cancel' }, { verify: true });
    await queryClient.invalidateQueries({ queryKey: queryKeys.biometric() });
    done(`${label} turned on for app access`);
  }, { biometrics: false });

  // Turning either setting off is confirmed like other sensitive actions; it works even after a biometric change.
  // Transactions take the typed password: the escrowed one behind App access must not stand in for it.
  const disableGate = usePasswordGate(async (password) => {
    await walletService.verifyPassword(password);

    if (turningOff === 'appAccess') {
      await walletService.disableBiometricUnlock();
      await queryClient.invalidateQueries({ queryKey: queryKeys.biometric() });
    }
    else {
      await walletService.disableTransactionBiometrics();
      setTransactions(false);
    }

    done(`${label} turned off for ${turningOff === 'appAccess' ? 'app access' : 'transactions'}`);
  }, { prompt: { title: `Turn off ${label}`, cancel: 'Use password' }, biometrics: turningOff !== 'transactions' });

  const enableTransactions = async (): Promise<void> => {
    if (enablingRef.current) {
      return;
    }

    enablingRef.current = true;
    setEnablingTransactions(true);

    try {
      await walletService.enableTransactionBiometrics({ title: `Turn on ${label} for transactions`, cancel: 'Cancel' });
      setTransactions(true);
      done(`${label} turned on for transactions`);
    }
    catch (error) {
      if (!isAppError(error, AppErrorCode.BIOMETRICS_CANCELED)) {
        showToast(toErrorMessage(error), 'error', { placement: 'top' });
      }
    }
    finally {
      enablingRef.current = false;
      setEnablingTransactions(false);
    }
  };

  const turnOff = (setting: BiometricSetting): void => {
    setTurningOff(setting);
    disableGate.open();
  };

  // Shown without biometrics too while either is on, so a setting left on can still be turned off.
  const biometrics: SettingsBiometricsView | undefined = biometryLabel || appAccess || transactions
    ? {
        label,
        appAccess,
        transactions,
        busy: enablingTransactions,
        onChangeAppAccess: value => (value ? enableAppAccessGate.open() : turnOff('appAccess')),
        onChangeTransactions: value => (value ? void enableTransactions() : turnOff('transactions')),
      }
    : undefined;

  const theme = usePreference('theme');
  const currency = usePreference('currency');
  const language = usePreference('language');
  const hideSmallBalances = usePreference('hideSmallBalances');
  const hideUnknownTokens = usePreference('hideUnknownTokens');
  const hapticsEnabled = usePreference('hapticsEnabled');

  const recoveryKeyringId = isKeyAccount(account) && account.keyringType === KeyringType.HD_WALLET
    ? account.keyringId
    : accounts.filter(isKeyAccount).find(item => item.keyringType === KeyringType.HD_WALLET)?.keyringId;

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

  const handleOpenNotifications = (): void => navigation.navigate('NotificationSettings');

  // Same destination as Account settings > Connections, across every account.
  const handleOpenPermissions = (): void => navigation.navigate('ConnectedApps');

  const handleOpenRecoveryPhrase = recoveryKeyringId ? (): void => navigation.navigate('RecoveryPhrase', { keyringId: recoveryKeyringId }) : undefined;

  const handleOpenAdvanced = (): void => navigation.navigate('AdvancedSettings');

  const handleOpenCloudBackup = (): void => navigation.navigate('CloudBackup');

  const openLink = (url: string) => (): void => {
    Linking.openURL(url).catch(() => showToast('Couldn’t open the link', 'error'));
  };

  return (
    <>
      <SettingsPage
        account={account
          ? { name: account.name, address, avatarColor: toAvatarColor(account), avatarPhoto: accountPhotoService.get(account.id) }
          : undefined}
        onOpenAccount={handleOpenAccount}
        wallets={accounts.map(item => ({ id: item.id, name: item.name, address: accountService.getAddress(item, network) }))}
        onOpenWallet={handleOpenWallet}
        biometrics={biometrics}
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
        onOpenNotifications={FEATURES.pushNotifications ? handleOpenNotifications : undefined}
        onOpenPermissions={handleOpenPermissions}
        onOpenRecoveryPhrase={handleOpenRecoveryPhrase}
        onOpenAdvanced={handleOpenAdvanced}
        cloudBackupLabel={cloudBackupAvailable ? `${cloudProviderName(cloudBackupService.provider)} backup` : undefined}
        cloudBackupValue={backupStatus?.kind === 'backedUp' ? (backupStatus.uploading ? 'Uploading' : backupStatus.outdated ? 'Out of date' : undefined) : undefined}
        onOpenCloudBackup={handleOpenCloudBackup}
        onOpenHelp={openLink(ADENA_LINKS.help)}
        onOpenPrivacyPolicy={openLink(ADENA_LINKS.privacyPolicy)}
        onOpenTerms={openLink(ADENA_LINKS.termsOfService)}
        onBack={navigation.goBack}
      />
      <PasswordSheet
        {...enableAppAccessGate.sheetProps}
        title={`Turn on ${label}`}
        description={`Enter your password to open Adena with ${label}.`}
        confirmLabel='Continue'
      />
      <PasswordSheet
        {...disableGate.sheetProps}
        title={`Turn off ${label}`}
        description={turningOff === 'appAccess' ? `Adena will ask for your password instead of ${label} to open.` : `Transactions will no longer ask for ${label}.`}
        confirmLabel='Turn off'
      />
    </>
  );
};
