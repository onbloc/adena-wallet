import { ripemd160, Secp256k1, Secp256k1Signature, sha256 } from '@cosmjs/crypto';
import { fromBase64, toBech32, toHex } from '@cosmjs/encoding';

import { FEATURES } from '../../../src/config/features';
import { buildSubscriptionProofMessage, NotificationPermission } from '../../../src/domain/notification';
import { HttpStatusError } from '../../../src/infrastructure/http/http-client';
import { DeviceRegistration, NotificationRegistrationApi } from '../../../src/infrastructure/http/notification-api.client';
import { StorageKey } from '../../../src/migration/storage-keys';
import { DeviceIdentity, StorageNotificationSettingRepository } from '../../../src/repositories/notification-setting.repository';
import { NotificationService, PushMessaging } from '../../../src/services/notification.service';
import { KeyringSubscriptionSigner } from '../../../src/services/subscription-signer';
import { readJson, writeJson } from '../../../src/storage/key-value-store';
import { MemoryKeyValueStore } from '../../../src/storage/memory-key-value-store';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

let mockAppEnv: 'dev' | 'prd' = 'dev';

jest.mock('../../../src/config/endpoints', () => {
  const actual = jest.requireActual('../../../src/config/endpoints');

  return {
    ...actual,
    get APP_ENV() {
      return mockAppEnv;
    },
  };
});

const createMessaging = (initial: NotificationPermission = NotificationPermission.NOT_DETERMINED) => {
  let permission = initial;
  let refresh: ((token: string) => void) | undefined;
  const messaging: PushMessaging & { grantOnRequest: NotificationPermission; token: string } = {
    platform: 'android',
    grantOnRequest: NotificationPermission.GRANTED,
    token: 'token-1',
    getPermission: async () => permission,
    requestPermission: async () => {
      permission = messaging.grantOnRequest;
      return permission;
    },
    getToken: async () => messaging.token,
    deleteToken: jest.fn(async () => undefined),
    onTokenRefresh: (listener) => {
      refresh = listener;
      return () => undefined;
    },
    onForegroundMessage: () => () => undefined,
    onNotificationOpened: () => () => undefined,
    getInitialNotification: async () => null,
  };

  return { messaging, setPermission: (next: NotificationPermission) => (permission = next), refresh: (token: string) => refresh?.(token) };
};

const createApi = () => {
  const registrations: { id: string; identity: DeviceIdentity; registration: DeviceRegistration }[] = [];
  const api: NotificationRegistrationApi & { unregister: jest.Mock } = {
    register: jest.fn(async (identity: DeviceIdentity, registration: DeviceRegistration) => {
      registrations.push({ id: identity.installationId, identity, registration });
    }),
    unregister: jest.fn(async () => undefined),
  };

  return { api, registrations };
};

const setup = async (permission?: NotificationPermission, relayTopics: () => string[] = () => []) => {
  const { container } = createTestContainer();

  await container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
  const store = new MemoryKeyValueStore();
  const push = createMessaging(permission);
  const { api, registrations } = createApi();
  const service = new NotificationService(
    new StorageNotificationSettingRepository(store),
    push.messaging,
    api,
    container.accountService,
    container.networkService,
    () => 'en',
    new KeyringSubscriptionSigner(container.keyringSession),
    relayTopics,
  );

  return { container, store, push, api, registrations, service };
};

describe('NotificationService', () => {
  beforeEach(() => {
    jest.replaceProperty(FEATURES, 'swap', true);
  });
  afterEach(() => jest.restoreAllMocks());

  describe('relay topics', () => {
    const TOPIC_A = 'a'.repeat(64);
    const TOPIC_B = 'b'.repeat(64);

    it('registers no connected web app topics while notifications are off', async () => {
      const { service, api } = await setup(NotificationPermission.GRANTED, () => [TOPIC_A]);

      await service.sync();
      expect(api.register).not.toHaveBeenCalled();
    });

    it('drops the topics when notifications are turned off', async () => {
      let topics = [TOPIC_B, TOPIC_A, TOPIC_B];
      const { service, registrations, api } = await setup(NotificationPermission.GRANTED, () => topics);

      await service.setEnabled(true);
      expect(registrations.at(-1)?.registration.relayTopics).toEqual([TOPIC_A, TOPIC_B]);

      await service.setEnabled(false);
      expect(api.unregister).toHaveBeenCalledTimes(1);

      // A session added while off does not register the device again.
      topics = [TOPIC_A, TOPIC_B, 'c'.repeat(64)];
      await service.sync();
      expect(api.register).toHaveBeenCalledTimes(1);
    });

    it('adds the topics to an enabled registration', async () => {
      const { service, registrations } = await setup(undefined, () => [TOPIC_A]);

      await service.setEnabled(true);
      expect(registrations.at(-1)?.registration).toMatchObject({ topics: ['received', 'sent', 'swap'], relayTopics: [TOPIC_A] });
      expect(registrations.at(-1)?.registration.subscriptions).toHaveLength(1);
    });

    it('reports the removal as pending until a failed unregister succeeds on a later sync', async () => {
      const { service, api } = await setup(NotificationPermission.GRANTED, () => [TOPIC_A]);
      const listener = jest.fn();

      await service.setEnabled(true);
      service.subscribe(listener);
      api.unregister.mockRejectedValueOnce(new Error('offline'));

      await expect(service.setEnabled(false)).rejects.toThrow('offline');
      expect(service.getSettings().enabled).toBe(false);
      expect(service.isRemovalPending()).toBe(true);

      listener.mockClear();
      await service.sync();
      expect(api.unregister).toHaveBeenCalledTimes(2);
      expect(service.isRemovalPending()).toBe(false);
      expect(listener).toHaveBeenCalled();
      expect(api.register).toHaveBeenCalledTimes(1);
    });

    it('sends nothing when turned off while the first registration is being built', async () => {
      const { service, push, api } = await setup(NotificationPermission.GRANTED, () => [TOPIC_A]);
      let releaseToken: (token: string) => void = () => undefined;

      push.messaging.getToken = () => new Promise(resolve => (releaseToken = resolve));
      const enabling = service.setEnabled(true);

      await new Promise(resolve => setImmediate(resolve));
      const disabling = service.setEnabled(false);

      releaseToken('token-1');
      await enabling;
      await disabling;

      expect(api.register).not.toHaveBeenCalled();
      expect(api.unregister).not.toHaveBeenCalled();
      expect(service.isRemovalPending()).toBe(false);
    });

    it('keeps the removal pending when turned off during the PUT and the DELETE fails', async () => {
      const { service, api } = await setup(NotificationPermission.GRANTED, () => [TOPIC_A]);
      const listener = jest.fn(() => service.isRemovalPending());
      let finishPut: () => void = () => undefined;

      (api.register as jest.Mock).mockImplementationOnce(() => new Promise<void>(resolve => (finishPut = resolve)));
      api.unregister.mockRejectedValueOnce(new Error('offline'));
      service.subscribe(listener);
      const enabling = service.setEnabled(true);

      await new Promise(resolve => setImmediate(resolve));
      expect(api.register).toHaveBeenCalledTimes(1);
      const disabling = service.setEnabled(false);

      finishPut();
      await enabling;
      await expect(disabling).rejects.toThrow('offline');

      expect(service.isRemovalPending()).toBe(true);
      // The settings screen read the pending state on its last notification.
      expect(listener.mock.results.at(-1)?.value).toBe(true);
    });

    it('registers again when turned back on after a DELETE whose answer was lost', async () => {
      const { service, api } = await setup(NotificationPermission.GRANTED, () => [TOPIC_A]);

      await service.setEnabled(true);
      // The server removed the device, but the client only saw a timeout.
      api.unregister.mockRejectedValueOnce(new Error('timeout'));
      await expect(service.setEnabled(false)).rejects.toThrow('timeout');
      expect(service.isRemovalPending()).toBe(true);

      await service.setEnabled(true);
      expect(api.register).toHaveBeenCalledTimes(2);
      expect(service.isRemovalPending()).toBe(false);
    });

    it('is not pending once turned back on, or when nothing was registered', async () => {
      const { service, api } = await setup(NotificationPermission.GRANTED, () => [TOPIC_A]);

      expect(service.isRemovalPending()).toBe(false);
      await service.setEnabled(true);
      api.unregister.mockRejectedValueOnce(new Error('offline'));
      await expect(service.setEnabled(false)).rejects.toThrow('offline');

      await service.setEnabled(true);
      expect(service.isRemovalPending()).toBe(false);
    });

    it('needs push permission', async () => {
      const { service, api } = await setup(NotificationPermission.DENIED, () => [TOPIC_A]);

      await service.sync();
      expect(api.register).not.toHaveBeenCalled();
    });
  });

  it('starts off and registers nothing', async () => {
    const { service, api } = await setup();

    expect(service.getSettings()).toEqual({ enabled: false, topics: { received: true, sent: true, swap: true } });
    await service.sync();
    expect(api.register).not.toHaveBeenCalled();
    expect(api.unregister).not.toHaveBeenCalled();
  });

  it('asks for permission and registers every account address with a proof and the enabled topics', async () => {
    const { service, registrations, container } = await setup();
    const listener = jest.fn();

    service.subscribe(listener);
    await expect(service.setEnabled(true)).resolves.toBe(NotificationPermission.GRANTED);

    const network = container.networkService.getCurrentNetwork();
    const address = container.accountService.getAddress(container.accountService.getAccounts()[0], network);

    expect(listener).toHaveBeenCalled();
    expect(service.getSettings().enabled).toBe(true);
    expect(registrations).toHaveLength(1);
    expect(registrations[0].registration).toEqual({
      token: 'token-1',
      platform: 'android',
      subscriptions: [{ chainId: network.chainId, address, publicKey: expect.any(String), signature: expect.any(String) }],
      topics: ['received', 'sent', 'swap'],
      locale: 'en',
    });
    expect(registrations[0].identity.installationId).toMatch(/^[0-9a-f]{32}$/);
    expect(registrations[0].identity.deviceSecret).toMatch(/^[0-9a-f]{64}$/);
  });

  it('signs a proof the server can verify against the address', async () => {
    const { service, registrations } = await setup();

    await service.setEnabled(true);
    const { identity, registration: { subscriptions: [subscription] } } = registrations[0];
    const publicKey = fromBase64(subscription.publicKey);
    const message = buildSubscriptionProofMessage({
      installationId: identity.installationId,
      secretHash: toHex(sha256(new TextEncoder().encode(identity.deviceSecret))),
      chainId: subscription.chainId,
      address: subscription.address,
    });
    const signature = Secp256k1Signature.fromFixedLength(fromBase64(subscription.signature));

    expect(toBech32('g', ripemd160(sha256(publicKey)))).toBe(subscription.address);
    expect(Secp256k1.verifySignature(signature, sha256(new TextEncoder().encode(message)), publicKey)).toBe(true);
  });

  it('leaves watch-only accounts out', async () => {
    const { service, registrations, container } = await setup();
    const network = container.networkService.getCurrentNetwork();

    await container.accountService.addWatchAccount('g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5', network);
    await service.setEnabled(true);

    expect(registrations[0].registration.subscriptions.map(item => item.address)).not.toContain('g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5');
    expect(registrations[0].registration.subscriptions).toHaveLength(1);
  });

  it('reuses stored proofs while locked and sends no address without one', async () => {
    const { service, registrations, container, push } = await setup();

    await service.setEnabled(true);
    container.walletService.lock();
    service.onTokenRefresh();
    push.messaging.token = 'token-2';
    push.refresh('token-2');
    await service.sync();

    expect(registrations).toHaveLength(2);
    expect(registrations[1].registration.subscriptions).toEqual(registrations[0].registration.subscriptions);
  });

  it('registers no address while locked before any proof exists', async () => {
    const { service, registrations, container } = await setup();

    container.walletService.lock();
    await service.setEnabled(true);

    expect(registrations[0].registration.subscriptions).toEqual([]);
  });

  it('starts over under a new identity when the server reports the id is taken', async () => {
    const { service, api, registrations } = await setup(NotificationPermission.GRANTED);
    let rejected: DeviceIdentity | undefined;

    (api.register as jest.Mock).mockImplementationOnce(async (identity: DeviceIdentity) => {
      rejected = identity;
      throw new HttpStatusError(409);
    });
    await service.setEnabled(true);

    expect(registrations).toHaveLength(1);
    expect(registrations[0].identity.installationId).not.toBe(rejected?.installationId);
    expect(registrations[0].identity.deviceSecret).not.toBe(rejected?.deviceSecret);
    expect(registrations[0].registration.subscriptions).toHaveLength(1);
  });

  it('saves the choice without registering when asked not to sync', async () => {
    const { service, api } = await setup();

    await expect(service.setEnabled(true, { sync: false })).resolves.toBe(NotificationPermission.GRANTED);
    expect(service.getSettings().enabled).toBe(true);
    expect(api.register).not.toHaveBeenCalled();
  });

  describe('on the prd push server', () => {
    beforeEach(() => {
      mockAppEnv = 'prd';
    });
    afterEach(() => {
      mockAppEnv = 'dev';
    });

    it('registers no address on a chain the push server does not follow', async () => {
      const { service, registrations, container } = await setup();
      const testnet = container.networkService.getNetworks().find(network => network.chainId === 'onyx-1');

      container.networkService.selectNetwork(testnet!.id);
      await service.setEnabled(true);
      expect(registrations).toHaveLength(1);
      expect(registrations[0].registration.subscriptions).toEqual([]);
    });
  });

  describe('in a qa upload (release build on the dev push server)', () => {
    const globals = globalThis as { __DEV__?: boolean };
    const dev = globals.__DEV__;

    beforeEach(() => {
      globals.__DEV__ = false;
    });
    afterEach(() => {
      globals.__DEV__ = dev;
    });

    it('subscribes on the test networks the dev server follows', async () => {
      const { service, registrations, container } = await setup();
      const testnet = container.networkService.getNetworks().find(network => network.chainId === 'onyx-1');

      container.networkService.selectNetwork(testnet!.id);
      await service.setEnabled(true);
      expect(registrations).toHaveLength(1);
      expect(registrations[0].registration.subscriptions.map(subscription => subscription.chainId)).toEqual(['onyx-1']);
    });
  });

  it('stays off when the OS refuses the permission', async () => {
    const { service, push, api } = await setup();

    push.messaging.grantOnRequest = NotificationPermission.DENIED;
    await expect(service.setEnabled(true)).resolves.toBe(NotificationPermission.DENIED);
    expect(service.getSettings().enabled).toBe(false);
    expect(api.register).not.toHaveBeenCalled();
  });

  it('re-registers with the filtered topics and keeps the same installation id', async () => {
    const { service, registrations } = await setup();

    await service.setEnabled(true);
    await service.setTopic('sent', false);

    expect(registrations).toHaveLength(2);
    expect(registrations[1].registration.topics).toEqual(['received', 'swap']);
    expect(registrations[1].id).toBe(registrations[0].id);
  });

  it('drops the swap topic from an existing registration once the feature is off, keeping the stored choice', async () => {
    const { service, registrations } = await setup();

    await service.setEnabled(true);
    jest.replaceProperty(FEATURES, 'swap', false);
    await service.sync();

    expect(registrations.map(({ registration }) => registration.topics)).toEqual([['received', 'sent', 'swap'], ['received', 'sent']]);
    expect(service.getSettings().topics.swap).toBe(true);
  });

  it('skips a sync when nothing changed and re-registers on a token refresh', async () => {
    const { service, registrations, push } = await setup();

    await service.setEnabled(true);
    await service.sync();
    expect(registrations).toHaveLength(1);

    service.onTokenRefresh();
    push.messaging.token = 'token-2';
    push.refresh('token-2');
    await service.sync();
    expect(registrations).toHaveLength(2);
    expect(registrations[1].registration.token).toBe('token-2');
  });

  it('registers again when the same install and token move to another push server', async () => {
    const { service, registrations } = await setup();

    await service.setEnabled(true);
    expect(registrations).toHaveLength(1);

    mockAppEnv = 'prd';

    try {
      await service.sync();
    }
    finally {
      mockAppEnv = 'dev';
    }

    expect(registrations).toHaveLength(2);
    expect(registrations[1].id).toBe(registrations[0].id);
  });

  it('registers again when the stored fingerprint predates the server key', async () => {
    const { service, store, registrations } = await setup();

    await service.setEnabled(true);
    const repository = new StorageNotificationSettingRepository(store);
    const { server, ...legacy } = JSON.parse(repository.getSyncedFingerprint()!);

    expect(server).toBeDefined();
    repository.setSyncedFingerprint(JSON.stringify(legacy));
    await service.sync();
    expect(registrations).toHaveLength(2);
  });

  it('unregisters when turned off or when the OS permission is revoked', async () => {
    const { service, api, push } = await setup();

    await service.setEnabled(true);
    await service.setEnabled(false);
    expect(api.unregister).toHaveBeenCalledTimes(1);

    await service.setEnabled(true);
    push.setPermission(NotificationPermission.DENIED);
    await service.sync();
    expect(api.unregister).toHaveBeenCalledTimes(2);
    // Already unregistered: no repeat call.
    await service.sync();
    expect(api.unregister).toHaveBeenCalledTimes(2);
  });

  it('retries a failed registration on the next sync', async () => {
    const { service, api, registrations } = await setup(NotificationPermission.GRANTED);

    (api.register as jest.Mock).mockRejectedValueOnce(new Error('offline'));
    await expect(service.setEnabled(true)).rejects.toThrow('offline');
    expect(service.getSettings().enabled).toBe(true);

    await service.sync();
    expect(registrations).toHaveLength(1);
  });

  it('releases the registration after a wallet reset and leaves storage empty', async () => {
    const { service, api, push, registrations, store } = await setup();

    await service.setEnabled(true);
    await service.reset(async () => store.clearAll());
    await service.sync();

    expect(api.unregister).toHaveBeenCalledWith(registrations[0].identity);
    expect(push.messaging.deleteToken).toHaveBeenCalled();
    expect(store.getString('notifications')).toBeUndefined();
  });

  it('waits for a first registration still in flight before wiping, then releases it', async () => {
    const { service, api, push, registrations, store } = await setup(NotificationPermission.GRANTED);
    let finish: () => void = () => undefined;
    let sent: () => void = () => undefined;
    const putSent = new Promise<void>((resolve) => {
      sent = resolve;
    });

    (api.register as jest.Mock).mockImplementationOnce(async (identity: DeviceIdentity, registration: DeviceRegistration) => {
      sent();
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      registrations.push({ id: identity.installationId, identity, registration });
    });
    const enabling = service.setEnabled(true);

    await putSent;
    const wipe = jest.fn(async () => store.clearAll());
    const resetting = service.reset(wipe);

    await Promise.resolve();
    expect(wipe).not.toHaveBeenCalled();
    finish();
    await enabling;
    await resetting;
    await service.sync();

    expect(api.unregister).toHaveBeenCalledWith(registrations[0].identity);
    expect(push.messaging.deleteToken).toHaveBeenCalled();
    expect(store.getString('notifications')).toBeUndefined();
  });

  it('drops the token on reset even when the server cannot be reached', async () => {
    const { service, api, push, store } = await setup();

    await service.setEnabled(true);
    api.unregister.mockRejectedValueOnce(new Error('offline'));

    await service.reset(async () => store.clearAll());
    await service.sync();
    expect(push.messaging.deleteToken).toHaveBeenCalled();
  });

  it('keeps the registration when the reset fails', async () => {
    const { service, api, push } = await setup();

    await service.setEnabled(true);
    await expect(service.reset(async () => {
      throw new Error('Keychain locked');
    })).rejects.toThrow('Keychain locked');
    await service.sync();

    expect(api.unregister).not.toHaveBeenCalled();
    expect(push.messaging.deleteToken).not.toHaveBeenCalled();
    expect(service.getSettings().enabled).toBe(true);
  });

  it('still wipes and settles when the push state cannot be read', async () => {
    const { service, api, push, store } = await setup();

    await service.setEnabled(true);
    jest.spyOn(store, 'getString').mockImplementation(() => {
      throw new Error('Storage unreadable');
    });
    const wipe = jest.fn(async () => undefined);

    await expect(service.reset(wipe)).resolves.toBeUndefined();
    await service.sync().catch(() => undefined);
    expect(wipe).toHaveBeenCalledTimes(1);
    expect(api.unregister).not.toHaveBeenCalled();
    expect(push.messaging.deleteToken).toHaveBeenCalled();
  });

  it('does not call the server on reset when the device was never registered', async () => {
    const { service, api, push, store } = await setup();

    await service.reset(async () => store.clearAll());
    await service.sync();
    expect(api.unregister).not.toHaveBeenCalled();
    expect(push.messaging.deleteToken).toHaveBeenCalled();
  });

  it('unregisters when turned off after a registration whose response was lost', async () => {
    const { service, api } = await setup();

    (api.register as jest.Mock).mockRejectedValueOnce(new Error('timeout'));
    await expect(service.setEnabled(true)).rejects.toThrow('timeout');

    await service.setEnabled(false);
    expect(api.unregister).toHaveBeenCalledTimes(1);
    await service.sync();
    expect(api.unregister).toHaveBeenCalledTimes(1);
  });

  it('registers the earlier state again after an update whose response was lost', async () => {
    const { service, api, registrations } = await setup();

    await service.setEnabled(true);
    const initial = registrations[0].registration;

    (api.register as jest.Mock).mockRejectedValueOnce(new Error('timeout'));
    await expect(service.setTopic('sent', !initial.topics.includes('sent'))).rejects.toThrow('timeout');
    await service.setTopic('sent', initial.topics.includes('sent'));

    expect(api.register).toHaveBeenCalledTimes(3);
    expect(registrations[registrations.length - 1].registration).toEqual(initial);
    await service.sync();
    expect(api.register).toHaveBeenCalledTimes(3);
  });

  it('still unregisters after a token refresh whose re-registration failed', async () => {
    const { service, api, push } = await setup();

    await service.setEnabled(true);
    service.onTokenRefresh();
    push.messaging.token = 'token-2';
    (api.register as jest.Mock).mockRejectedValueOnce(new Error('offline'));
    push.refresh('token-2');
    await service.sync().catch(() => undefined);

    await service.setEnabled(false);
    expect(api.unregister).toHaveBeenCalledTimes(1);
  });
});

describe('NotificationService after an update to a build on another push server', () => {
  // FCM issues a new token once the old one is deleted.
  const rotateOnDelete = (push: Awaited<ReturnType<typeof setup>>['push']) => {
    push.messaging.deleteToken = jest.fn(async () => {
      push.messaging.token = `${push.messaging.token}-next`;
    });
    return push.messaging.deleteToken as jest.Mock;
  };
  const onPrd = async (run: () => Promise<unknown>) => {
    mockAppEnv = 'prd';

    try {
      await run();
    }
    finally {
      mockAppEnv = 'dev';
    }
  };

  it('drops the token the old server holds before registering on the new one', async () => {
    const { service, push, api, registrations } = await setup();
    const deleteToken = rotateOnDelete(push);

    await service.setEnabled(true);
    await onPrd(() => service.sync());

    expect(deleteToken).toHaveBeenCalledTimes(1);
    expect(deleteToken.mock.invocationCallOrder[0]).toBeLessThan((api.register as jest.Mock).mock.invocationCallOrder[1]);
    expect(registrations.map(item => item.registration.token)).toEqual(['token-1', 'token-1-next']);

    // Turning off on the new build removes the only registration that still has a live token.
    await onPrd(() => service.setEnabled(false));
    expect(api.unregister).toHaveBeenCalledTimes(1);
    expect(deleteToken).toHaveBeenCalledTimes(1);
  });

  it('drops the old token when notifications are turned off before any sync on the new build', async () => {
    const { service, push, api, registrations } = await setup();
    const deleteToken = rotateOnDelete(push);

    await service.setEnabled(true);
    await onPrd(() => service.setEnabled(false));

    expect(deleteToken).toHaveBeenCalledTimes(1);
    expect(api.unregister).not.toHaveBeenCalled();
    expect(registrations).toHaveLength(1);
  });

  it('treats a registration saved without its server as one on another server', async () => {
    const { service, store, push, registrations } = await setup();
    const deleteToken = rotateOnDelete(push);

    await service.setEnabled(true);
    const { registeredServer, ...legacy } = readJson<Record<string, unknown>>(store, StorageKey.NOTIFICATIONS)!;

    expect(registeredServer).toBeDefined();
    writeJson(store, StorageKey.NOTIFICATIONS, legacy);
    await service.sync();

    expect(deleteToken).toHaveBeenCalledTimes(1);
    expect(registrations).toHaveLength(2);
  });

  it('keeps the token while the server stays the same', async () => {
    const { service, push } = await setup();
    const deleteToken = rotateOnDelete(push);

    await service.setEnabled(true);
    await service.setTopic('sent', false);
    await service.setEnabled(false);

    expect(deleteToken).not.toHaveBeenCalled();
  });
});

describe('StorageNotificationSettingRepository', () => {
  it('falls back to defaults for corrupt or unknown values', () => {
    const store = new MemoryKeyValueStore();

    store.setString('notifications', JSON.stringify({ settings: { enabled: 'yes', topics: { received: false, sent: 1, bogus: true } } }));
    expect(new StorageNotificationSettingRepository(store).getSettings()).toEqual({
      enabled: false,
      topics: { received: false, sent: true, swap: true },
    });
  });
});
