import { REMOTE_RESOURCES } from '../config/endpoints';
import { FEATURES } from '../config/features';
import { connectRecipientOf, isAnswerPinned } from '../deeplink/callback-delivery';
import { MonotonicClock } from '../infrastructure/clock/monotonic-clock';
import { GnoswapApiClient } from '../infrastructure/http/gnoswap-api.client';
import { FetchHttpClient, HttpClient } from '../infrastructure/http/http-client';
import { AppCheckTokenSource, NOOP_NOTIFICATION_API, NotificationApiClient, NotificationRegistrationApi } from '../infrastructure/http/notification-api.client';
import { OnblocApiClient } from '../infrastructure/http/onbloc-api.client';
import { LedgerTransportFactory } from '../infrastructure/ledger/ledger-transport';
import { RelayClient, WebSocketRelayClient } from '../infrastructure/relay/relay-client';
import { StorageKey } from '../migration/storage-keys';
import { StorageAccountRepository } from '../repositories/account.repository';
import { StorageAccountPhotoRepository } from '../repositories/account-photo.repository';
import { StorageAddressBookRepository } from '../repositories/address-book.repository';
import { BiometricCredentialRepository, SecureBiometricCredentialRepository } from '../repositories/biometric-credential.repository';
import { ChainModule, ChainRegistry } from '../repositories/chain/chain-registry';
import { createCosmosModule } from '../repositories/chain/cosmos/cosmos-module';
import { createGnoModule } from '../repositories/chain/gno/gno-module';
import { createCachedGnoProviderFactory, createNoRedirectGnoProviderFactory, NoRedirectPost } from '../repositories/chain/gno/gno-provider';
import { StorageCloudBackupStateRepository } from '../repositories/cloud-backup/backup-state.repository';
import { CloudBackupProvider, CloudBackupStore } from '../repositories/cloud-backup/cloud-backup-store';
import { NativeCloudBackupStore } from '../repositories/cloud-backup/native-cloud-backup-store';
import { StorageConnectedAppRepository } from '../repositories/connected-app.repository';
import { StorageDeepLinkSessionRepository } from '../repositories/deep-link-session.repository';
import { StorageFavoriteRepository } from '../repositories/favorite.repository';
import { DexMarketDataRepository, MarketDataRepository } from '../repositories/market-data.repository';
import { StorageNetworkRepository } from '../repositories/network.repository';
import { StorageNftPreferenceRepository } from '../repositories/nft-preference.repository';
import { StorageNotificationSettingRepository } from '../repositories/notification-setting.repository';
import { SecurePasswordAttemptRepository } from '../repositories/password-attempt.repository';
import { PendingBroadcastRepository, StoragePendingBroadcastRepository } from '../repositories/pending-broadcast.repository';
import { StoragePreferenceRepository } from '../repositories/preference.repository';
import { ApiPriceRepository, PriceRepository } from '../repositories/price.repository';
import { ProcessedOverflow, StorageProcessedDappRequestRepository } from '../repositories/processed-dapp-request.repository';
import { StorageRecentRecipientRepository } from '../repositories/recent-recipient.repository';
import { StorageRelaySessionRepository } from '../repositories/relay-session.repository';
import { StorageTokenListRepository } from '../repositories/token-list.repository';
import { SecureVaultRepository } from '../repositories/vault.repository';
import { DEX_API_CONFIG, ONRAMP_CONFIG, OnrampConfig } from '../resources';
import { BACKUP_KDF_SETTINGS, BackupCodec } from '../security/backup-codec';
import { SecureKey } from '../security/secure-keys';
import { SecureStore } from '../security/secure-store';
import { ScryptXChaChaVaultCipher, VaultCipher } from '../security/vault-cipher';
import { AccountService } from '../services/account.service';
import { AccountPhotoService } from '../services/account-photo.service';
import { ActivityService } from '../services/activity.service';
import { AddressBookService } from '../services/address-book.service';
import { AppResetService } from '../services/app-reset.service';
import { BackupReminder } from '../services/backup-reminder';
import { BalanceService } from '../services/balance.service';
import { CloudBackupService } from '../services/cloud-backup.service';
import { ConnectedAppService } from '../services/connected-app.service';
import { DappService } from '../services/dapp.service';
import { ExploreService } from '../services/explore.service';
import { FavoriteService } from '../services/favorite.service';
import { HapticEngine, HapticsService, NOOP_HAPTIC_ENGINE } from '../services/haptics.service';
import { KeyringSession } from '../services/keyring-session';
import { LedgerService, LedgerTiming } from '../services/ledger.service';
import { MarketDataService } from '../services/market-data.service';
import { MigrationService } from '../services/migration.service';
import { NetworkService } from '../services/network.service';
import { NftService } from '../services/nft.service';
import { NotificationService, PushMessaging, UNAVAILABLE_PUSH_MESSAGING } from '../services/notification.service';
import { OnrampService } from '../services/onramp.service';
import { PasswordAttemptLimiter } from '../services/password-attempt-limiter';
import { PreferenceService } from '../services/preference.service';
import { PriceService } from '../services/price.service';
import { RecentRecipientService } from '../services/recent-recipient.service';
import { RelayService } from '../services/relay.service';
import { ResetMarker } from '../services/reset-marker';
import { RestoreMarker } from '../services/restore-marker';
import { KeyringSubscriptionSigner } from '../services/subscription-signer';
import { SwapService } from '../services/swap.service';
import { TokenService } from '../services/token.service';
import { PendingSettlementFeed, TransactionService } from '../services/transaction.service';
import { VaultService } from '../services/vault.service';
import { WalletService } from '../services/wallet.service';
import { KeyValueStore } from '../storage/key-value-store';
import { SerialQueue } from '../utils/serial-queue';

// Platform-level dependencies. Swap any of them to mock a layer.
export interface Infrastructure {
  secureStore: SecureStore;
  keyValueStore: KeyValueStore;
  // Platform override for the biometric password escrow (Android uses its own Keystore vault).
  biometricRepository?: BiometricCredentialRepository;
  // Same, for the token behind the transaction biometric check.
  transactionBiometricRepository?: BiometricCredentialRepository;
  vaultCipher?: VaultCipher;
  http?: HttpClient;
  // Native POST that refuses redirects; without it no signed fee probe is ever sent.
  noRedirectPost?: NoRedirectPost;
  chainModules?: ChainModule[];
  priceRepository?: PriceRepository;
  // Mock by default until a market data source is chosen.
  marketDataRepository?: MarketDataRepository;
  // iCloud on iOS, Google Drive on Android; unavailable when omitted.
  cloudBackupStore?: CloudBackupStore;
  backupCodec?: BackupCodec;
  // Wall clock, injectable for tests.
  now?: () => number;
  // Times password attempt waits; defaults to the device's monotonic clock.
  clock?: MonotonicClock;
  // Bundled onramp providers unless a test passes its own.
  onrampConfig?: OnrampConfig;
  // Silent unless the native container passes the device engine.
  hapticEngine?: HapticEngine;
  // Picks new accounts' avatar colors; injectable for deterministic tests.
  random?: () => number;
  // Wallet mutation queue; defaults to the one shared by every container in this JS runtime.
  walletMutations?: SerialQueue;
  // Pending-broadcast settlements; defaults to the feed shared by every container in this JS runtime.
  pendingSettlements?: PendingSettlementFeed;
  // FCM in the native container; push is unavailable when omitted.
  pushMessaging?: PushMessaging;
  // Push registration server; defaults to REMOTE_RESOURCES.notificationApiBase (no-op while empty).
  notificationApi?: NotificationRegistrationApi;
  // Firebase App Check in the native container; registration requests carry no attestation when omitted.
  appCheckToken?: AppCheckTokenSource;
  // Web dApp relay; defaults to REMOTE_RESOURCES.relayUrl (null, unavailable, while empty).
  relayClient?: RelayClient | null;
  // Bluetooth access to Ledger devices; Ledger accounts cannot sign when omitted (e.g. the Android overlay).
  ledgerTransport?: LedgerTransportFactory | null;
  // Shorter waits for tests.
  ledgerTiming?: LedgerTiming;
}

// The main app and each Android inject sheet build their own container over the same storage. Sharing
// this queue lets a restore and another root's rollback check never interleave; keyring sessions stay separate.
const runtimeWalletMutations = new SerialQueue();
// Likewise a tx settled by the inject sheet's dApp approval still reaches the main app's send screens.
const runtimePendingSettlements = new PendingSettlementFeed();

export interface Services {
  walletService: WalletService;
  accountService: AccountService;
  accountPhotoService: AccountPhotoService;
  hapticsService: HapticsService;
  networkService: NetworkService;
  balanceService: BalanceService;
  tokenService: TokenService;
  priceService: PriceService;
  marketDataService: MarketDataService;
  nftService: NftService;
  activityService: ActivityService;
  exploreService: ExploreService;
  addressBookService: AddressBookService;
  recentRecipientService: RecentRecipientService;
  onrampService: OnrampService;
  appResetService: AppResetService;
  transactionService: TransactionService;
  swapService: SwapService;
  dappService: DappService;
  connectedAppService: ConnectedAppService;
  preferenceService: PreferenceService;
  favoriteService: FavoriteService;
  migrationService: MigrationService;
  cloudBackupService: CloudBackupService;
  backupReminder: BackupReminder;
  notificationService: NotificationService;
  relayService: RelayService;
}

export type AppContainer = Services & {
  keyringSession: KeyringSession;
  ledgerService: LedgerService;
  chainRegistry: ChainRegistry;
  pendingBroadcastRepository: PendingBroadcastRepository;
};

export const createContainer = (infra: Infrastructure, overrides: Partial<Services> = {}): AppContainer => {
  const { secureStore, keyValueStore } = infra;

  const http = infra.http ?? new FetchHttpClient();
  // Networks of families without a registered module are filtered out by NetworkService.
  const defaultModules = [
    createGnoModule({
      providerFactory: createCachedGnoProviderFactory(),
      signedProbeProviderFactory: infra.noRedirectPost && createNoRedirectGnoProviderFactory(infra.noRedirectPost),
      http,
    }),
    ...(FEATURES.atomone ? [createCosmosModule({ http })] : []),
  ];
  const chainRegistry = new ChainRegistry(infra.chainModules ?? defaultModules);
  const priceRepository = infra.priceRepository ?? new ApiPriceRepository(new OnblocApiClient(http));
  const vaultRepository = new SecureVaultRepository(secureStore);
  const biometricRepository = infra.biometricRepository ?? new SecureBiometricCredentialRepository(secureStore);
  const transactionBiometricRepository = infra.transactionBiometricRepository
    ?? new SecureBiometricCredentialRepository(secureStore, SecureKey.TRANSACTION_BIOMETRIC);
  const backupReminder = overrides.backupReminder ?? new BackupReminder(keyValueStore);
  const accountRepository = new StorageAccountRepository(keyValueStore);
  const networkRepository = new StorageNetworkRepository(keyValueStore);
  const connectedAppRepository = new StorageConnectedAppRepository(keyValueStore);
  const preferenceRepository = new StoragePreferenceRepository(keyValueStore);
  const tokenListRepository = new StorageTokenListRepository(keyValueStore);
  const pendingBroadcastRepository = new StoragePendingBroadcastRepository(keyValueStore);

  const keyringSession = new KeyringSession();
  const ledgerService = new LedgerService(FEATURES.ledger ? infra.ledgerTransport ?? null : null, infra.ledgerTiming);

  // A lock or reset cancels a Ledger request still waiting on the device and closes the link.
  keyringSession.onClose(() => void ledgerService.disconnect());
  const attemptLimiter = new PasswordAttemptLimiter(new SecurePasswordAttemptRepository(secureStore), infra.clock);
  const vaultService = new VaultService(vaultRepository, infra.vaultCipher ?? new ScryptXChaChaVaultCipher(), attemptLimiter);
  const accountService = overrides.accountService ?? new AccountService(accountRepository, keyringSession, chainRegistry, infra.random, infra.walletMutations ?? runtimeWalletMutations, vaultService);
  const accountPhotoService = overrides.accountPhotoService ?? new AccountPhotoService(new StorageAccountPhotoRepository(keyValueStore));
  const networkService = overrides.networkService ?? new NetworkService(networkRepository, chainRegistry);
  const balanceService = overrides.balanceService ?? new BalanceService(chainRegistry, accountService);
  const transactionService = overrides.transactionService
    ?? new TransactionService(
      chainRegistry,
      accountService,
      keyringSession,
      pendingBroadcastRepository,
      infra.pendingSettlements ?? runtimePendingSettlements,
      ledgerService.available ? ledgerService : null,
    );
  const connectedAppService = overrides.connectedAppService ?? new ConnectedAppService(connectedAppRepository);
  const priceService = overrides.priceService ?? new PriceService(priceRepository);
  const tokenService = overrides.tokenService ?? new TokenService(chainRegistry, accountService, tokenListRepository);
  const nftService = overrides.nftService
    ?? new NftService(chainRegistry, accountService, new StorageNftPreferenceRepository(keyValueStore));
  const resetMarker = new ResetMarker(keyValueStore);
  const migrationService = overrides.migrationService ?? new MigrationService(keyValueStore, secureStore);
  const cloudBackupStateRepository = new StorageCloudBackupStateRepository(keyValueStore);
  const walletService = overrides.walletService
    ?? new WalletService(vaultService, keyringSession, accountService, [tokenService, nftService, connectedAppService, accountPhotoService, pendingBroadcastRepository], biometricRepository, preferenceRepository, resetMarker, new RestoreMarker(keyValueStore), cloudBackupStateRepository, backupReminder, transactionBiometricRepository);
  const cloudBackupService = overrides.cloudBackupService ?? new CloudBackupService(
    infra.cloudBackupStore ?? new NativeCloudBackupStore(null, CloudBackupProvider.ICLOUD),
    infra.backupCodec ?? new BackupCodec(new ScryptXChaChaVaultCipher(BACKUP_KDF_SETTINGS)),
    cloudBackupStateRepository,
    vaultService,
    accountService,
    walletService,
    new PasswordAttemptLimiter(new SecurePasswordAttemptRepository(secureStore, SecureKey.BACKUP_PASSWORD_ATTEMPTS), infra.clock),
    infra.now,
  );

  const relayService: RelayService = overrides.relayService ?? new RelayService(
    new StorageRelaySessionRepository(keyValueStore, REMOTE_RESOURCES.relayUrl),
    infra.relayClient !== undefined
      ? infra.relayClient
      : REMOTE_RESOURCES.relayUrl ? new WebSocketRelayClient(REMOTE_RESOURCES.relayUrl, () => relayService.clientId()) : null,
    connectedAppService,
    accountService,
    infra.now,
  );

  return {
    keyringSession,
    ledgerService,
    chainRegistry,
    pendingBroadcastRepository,
    accountService,
    accountPhotoService,
    hapticsService: overrides.hapticsService ?? new HapticsService(preferenceRepository, infra.hapticEngine ?? NOOP_HAPTIC_ENGINE),
    networkService,
    balanceService,
    transactionService,
    swapService: overrides.swapService ?? new SwapService(chainRegistry, accountService, transactionService, DEX_API_CONFIG, infra.now),
    connectedAppService,
    tokenService,
    priceService,
    marketDataService: overrides.marketDataService
      ?? new MarketDataService(infra.marketDataRepository ?? new DexMarketDataRepository(new GnoswapApiClient(http), DEX_API_CONFIG, infra.now)),
    nftService,
    addressBookService: overrides.addressBookService
      ?? new AddressBookService(new StorageAddressBookRepository(keyValueStore), chainRegistry),
    recentRecipientService: overrides.recentRecipientService
      ?? new RecentRecipientService(new StorageRecentRecipientRepository(keyValueStore), chainRegistry),
    onrampService: overrides.onrampService ?? new OnrampService(infra.onrampConfig ?? ONRAMP_CONFIG),
    appResetService: overrides.appResetService ?? new AppResetService(keyringSession, vaultService, accountService, secureStore, keyValueStore, migrationService, resetMarker),
    activityService: overrides.activityService ?? new ActivityService(chainRegistry, accountService),
    exploreService: overrides.exploreService ?? new ExploreService(new OnblocApiClient(http)),
    walletService,
    dappService: overrides.dappService
      ?? new DappService(
        networkService,
        accountService,
        transactionService,
        connectedAppService,
        new StorageProcessedDappRequestRepository(keyValueStore, infra.now),
        infra.now,
        request => relayService.assertActive(request),
        new StorageProcessedDappRequestRepository(
          keyValueStore, infra.now, undefined, undefined, StorageKey.PROCESSED_DAPP_REJECTIONS, ProcessedOverflow.EVICT_OLDEST,
        ),
        isAnswerPinned,
        () => ledgerService.available,
        new StorageDeepLinkSessionRepository(keyValueStore),
        connectRecipientOf,
      ),
    preferenceService: overrides.preferenceService ?? new PreferenceService(preferenceRepository),
    favoriteService: overrides.favoriteService ?? new FavoriteService(new StorageFavoriteRepository(keyValueStore)),
    migrationService,
    cloudBackupService,
    backupReminder,
    notificationService: overrides.notificationService ?? new NotificationService(
      new StorageNotificationSettingRepository(keyValueStore),
      infra.pushMessaging ?? UNAVAILABLE_PUSH_MESSAGING,
      infra.notificationApi
      ?? (REMOTE_RESOURCES.notificationApiBase ? new NotificationApiClient(http, REMOTE_RESOURCES.notificationApiBase, infra.appCheckToken) : NOOP_NOTIFICATION_API),
      accountService,
      networkService,
      () => preferenceRepository.get().language,
      new KeyringSubscriptionSigner(keyringSession),
      () => relayService.getTopics(),
    ),
    relayService,
  };
};
