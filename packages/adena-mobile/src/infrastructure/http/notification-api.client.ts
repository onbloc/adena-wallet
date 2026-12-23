import { NotificationTopic } from '../../domain/notification';
import { DeviceIdentity } from '../../repositories/notification-setting.repository';
import { HttpClient } from './http-client';

// Proposed contract of the push registration server (REMOTE_RESOURCES.notificationApiBase).

export type PushPlatform = 'ios' | 'android';

export interface DeviceSubscription {
  chainId: string;
  address: string;
  // Proof that this device holds the address key (see buildSubscriptionProofMessage).
  publicKey: string;
  signature: string;
}

export interface DeviceRegistration {
  // FCM registration token.
  token: string;
  platform: PushPlatform;
  // Addresses to watch; the server sends nothing for others.
  subscriptions: DeviceSubscription[];
  // Only these categories are pushed.
  topics: NotificationTopic[];
  // Relay session topics; a request published on one wakes this device. Omitted when empty.
  relayTopics?: string[];
  locale: string;
}

export interface NotificationRegistrationApi {
  // PUT /v1/devices/{installationId}: creates or fully replaces the registration.
  register(identity: DeviceIdentity, registration: DeviceRegistration): Promise<void>;
  // DELETE /v1/devices/{installationId}: stops every push to this install.
  unregister(identity: DeviceIdentity): Promise<void>;
}

// Firebase App Check token; null when this build has no Firebase app.
export type AppCheckTokenSource = () => Promise<string | null>;

export const NO_APP_CHECK: AppCheckTokenSource = async () => null;

export class NotificationApiClient implements NotificationRegistrationApi {
  constructor(private readonly http: HttpClient, private readonly baseUrl: string, private readonly appCheckToken: AppCheckTokenSource = NO_APP_CHECK) {}

  private url(installationId: string): string {
    return `${this.baseUrl.replace(/\/+$/, '')}/v1/devices/${encodeURIComponent(installationId)}`;
  }

  private async headers(identity: DeviceIdentity): Promise<Record<string, string>> {
    const appCheck = await this.appCheckToken();

    return { Authorization: `Bearer ${identity.deviceSecret}`, ...(appCheck ? { 'X-Firebase-AppCheck': appCheck } : {}) };
  }

  async register(identity: DeviceIdentity, registration: DeviceRegistration): Promise<void> {
    await this.http.request(this.url(identity.installationId), { method: 'PUT', body: registration, headers: await this.headers(identity) });
  }

  async unregister(identity: DeviceIdentity): Promise<void> {
    await this.http.request(this.url(identity.installationId), { method: 'DELETE', headers: await this.headers(identity) });
  }
}

// Used while no server is configured: registration is a no-op.
export const NOOP_NOTIFICATION_API: NotificationRegistrationApi = {
  register: async () => undefined,
  unregister: async () => undefined,
};
