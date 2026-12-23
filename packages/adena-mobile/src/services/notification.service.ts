import { sha256 } from '@cosmjs/crypto';
import { toHex } from '@cosmjs/encoding';
import { bytesToHex } from '@noble/hashes/utils.js';

import { APP_ENV, REMOTE_RESOURCES } from '../config/endpoints';
import { FEATURES } from '../config/features';
import { isKeyAccount } from '../domain/account';
import {
  buildSubscriptionProofMessage,
  enabledTopics,
  isPushSupportedChain,
  MAX_PUSH_SUBSCRIPTIONS,
  NotificationPermission,
  NotificationSettings,
  NotificationTopic,
} from '../domain/notification';
import { HttpStatusError } from '../infrastructure/http/http-client';
import { DeviceRegistration, DeviceSubscription, NotificationRegistrationApi, PushPlatform } from '../infrastructure/http/notification-api.client';
import { DeviceIdentity, NotificationSettingRepository } from '../repositories/notification-setting.repository';
import { createId, randomBytes } from '../utils/id';
import { AccountService } from './account.service';
import { NetworkService } from './network.service';
import { NO_SUBSCRIPTION_SIGNER, SubscriptionSigner } from './subscription-signer';

export interface PushMessage {
  // FCM message id; the same tap can arrive through more than one path.
  messageId?: string;
  title?: string;
  body?: string;
  data: Record<string, string>;
}

// Device push transport (FCM in the native container).
export interface PushMessaging {
  readonly platform: PushPlatform;
  getPermission(): Promise<NotificationPermission>;
  // Shows the OS prompt when the user has not decided yet.
  requestPermission(): Promise<NotificationPermission>;
  getToken(): Promise<string>;
  deleteToken(): Promise<void>;
  onTokenRefresh(listener: (token: string) => void): () => void;
  // Messages received while the app is in the foreground (the OS does not show them).
  onForegroundMessage(listener: (message: PushMessage) => void): () => void;
  // A notification the user tapped while the app was in the background.
  onNotificationOpened(listener: (message: PushMessage) => void): () => void;
  // The notification that launched the app from a quit state, if any.
  getInitialNotification(): Promise<PushMessage | null>;
}

export const UNAVAILABLE_PUSH_MESSAGING: PushMessaging = {
  platform: 'ios',
  getPermission: async () => NotificationPermission.UNAVAILABLE,
  requestPermission: async () => NotificationPermission.UNAVAILABLE,
  getToken: async () => {
    throw new Error('Push messaging is unavailable');
  },
  deleteToken: async () => undefined,
  onTokenRefresh: () => () => undefined,
  onForegroundMessage: () => () => undefined,
  onNotificationOpened: () => () => undefined,
  getInitialNotification: async () => null,
};

export type NotificationListener = () => void;

// Must match max_relay_topics on the push server.
export const MAX_RELAY_TOPICS = 20;

// The server answers 409 when the installation id is bound to another secret.
const HTTP_CONFLICT = 409;

const createIdentity = (): DeviceIdentity => ({ installationId: createId(), deviceSecret: bytesToHex(randomBytes(32)) });

// Where registrations go; a build on another push server must not reuse or forget this device's state there.
const pushServer = (): string => `${APP_ENV}:${REMOTE_RESOURCES.notificationApiBase}`;

const secretHash = (secret: string): string => toHex(sha256(new TextEncoder().encode(secret)));

// Keeps the local notification settings and the server registration in step.
export class NotificationService {
  private readonly listeners = new Set<NotificationListener>();
  private syncing: Promise<void> = Promise.resolve();

  constructor(
    private readonly repository: NotificationSettingRepository,
    private readonly messaging: PushMessaging,
    private readonly api: NotificationRegistrationApi,
    private readonly accountService: AccountService,
    private readonly networkService: NetworkService,
    private readonly locale: () => string = () => 'en',
    private readonly signer: SubscriptionSigner = NO_SUBSCRIPTION_SIGNER,
    // Session topics of connected web apps, registered only while notifications are on.
    private readonly relayTopics: () => string[] = () => [],
  ) {}

  getSettings(): NotificationSettings {
    return this.repository.getSettings();
  }

  // Turned off here but not yet confirmed by the server: the old registration, relay topics included, may still deliver.
  isRemovalPending(): boolean {
    return !this.repository.getSettings().enabled && this.repository.mayBeRegistered();
  }

  getPermission(): Promise<NotificationPermission> {
    return this.messaging.getPermission();
  }

  subscribe(listener: NotificationListener): () => void {
    this.listeners.add(listener);
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  // Turning on asks for OS permission first; the switch stays off unless it is granted.
  // `sync: false` only saves the choice; the next sync registers it.
  async setEnabled(enabled: boolean, { sync = true }: { sync?: boolean } = {}): Promise<NotificationPermission> {
    const permission = enabled ? await this.messaging.requestPermission() : await this.messaging.getPermission();

    if (enabled && permission !== NotificationPermission.GRANTED) {
      return permission;
    }

    this.update({ enabled });

    if (sync) {
      await this.sync();
    }

    return permission;
  }

  async setTopic(topic: NotificationTopic, value: boolean): Promise<void> {
    this.update({ topics: { [topic]: value } });
    await this.sync();
  }

  // Serialized so overlapping triggers (toggle, foreground, token refresh) never race on the server.
  sync(): Promise<void> {
    return this.enqueue(() => this.syncNow());
  }

  // Factory reset runs inside the sync queue, so no sync can be mid-flight while storage is wiped or write
  // back afterwards. Resolves once `wipe` is done; the server release and token removal follow in the queue.
  reset(wipe: () => Promise<void>): Promise<void> {
    return new Promise((resolve, reject) => {
      this.enqueue(async () => {
        let identity: DeviceIdentity | undefined;
        let registered = false;

        // Best effort: unreadable push state must not block the wipe.
        try {
          identity = this.repository.getIdentity();
          registered = this.repository.mayBeRegistered();
        }
        catch {
          identity = undefined;
        }

        try {
          await wipe();
        }
        catch (error) {
          // The wallet is kept, and so is its registration.
          reject(error);
          return;
        }

        resolve();

        try {
          if (identity && registered) {
            await this.api.unregister(identity);
          }
        }
        finally {
          await this.messaging.deleteToken().catch(() => undefined);
        }
      }).catch(reject);
    });
  }

  onForegroundMessage(listener: (message: PushMessage) => void): () => void {
    return this.messaging.onForegroundMessage(listener);
  }

  onNotificationOpened(listener: (message: PushMessage) => void): () => void {
    return this.messaging.onNotificationOpened(listener);
  }

  getInitialNotification(): Promise<PushMessage | null> {
    return this.messaging.getInitialNotification();
  }

  // The fingerprint includes the token, so a refreshed token re-registers on its own.
  onTokenRefresh(): () => void {
    return this.messaging.onTokenRefresh(() => {
      this.sync().catch(() => undefined);
    });
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const run = this.syncing.then(task);

    this.syncing = run.catch(() => undefined);
    return run;
  }

  private update(patch: Parameters<NotificationSettingRepository['updateSettings']>[0]): void {
    this.repository.updateSettings(patch);
    this.notify();
  }

  private notify(): void {
    this.listeners.forEach(listener => listener());
  }

  private identity(): DeviceIdentity {
    const existing = this.repository.getIdentity();

    if (existing) {
      return existing;
    }

    const created = createIdentity();

    this.repository.setIdentity(created);
    return created;
  }

  private async syncNow(): Promise<void> {
    await this.retireOtherServer();

    const settings = this.repository.getSettings();
    const permission = await this.messaging.getPermission();
    const active = settings.enabled && permission === NotificationPermission.GRANTED;
    const synced = this.repository.getSyncedFingerprint();

    if (!active) {
      // Nothing was sent, or a previous unregister already went through.
      if (!this.repository.mayBeRegistered()) {
        return;
      }

      // Cleared first: a DELETE the server applied but whose answer was lost must not let a later
      // opt-in skip its PUT as unchanged. mayBeRegistered stays until the DELETE is confirmed.
      this.repository.setSyncedFingerprint(null);
      await this.api.unregister(this.identity());
      this.repository.setMayBeRegistered(false);
      this.notify();
      return;
    }

    try {
      await this.register(settings, synced);
    }
    catch (error) {
      if (!(error instanceof HttpStatusError && error.status === HTTP_CONFLICT)) {
        throw error;
      }

      // Another secret owns the id (e.g. the server lost ours): start over under a new identity.
      this.repository.setIdentity(createIdentity());
      await this.register(settings, null);
    }
  }

  // A registration on another push server (e.g. a QA install updated to RC) cannot be deleted from this build;
  // dropping the FCM token leaves that server nothing to deliver to, even after notifications are turned off here.
  private async retireOtherServer(): Promise<void> {
    if (!this.repository.mayBeRegistered() || this.repository.getRegisteredServer() === pushServer()) {
      return;
    }

    await this.messaging.deleteToken();
    this.repository.setSyncedFingerprint(null);
    this.repository.setMayBeRegistered(false);
    this.notify();
  }

  private async register(settings: NotificationSettings, synced: string | null): Promise<void> {
    const identity = this.identity();
    const registration = await this.buildRegistration(identity, settings);
    const server = pushServer();
    // The server is part of the key, so a build that talks to another push server registers again (and old keys never match).
    const fingerprint = JSON.stringify({ installationId: identity.installationId, server, registration });

    // Turned off while the registration was being built: the sync queued by the switch handles it, with nothing sent.
    if (fingerprint === synced || !this.repository.getSettings().enabled) {
      return;
    }

    this.repository.setMayBeRegistered(true, server);
    // Settings screens show a pending removal from this flag, so they hear when it turns on as well.
    this.notify();
    // Cleared first: the server may apply a PUT whose answer is lost, so going back to the earlier state must be sent too.
    this.repository.setSyncedFingerprint(null);
    await this.api.register(identity, registration);
    this.repository.setSyncedFingerprint(fingerprint);
  }

  private async buildRegistration(identity: DeviceIdentity, settings: NotificationSettings): Promise<DeviceRegistration> {
    const relayTopics = [...new Set(this.relayTopics())].sort().slice(0, MAX_RELAY_TOPICS);

    return {
      token: await this.messaging.getToken(),
      platform: this.messaging.platform,
      subscriptions: settings.enabled ? await this.buildSubscriptions(identity) : [],
      topics: settings.enabled ? enabledTopics(settings.topics, FEATURES.swap) : [],
      ...(relayTopics.length > 0 ? { relayTopics } : {}),
      locale: this.locale(),
    };
  }

  // Watch-only accounts cannot prove ownership, so only key accounts subscribe. While locked, only
  // addresses with a stored proof are sent; the sync on unlock adds the rest.
  private async buildSubscriptions(identity: DeviceIdentity): Promise<DeviceSubscription[]> {
    const network = this.networkService.getCurrentNetwork();

    // The server rejects the whole registration for a chain it does not follow.
    if (!isPushSupportedChain(network.chainId, APP_ENV === 'dev')) {
      return [];
    }

    const hash = secretHash(identity.deviceSecret);
    const subscriptions = new Map<string, DeviceSubscription>();

    for (const account of this.accountService.getAccounts().filter(isKeyAccount)) {
      const address = this.accountService.getAddress(account, network);
      const key = `${network.chainId}:${address}`;

      if (subscriptions.size >= MAX_PUSH_SUBSCRIPTIONS) {
        break;
      }

      if (subscriptions.has(key)) {
        continue;
      }

      let proof = this.repository.getProof(key);

      if (!proof) {
        const message = buildSubscriptionProofMessage({ installationId: identity.installationId, secretHash: hash, chainId: network.chainId, address });

        proof = (await this.signer.sign(account, message)) ?? undefined;

        if (proof) {
          this.repository.setProof(key, proof);
        }
      }

      if (proof) {
        subscriptions.set(key, { chainId: network.chainId, address, ...proof });
      }
    }

    return [...subscriptions.values()].sort((a, b) => a.address.localeCompare(b.address));
  }
}
