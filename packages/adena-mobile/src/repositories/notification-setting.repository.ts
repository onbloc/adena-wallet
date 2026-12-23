import { DEFAULT_NOTIFICATION_SETTINGS, NOTIFICATION_TOPIC_OPTIONS, NotificationSettings, NotificationTopics } from '../domain/notification';
import { StorageKey } from '../migration/storage-keys';
import { SubscriptionProof } from '../services/subscription-signer';
import { KeyValueStore, readJson, writeJson } from '../storage/key-value-store';

interface StoredNotificationState {
  settings?: Partial<NotificationSettings>;
  // Random per-install id the server keys the device on, so a refreshed token replaces the old one.
  installationId?: string;
  // Bearer secret the server binds to the installation id on first registration.
  deviceSecret?: string;
  // Address ownership proofs, keyed by `${chainId}:${address}`; valid for the current id and secret only.
  proofs?: Record<string, SubscriptionProof>;
  // Fingerprint of the last registration the server accepted; skips redundant syncs.
  syncedFingerprint?: string | null;
  // Set before a PUT is sent and cleared after a DELETE succeeds: a lost response may still have registered.
  mayBeRegistered?: boolean;
  // Push server of that possible registration; unset in state written before servers were recorded.
  registeredServer?: string;
}

const sanitizeTopics = (stored: Partial<NotificationTopics> | undefined): NotificationTopics => {
  const topics = { ...DEFAULT_NOTIFICATION_SETTINGS.topics };

  NOTIFICATION_TOPIC_OPTIONS.forEach(({ topic }) => {
    if (typeof stored?.[topic] === 'boolean') {
      topics[topic] = stored[topic];
    }
  });
  return topics;
};

const sanitize = (stored: Partial<NotificationSettings> | undefined): NotificationSettings => ({
  enabled: typeof stored?.enabled === 'boolean' ? stored.enabled : DEFAULT_NOTIFICATION_SETTINGS.enabled,
  topics: sanitizeTopics(stored?.topics),
});

export interface DeviceIdentity {
  installationId: string;
  deviceSecret: string;
}

export interface NotificationSettingRepository {
  getSettings(): NotificationSettings;
  updateSettings(patch: { enabled?: boolean; topics?: Partial<NotificationTopics> }): NotificationSettings;
  getIdentity(): DeviceIdentity | undefined;
  // Replaces the identity and drops the proofs signed for the old one.
  setIdentity(identity: DeviceIdentity): void;
  getProof(key: string): SubscriptionProof | undefined;
  setProof(key: string, proof: SubscriptionProof): void;
  getSyncedFingerprint(): string | null;
  setSyncedFingerprint(fingerprint: string | null): void;
  mayBeRegistered(): boolean;
  getRegisteredServer(): string | undefined;
  // `server` is recorded while a registration may exist and cleared with it.
  setMayBeRegistered(value: boolean, server?: string): void;
}

export class StorageNotificationSettingRepository implements NotificationSettingRepository {
  constructor(private readonly store: KeyValueStore) {}

  private read(): StoredNotificationState {
    return readJson<StoredNotificationState>(this.store, StorageKey.NOTIFICATIONS) ?? {};
  }

  private write(patch: StoredNotificationState): void {
    writeJson(this.store, StorageKey.NOTIFICATIONS, { ...this.read(), ...patch });
  }

  getSettings(): NotificationSettings {
    return sanitize(this.read().settings);
  }

  updateSettings(patch: { enabled?: boolean; topics?: Partial<NotificationTopics> }): NotificationSettings {
    const current = this.getSettings();
    const next = sanitize({
      enabled: patch.enabled ?? current.enabled,
      topics: { ...current.topics, ...patch.topics },
    });

    this.write({ settings: next });
    return next;
  }

  getIdentity(): DeviceIdentity | undefined {
    const { installationId, deviceSecret } = this.read();

    return typeof installationId === 'string' && installationId && typeof deviceSecret === 'string' && deviceSecret
      ? { installationId, deviceSecret }
      : undefined;
  }

  setIdentity(identity: DeviceIdentity): void {
    this.write({ ...identity, proofs: {}, syncedFingerprint: null, mayBeRegistered: false, registeredServer: undefined });
  }

  getProof(key: string): SubscriptionProof | undefined {
    const proof = this.read().proofs?.[key];

    return typeof proof?.publicKey === 'string' && typeof proof.signature === 'string' ? proof : undefined;
  }

  setProof(key: string, proof: SubscriptionProof): void {
    this.write({ proofs: { ...this.read().proofs, [key]: proof } });
  }

  getSyncedFingerprint(): string | null {
    return this.read().syncedFingerprint ?? null;
  }

  setSyncedFingerprint(fingerprint: string | null): void {
    this.write({ syncedFingerprint: fingerprint });
  }

  mayBeRegistered(): boolean {
    const { mayBeRegistered, syncedFingerprint } = this.read();

    return typeof mayBeRegistered === 'boolean' ? mayBeRegistered : typeof syncedFingerprint === 'string';
  }

  getRegisteredServer(): string | undefined {
    const { registeredServer } = this.read();

    return typeof registeredServer === 'string' ? registeredServer : undefined;
  }

  setMayBeRegistered(value: boolean, server?: string): void {
    this.write({ mayBeRegistered: value, registeredServer: value ? server : undefined });
  }
}
