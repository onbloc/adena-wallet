import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import { FEATURES } from '../../../../src/config/features';
import { NotificationSettingsScreen } from '../../../../src/containers/main/notification-settings-screen';
import { NotificationPermission } from '../../../../src/domain/notification';
import { NOOP_NOTIFICATION_API } from '../../../../src/infrastructure/http/notification-api.client';
import { StorageNotificationSettingRepository } from '../../../../src/repositories/notification-setting.repository';
import { NotificationService, UNAVAILABLE_PUSH_MESSAGING } from '../../../../src/services/notification.service';
import { MemoryKeyValueStore } from '../../../../src/storage/memory-key-value-store';
import { renderScreen, resetStores } from '../../../helpers/render-screen';
import { createTestContainer } from '../../../helpers/test-container';

const isOn = (name: string): boolean | undefined => screen.getByRole('switch', { name }).props.accessibilityState?.checked;

const createEnv = (granted: boolean) => {
  const env = createTestContainer();

  env.container.notificationService = new NotificationService(
    new StorageNotificationSettingRepository(new MemoryKeyValueStore()),
    {
      ...UNAVAILABLE_PUSH_MESSAGING,
      getPermission: async () => (granted ? NotificationPermission.GRANTED : NotificationPermission.DENIED),
      requestPermission: async () => (granted ? NotificationPermission.GRANTED : NotificationPermission.DENIED),
      getToken: async () => 'token',
    },
    NOOP_NOTIFICATION_API,
    env.container.accountService,
    env.container.networkService,
  );
  return env;
};

describe('NotificationSettingsScreen', () => {
  beforeEach(resetStores);
  afterEach(() => jest.restoreAllMocks());

  it('lists the Swaps category only while the swap feature is on', async () => {
    jest.replaceProperty(FEATURES, 'swap', true);
    const { unmount } = await renderScreen(NotificationSettingsScreen, { env: createEnv(true) });

    expect(screen.getByRole('switch', { name: 'Swaps' })).toBeTruthy();
    await unmount();

    jest.replaceProperty(FEATURES, 'swap', false);
    await renderScreen(NotificationSettingsScreen, { env: createEnv(true) });
    expect(screen.getByRole('switch', { name: 'Sent' })).toBeTruthy();
    expect(screen.queryByRole('switch', { name: 'Swaps' })).toBeNull();
  });

  it('turns notifications on and filters a topic', async () => {
    const env = createEnv(true);
    const { notificationService } = env.container;
    const { navigation } = await renderScreen(NotificationSettingsScreen, { env });

    expect(isOn('Allow notifications')).toBe(false);
    await fireEvent.press(screen.getByRole('switch', { name: 'Allow notifications' }));
    await waitFor(() => expect(isOn('Allow notifications')).toBe(true));

    await fireEvent.press(screen.getByRole('switch', { name: 'Sent' }));
    await waitFor(() => expect(notificationService.getSettings().topics).toEqual({ received: true, sent: false, swap: true }));
    expect(isOn('Sent')).toBe(false);

    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('keeps notifications off and points to the system settings when the OS refuses', async () => {
    const env = createEnv(false);

    await renderScreen(NotificationSettingsScreen, { env });
    await fireEvent.press(screen.getByRole('switch', { name: 'Allow notifications' }));

    expect(await screen.findByText('Notifications are turned off for Adena')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open settings' })).toBeTruthy();
    expect(env.container.notificationService.getSettings().enabled).toBe(false);
  });

  it('shows the removal as pending until the server confirms it', async () => {
    const env = createEnv(true);
    const unregister = jest.fn<Promise<void>, []>().mockRejectedValueOnce(new Error('offline'));

    env.container.notificationService = new NotificationService(
      new StorageNotificationSettingRepository(new MemoryKeyValueStore()),
      {
        ...UNAVAILABLE_PUSH_MESSAGING,
        getPermission: async () => NotificationPermission.GRANTED,
        requestPermission: async () => NotificationPermission.GRANTED,
        getToken: async () => 'token',
      },
      { register: async () => undefined, unregister },
      env.container.accountService,
      env.container.networkService,
    );
    const { notificationService } = env.container;

    await notificationService.setEnabled(true);
    await renderScreen(NotificationSettingsScreen, { env });
    await fireEvent.press(screen.getByRole('switch', { name: 'Allow notifications' }));

    expect(await screen.findByText('Notifications are still being turned off')).toBeTruthy();
    expect(isOn('Allow notifications')).toBe(false);

    await notificationService.sync();
    await waitFor(() => expect(screen.queryByText('Notifications are still being turned off')).toBeNull());
  });

  it('explains when this build has no push provider', async () => {
    await renderScreen(NotificationSettingsScreen);

    expect(await screen.findByText('Notifications are unavailable')).toBeTruthy();
  });
});
