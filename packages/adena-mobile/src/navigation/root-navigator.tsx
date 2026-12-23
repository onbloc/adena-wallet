import { createNativeStackNavigator, NativeStackNavigationOptions } from '@react-navigation/native-stack';
import React, { ReactElement, useMemo } from 'react';

import { SHEET_ROUTE, SheetScreen, useSheetScreenOptions } from '../components/molecules';
import { SplashPage } from '../components/pages';
import { FEATURES } from '../config/features';
import { AccountProfileScreen } from '../containers/main/account-profile-screen';
import { AccountSettingsScreen } from '../containers/main/account-settings-screen';
import { AccountsScreen } from '../containers/main/accounts-screen';
import { ActivityDetailScreen } from '../containers/main/activity-detail-screen';
import { AddNetworkScreen } from '../containers/main/add-network-screen';
import { AddTokenScreen } from '../containers/main/add-token-screen';
import { AddWalletScreen } from '../containers/main/add-wallet-screen';
import { AddWatchAccountScreen } from '../containers/main/add-watch-account-screen';
import { AddressBookEditScreen } from '../containers/main/address-book-edit-screen';
import { AddressBookScreen } from '../containers/main/address-book-screen';
import { AdvancedSettingsScreen } from '../containers/main/advanced-settings-screen';
import { AssetsScreen } from '../containers/main/assets-screen';
import { BackupMethodScreen as MainBackupMethodScreen } from '../containers/main/backup-method-screen';
import { BuyCryptoScreen } from '../containers/main/buy-crypto-screen';
import { ChangePasswordScreen } from '../containers/main/change-password-screen';
import { CheckoutScreen } from '../containers/main/checkout-screen';
import { CloudBackupScreen } from '../containers/main/cloud-backup-screen';
import { ConnectLedgerScreen as MainConnectLedgerScreen } from '../containers/main/connect-ledger-screen';
import { ConnectedAppsScreen } from '../containers/main/connected-apps-screen';
import { DappRequestScreen } from '../containers/main/dapp-request-screen';
import { EditProfileScreen } from '../containers/main/edit-profile-screen';
import { ImportAccountScreen } from '../containers/main/import-account-screen';
import { ManageNftsScreen } from '../containers/main/manage-nfts-screen';
import { ManageTokensScreen } from '../containers/main/manage-tokens-screen';
import { NetworksScreen } from '../containers/main/networks-screen';
import { NftCollectionScreen } from '../containers/main/nft-collection-screen';
import { NftDetailScreen } from '../containers/main/nft-detail-screen';
import { NotificationSettingsScreen } from '../containers/main/notification-settings-screen';
import { QrScannerScreen } from '../containers/main/qr-scanner-screen';
import { ReceiveScreen } from '../containers/main/receive-screen';
import { RecoveryPhraseScreen } from '../containers/main/recovery-phrase-screen';
import { SearchScreen } from '../containers/main/search-screen';
import { SendAmountScreen } from '../containers/main/send-amount-screen';
import { SendNftScreen } from '../containers/main/send-nft-screen';
import { SendRecipientScreen } from '../containers/main/send-recipient-screen';
import { SettingsScreen } from '../containers/main/settings-screen';
import { SwapScreen } from '../containers/main/swap-screen';
import { TokenDetailsScreen } from '../containers/main/token-details-screen';
import { requireSigningAccount } from '../containers/main/view-only-gate';
import { BackupMethodScreen } from '../containers/onboarding/backup-method-screen';
import { BackupPasswordScreen } from '../containers/onboarding/backup-password-screen';
import { BackupPhraseScreen } from '../containers/onboarding/backup-phrase-screen';
import { ConnectLedgerScreen } from '../containers/onboarding/connect-ledger-screen';
import { CreatePasswordScreen } from '../containers/onboarding/create-password-screen';
import { ImportMethodScreen } from '../containers/onboarding/import-method-screen';
import { ImportWalletScreen } from '../containers/onboarding/import-wallet-screen';
import { ProtectWalletScreen } from '../containers/onboarding/protect-wallet-screen';
import { PushNotificationsScreen } from '../containers/onboarding/push-notifications-screen';
import { RestoreBackupPasswordScreen } from '../containers/onboarding/restore-backup-password-screen';
import { RestoreBackupScreen } from '../containers/onboarding/restore-backup-screen';
import { RestoreWalletsScreen } from '../containers/onboarding/restore-wallets-screen';
import { SelectAccountsScreen } from '../containers/onboarding/select-accounts-screen';
import { VerifyPhraseScreen } from '../containers/onboarding/verify-phrase-screen';
import { WelcomeScreen } from '../containers/onboarding/welcome-screen';
import { ResetWalletScreen } from '../containers/reset-wallet-screen';
import { SplashScreen } from '../containers/splash-screen';
import { UnlockScreen } from '../containers/unlock-screen';
import { SessionStatus, useSessionStore } from '../stores/session.store';
import { motion, useThemeColors } from '../theme';
import { MainTabs } from './main-tabs';
import { LockedStackParamList, MainStackParamList, OnboardingStackParamList } from './types';

// Screens that sign; a view-only selection sees a notice instead.
const GatedSendNftScreen = requireSigningAccount(SendNftScreen);
const GatedSendRecipientScreen = requireSigningAccount(SendRecipientScreen);
const GatedSendAmountScreen = requireSigningAccount(SendAmountScreen);
const GatedBuyCryptoScreen = requireSigningAccount(BuyCryptoScreen);
const GatedCheckoutScreen = requireSigningAccount(CheckoutScreen);
const GatedSwapScreen = requireSigningAccount(SwapScreen);

// A transparent modal hosting SheetPresentation on both platforms: Android's native sheet cannot be held up
// while a request is signing, and the request must never be swiped away unanswered.
const DAPP_REQUEST_OPTIONS: NativeStackNavigationOptions = {
  presentation: 'transparentModal',
  animation: 'fade',
  gestureEnabled: false,
  contentStyle: { backgroundColor: 'transparent' },
};

const OnboardingStack = createNativeStackNavigator<OnboardingStackParamList>();
const MainStack = createNativeStackNavigator<MainStackParamList>();
const LockedStack = createNativeStackNavigator<LockedStackParamList>();

const useScreenOptions = (): NativeStackNavigationOptions => {
  const canvas = useThemeColors().background.canvas;

  return useMemo(() => ({ headerShown: false, contentStyle: { backgroundColor: canvas }, animationDuration: motion.transition }), [canvas]);
};

const OnboardingNavigator = (): ReactElement => {
  const screenOptions = useScreenOptions();
  const sheetOptions = useSheetScreenOptions();

  return (
    <OnboardingStack.Navigator screenOptions={screenOptions}>
      <OnboardingStack.Screen name='Welcome' component={WelcomeScreen} />
      <OnboardingStack.Screen name='BackupMethod' component={BackupMethodScreen} />
      <OnboardingStack.Screen name='BackupPhrase' component={BackupPhraseScreen} />
      <OnboardingStack.Screen name='VerifyPhrase' component={VerifyPhraseScreen} />
      <OnboardingStack.Screen name='BackupPassword' component={BackupPasswordScreen} />
      <OnboardingStack.Screen name='ImportMethod' component={ImportMethodScreen} />
      <OnboardingStack.Screen name='ImportWallet' component={ImportWalletScreen} />
      <OnboardingStack.Screen name='SelectAccounts' component={SelectAccountsScreen} />
      <OnboardingStack.Screen name='ConnectLedger' component={ConnectLedgerScreen} />
      <OnboardingStack.Screen name='PushNotifications' component={PushNotificationsScreen} />
      <OnboardingStack.Screen name='ProtectWallet' component={ProtectWalletScreen} />
      <OnboardingStack.Screen name='CreatePassword' component={CreatePasswordScreen} />
      <OnboardingStack.Screen name='RestoreBackup' component={RestoreBackupScreen} />
      <OnboardingStack.Screen name='RestoreBackupPassword' component={RestoreBackupPasswordScreen} />
      <OnboardingStack.Screen name='RestoreWallets' component={RestoreWalletsScreen} />
      <OnboardingStack.Screen name={SHEET_ROUTE} component={SheetScreen} options={sheetOptions} />
    </OnboardingStack.Navigator>
  );
};

const LockedNavigator = (): ReactElement => {
  const screenOptions = useScreenOptions();
  const sheetOptions = useSheetScreenOptions();

  return (
    <LockedStack.Navigator screenOptions={screenOptions}>
      <LockedStack.Screen name='Splash' component={SplashScreen} />
      {/* Fades in from the splash rather than sliding over it. */}
      <LockedStack.Screen name='Unlock' component={UnlockScreen} options={{ animation: 'fade' }} />
      <LockedStack.Screen name='ResetWallet' component={ResetWalletScreen} />
      <LockedStack.Screen name={SHEET_ROUTE} component={SheetScreen} options={sheetOptions} />
    </LockedStack.Navigator>
  );
};

const MainNavigator = (): ReactElement => {
  const screenOptions = useScreenOptions();
  const sheetOptions = useSheetScreenOptions();

  return (
    <MainStack.Navigator screenOptions={screenOptions}>
      <MainStack.Screen name='Main' component={MainTabs} />
      <MainStack.Screen name='ManageNfts' component={ManageNftsScreen} />
      <MainStack.Screen name='SendNft' component={GatedSendNftScreen} />
      <MainStack.Screen name='AddressBook' component={AddressBookScreen} />
      <MainStack.Screen name='AddressBookEdit' component={AddressBookEditScreen} />
      <MainStack.Screen name='ResetWallet' component={ResetWalletScreen} />
      <MainStack.Screen name='ActivityDetail' component={ActivityDetailScreen} />
      <MainStack.Screen name='TokenDetails' component={TokenDetailsScreen} />
      <MainStack.Screen name='ManageTokens' component={ManageTokensScreen} />
      <MainStack.Screen name='Assets' component={AssetsScreen} />
      <MainStack.Screen name='AddToken' component={AddTokenScreen} />
      <MainStack.Screen name='NftCollection' component={NftCollectionScreen} />
      <MainStack.Screen name='NftDetail' component={NftDetailScreen} />
      <MainStack.Screen name='Accounts' component={AccountsScreen} options={sheetOptions} />
      <MainStack.Screen name='AddWallet' component={AddWalletScreen} options={sheetOptions} />
      <MainStack.Screen name='AddWatchAccount' component={AddWatchAccountScreen} />
      <MainStack.Screen name='ImportAccount' component={ImportAccountScreen} />
      <MainStack.Screen name='ConnectLedger' component={MainConnectLedgerScreen} />
      <MainStack.Screen name='AccountSettings' component={AccountSettingsScreen} />
      <MainStack.Screen name='EditProfile' component={EditProfileScreen} />
      <MainStack.Screen name='SendRecipient' component={GatedSendRecipientScreen} options={{ presentation: 'modal' }} />
      <MainStack.Screen name='SendAmount' component={GatedSendAmountScreen} />
      <MainStack.Screen name='Receive' component={ReceiveScreen} options={sheetOptions} />
      {/* A pushed card: the scanner has no back arrow, so the iOS edge swipe and Android back dismiss it. */}
      <MainStack.Screen name='QrScanner' component={QrScannerScreen} />
      <MainStack.Screen name='Settings' component={SettingsScreen} />
      <MainStack.Screen name='BackupMethod' component={MainBackupMethodScreen} />
      <MainStack.Screen name='AdvancedSettings' component={AdvancedSettingsScreen} />
      <MainStack.Screen name='RecoveryPhrase' component={RecoveryPhraseScreen} />
      <MainStack.Screen name='ChangePassword' component={ChangePasswordScreen} />
      <MainStack.Screen name='CloudBackup' component={CloudBackupScreen} />
      <MainStack.Screen name='NotificationSettings' component={NotificationSettingsScreen} />
      <MainStack.Screen name='ConnectedApps' component={ConnectedAppsScreen} />
      <MainStack.Screen name='Networks' component={NetworksScreen} />
      <MainStack.Screen name='AddNetwork' component={AddNetworkScreen} />
      <MainStack.Screen name='Search' component={SearchScreen} />
      <MainStack.Screen name='AccountProfile' component={AccountProfileScreen} />
      <MainStack.Screen name='BuyCrypto' component={GatedBuyCryptoScreen} />
      <MainStack.Screen name='Checkout' component={GatedCheckoutScreen} />
      {/* A page sheet, so swipe-down closes it now that the form has no close button. */}
      {FEATURES.swap && <MainStack.Screen name='Swap' component={GatedSwapScreen} options={{ presentation: 'modal' }} />}
      <MainStack.Screen name='DappRequest' component={DappRequestScreen} options={DAPP_REQUEST_OPTIONS} />
      {/* Hosts every BottomSheet of this stack (see molecules/bottom-sheet). */}
      <MainStack.Screen name={SHEET_ROUTE} component={SheetScreen} options={sheetOptions} />
    </MainStack.Navigator>
  );
};

// The session status decides which stack exists, so locked screens are never mounted behind the unlock page.
export const RootNavigator = (): ReactElement => {
  const status = useSessionStore(state => state.status);

  switch (status) {
    // Holds the launch logo until the stored wallet status is read.
    case SessionStatus.BOOTING:
      return <SplashPage />;
    case SessionStatus.EMPTY:
      return <OnboardingNavigator />;
    case SessionStatus.LOCKED:
      return <LockedNavigator />;
    case SessionStatus.UNLOCKED:
      return <MainNavigator />;
  }
};
