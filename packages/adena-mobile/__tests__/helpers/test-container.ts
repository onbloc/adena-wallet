import { createContainer } from '../../src/di/container';
import { MonotonicClock } from '../../src/infrastructure/clock/monotonic-clock';
import { LedgerTransportFactory } from '../../src/infrastructure/ledger/ledger-transport';
import { BiometricCredentialRepository } from '../../src/repositories/biometric-credential.repository';
import { createCosmosModule } from '../../src/repositories/chain/cosmos/cosmos-module';
import { createGnoModule } from '../../src/repositories/chain/gno/gno-module';
import { CloudBackupStore } from '../../src/repositories/cloud-backup/cloud-backup-store';
import { MemoryCloudBackupStore, MemoryCloudBackupStoreOptions } from '../../src/repositories/cloud-backup/memory-cloud-backup-store';
import { BackupCodec } from '../../src/security/backup-codec';
import { MemorySecureStore } from '../../src/security/memory-secure-store';
import { ScryptXChaChaVaultCipher } from '../../src/security/vault-cipher';
import { PendingSettlementFeed } from '../../src/services/transaction.service';
import { MemoryKeyValueStore } from '../../src/storage/memory-key-value-store';
import { SerialQueue } from '../../src/utils/serial-queue';
import { createFakeGnoProvider } from './fake-gno-provider';
import { FakeHttpClient } from './fake-http';

export const TEST_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
export const TEST_PASSWORD = 'correct horse battery';
export const API_URL = 'https://api.onbloc.xyz';
export const RESOURCE_BASE = 'https://raw.githubusercontent.com/onbloc/gno-token-resource/main';

// Short waits so Ledger timeouts and polling settle quickly in tests.
export const TEST_LEDGER_TIMING = { connectMs: 2_000, scanMs: 200, readMs: 2_000, signMs: 3_000, openAppMs: 2_000, pollMs: 5, stateSettleMs: 50 };

// Small scrypt cost so backup tests stay fast; the limits accept it.
export const createTestBackupCodec = (): BackupCodec =>
  new BackupCodec(new ScryptXChaChaVaultCipher({ N: 2 ** 10, r: 8, p: 1 }), { minN: 2 ** 10, maxN: 2 ** 18 });

// Every platform dependency is swapped for an in-memory fake.
// `cloudBackupStoreOverride` swaps the in-memory cloud for another store (e.g. the native adapter over a mock).
// `relaunch` reuses the storage of an earlier container, like the app starting again on the same device.
// `sameRuntime` keeps the runtime-wide wallet queue and settlement feed, like another root (inject sheet) in the running app;
// otherwise each container gets its own, as a separate process would.
export const createTestContainer = (options: {
  now?: () => number;
  clock?: MonotonicClock;
  cloudBackup?: MemoryCloudBackupStoreOptions;
  cloudBackupStoreOverride?: CloudBackupStore;
  relaunch?: { secureStore: MemorySecureStore; keyValueStore: MemoryKeyValueStore };
  sameRuntime?: boolean;
  // Replaces the default (keychain-style) App access credential.
  appAccessBiometrics?: (secureStore: MemorySecureStore) => BiometricCredentialRepository;
  // Replaces the default (keychain-style) Transactions credential, e.g. with the Android vault one.
  transactionBiometrics?: (secureStore: MemorySecureStore) => BiometricCredentialRepository;
  // A fake Bluetooth Ledger; without one Ledger accounts cannot sign.
  ledgerTransport?: LedgerTransportFactory;
} = {}) => {
  const secureStore = options.relaunch?.secureStore ?? new MemorySecureStore();
  const keyValueStore = options.relaunch?.keyValueStore ?? new MemoryKeyValueStore();
  const gno = createFakeGnoProvider({ chainId: 'gnoland-1' });
  const http = new FakeHttpClient();
  const cloudBackupStore = new MemoryCloudBackupStore({ now: options.now, ...options.cloudBackup });
  const container = createContainer({
    secureStore,
    keyValueStore,
    http,
    vaultCipher: new ScryptXChaChaVaultCipher({ N: 2 ** 10, r: 8, p: 1 }),
    now: options.now,
    clock: options.clock,
    walletMutations: options.sameRuntime ? undefined : new SerialQueue(),
    pendingSettlements: options.sameRuntime ? undefined : new PendingSettlementFeed(),
    cloudBackupStore: options.cloudBackupStoreOverride ?? cloudBackupStore,
    biometricRepository: options.appAccessBiometrics?.(secureStore),
    transactionBiometricRepository: options.transactionBiometrics?.(secureStore),
    backupCodec: createTestBackupCodec(),
    chainModules: [createGnoModule({ providerFactory: gno.factory, signedProbeProviderFactory: gno.factory, http }), createCosmosModule({ http })],
    ledgerTransport: options.ledgerTransport,
    ledgerTiming: TEST_LEDGER_TIMING,
  });

  return { container, secureStore, keyValueStore, gno, http, cloudBackupStore };
};
