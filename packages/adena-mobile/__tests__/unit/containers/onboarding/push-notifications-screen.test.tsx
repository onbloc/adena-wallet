import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import { FEATURES } from '../../../../src/config/features';
import { PushNotificationsScreen } from '../../../../src/containers/onboarding/push-notifications-screen';
import { renderScreen, resetStores } from '../../../helpers/render-screen';
import { createTestContainer } from '../../../helpers/test-container';

describe('PushNotificationsScreen', () => {
  beforeEach(resetStores);
  afterEach(() => jest.restoreAllMocks());

  it('asks for notifications and continues to the protect step', async () => {
    jest.replaceProperty(FEATURES, 'swap', true);
    const env = createTestContainer();
    const setEnabled = jest.spyOn(env.container.notificationService, 'setEnabled');
    const { navigation } = await renderScreen(PushNotificationsScreen, { env });

    expect(screen.getByText('Turn on push notifications')).toBeTruthy();
    expect(screen.getByText('You received GNOT')).toBeTruthy();
    expect(screen.getByText('You swapped GNOT for GNS')).toBeTruthy();
    expect(screen.getByText('Get notified when your transfers, swaps, and approvals complete.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Enable' }));

    expect(setEnabled).toHaveBeenCalledWith(true, { sync: false });
    await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith('ProtectWallet'));
  });

  it('does not mention swaps while the feature is off', async () => {
    jest.replaceProperty(FEATURES, 'swap', false);
    await renderScreen(PushNotificationsScreen);

    expect(screen.getByText('Get notified when your transfers and approvals complete.')).toBeTruthy();
    expect(screen.queryByText(/swap/i)).toBeNull();
  });

  it('leaves notifications off on Skip', async () => {
    const env = createTestContainer();
    const setEnabled = jest.spyOn(env.container.notificationService, 'setEnabled');
    const { navigation } = await renderScreen(PushNotificationsScreen, { env });

    await fireEvent.press(screen.getByTestId('notifications-skip'));

    expect(setEnabled).toHaveBeenCalledWith(false, { sync: false });
    expect(env.container.notificationService.getSettings().enabled).toBe(false);
    expect(navigation.navigate).toHaveBeenCalledWith('ProtectWallet');
  });
});
