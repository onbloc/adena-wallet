import { NavigatorScreenParams } from '@react-navigation/native';

import type { SheetRouteParams } from '../components/molecules/bottom-sheet';
import { SecretImportMode } from '../domain/account';
import { Activity } from '../domain/activity';
import { AddressBookEntry } from '../domain/address-book';
import { NftCollection, NftItem } from '../domain/nft';
import type { RestorableBackup } from '../services/cloud-backup.service';

// Create: Welcome > BackupMethod > (BackupPhrase > VerifyPhrase | BackupPassword)? > PushNotifications? > ProtectWallet > CreatePassword.
// Import: Welcome > ImportMethod? > ImportWallet > SelectAccounts > (BackupMethod > BackupPassword)? > PushNotifications? > ProtectWallet > CreatePassword,
// or ImportMethod > RestoreBackup > RestoreBackupPassword > RestoreWallets > PushNotifications? > ProtectWallet > CreatePassword,
// or ImportMethod > ConnectLedger > PushNotifications? > ProtectWallet > CreatePassword
// (RestoreBackup continues to SelectAccounts when the user types a phrase because no backup was found).
export type OnboardingStackParamList = {
  Welcome: undefined;
  // `imported` offers only the cloud backup, for a phrase the user already holds.
  BackupMethod: { imported?: boolean } | undefined;
  BackupPhrase: undefined;
  VerifyPhrase: undefined;
  BackupPassword: undefined;
  ImportMethod: undefined;
  ImportWallet: undefined;
  SelectAccounts: undefined;
  // Bluetooth connect and account picker; the picked accounts wait in the onboarding store.
  ConnectLedger: undefined;
  PushNotifications: undefined;
  ProtectWallet: undefined;
  CreatePassword: undefined;
  RestoreBackup: undefined;
  // Listing metadata only (file names and dates); nothing secret.
  RestoreBackupPassword: { backup: RestorableBackup };
  // Reads the decrypted backup from the onboarding store.
  RestoreWallets: undefined;
  Sheet: SheetRouteParams;
};

export type LockedStackParamList = {
  Splash: undefined;
  // `error` explains why the splash's biometric attempt fell back to the password.
  Unlock: { error?: string } | undefined;
  ResetWallet: undefined;
  Sheet: SheetRouteParams;
};

// Root tabs are siblings; switching tabs never pushes onto the stack.
export type MainTabParamList = {
  // `tab` opens that home tab, e.g. Activity after a send.
  Wallet: { tab?: 'tokens' | 'nfts' | 'activity' } | undefined;
  Activity: undefined;
};

// The network and account an NFT was listed for; its realm path repeats on other Gno networks.
export interface SendOrigin {
  networkId: string;
  accountId: string | null;
}

export type MainStackParamList = {
  Main: NavigatorScreenParams<MainTabParamList> | undefined;
  ManageNfts: undefined;
  SendNft: { collection: NftCollection; item: NftItem; origin: SendOrigin; scannedAddress?: string };
  AddressBook: undefined;
  AddressBookEdit: { entry?: AddressBookEntry } | undefined;
  ResetWallet: undefined;
  ActivityDetail: { activity: Activity; networkId: string };
  TokenDetails: { tokenId: string };
  ManageTokens: undefined;
  // Every token of the account, hidden ones included.
  Assets: undefined;
  // `query` prefills the registry search (e.g. from a Search result that is not in the wallet yet).
  AddToken: { query?: string } | undefined;
  // `ownerAddress` lists another address's items (a Search profile); `allItems` lists every item of the collection
  // (Search highlights). Neither means the current account's items.
  NftCollection: { collection: NftCollection; ownerAddress?: string; allItems?: boolean };
  // `viewOnly` (implied by `ownerAddress`) hides Send for NFTs the wallet does not own.
  NftDetail: { collection: NftCollection; item: NftItem; origin: SendOrigin; ownerAddress?: string; viewOnly?: boolean };
  // "Switch wallet" and "Add wallet" sheets; view-only wallets are added on AddWatchAccount.
  Accounts: undefined;
  AddWallet: undefined;
  AddWatchAccount: undefined;
  // Without a mode the page lets the user pick a recovery phrase or a private key.
  ImportAccount: { mode?: SecretImportMode } | undefined;
  // Adds accounts from a Ledger over Bluetooth.
  ConnectLedger: undefined;
  AccountSettings: { accountId: string };
  EditProfile: { accountId: string };
  SendRecipient: { tokenId?: string; scannedAddress?: string } | undefined;
  SendAmount: { toAddress: string; tokenId?: string };
  // 'qr' opens straight on the QR code, e.g. from the scanner's "Show my QR code".
  // `returnKey` is the scanner's, so scanning again from here still returns the address to that route.
  Receive: { view?: 'qr'; returnKey?: string } | undefined;
  // With a return key the scanned address is written back as `scannedAddress` on that route;
  // without one the scanner continues to the send flow.
  QrScanner: { returnKey?: string } | undefined;
  Settings: undefined;
  // `backup` is the backup flow from Home: the phrase is verified before the backup counts as done.
  RecoveryPhrase: { keyringId: string; backup?: boolean };
  // How to back up the keyring Home asks about.
  BackupMethod: { keyringId: string };
  // Change password, lock, networks, address book and reset.
  AdvancedSettings: undefined;
  ChangePassword: undefined;
  // `start` goes straight to choosing the backup password (from the backup flow).
  CloudBackup: { start?: boolean } | undefined;
  NotificationSettings: undefined;
  // Scoped to one account's connections when set.
  ConnectedApps: { accountId?: string } | undefined;
  Networks: undefined;
  AddNetwork: undefined;
  DappRequest: undefined;
  Search: undefined;
  AccountProfile: { address: string };
  BuyCrypto: { tokenId?: string } | undefined;
  // `amount` is the fiat amount in USD as a plain decimal string.
  Checkout: { tokenId: string; amount: string };
  // Generic native sheet route used by BottomSheet.
  Sheet: SheetRouteParams;
  // `inputTokenId` preselects the token to sell (e.g. from token details).
  Swap: { inputTokenId?: string } | undefined;
};
