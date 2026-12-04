import { fireEvent, screen } from '@testing-library/react-native';

import { PushNotificationsScreen } from '../../../../src/containers/onboarding/push-notifications-screen';
import { renderScreen, resetStores } from '../../../helpers/render-screen';
import { createTestContainer } from '../../../helpers/test-container';

describe('PushNotificationsScreen', () => {
  beforeEach(resetStores);

  it('turns every topic on and continues to the protect step', async () => {
    const env = createTestContainer();
    const { navigation } = await renderScreen(PushNotificationsScreen, { env });

    expect(screen.getByText('Turn on push notifications')).toBeTruthy();
    expect(screen.getByText('You received 100 GNOT')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Enable' }));

    expect(env.container.preferenceService.get()).toMatchObject({ notifyTransactions: true, notifyDappRequests: true, notifySecurityAlerts: true });
    expect(navigation.navigate).toHaveBeenCalledWith('ProtectWallet');
  });

  it('turns every topic off on Skip', async () => {
    const env = createTestContainer();

    env.container.preferenceService.update({ notifyTransactions: true });
    const { navigation } = await renderScreen(PushNotificationsScreen, { env });

    await fireEvent.press(screen.getByTestId('notifications-skip'));

    expect(env.container.preferenceService.get()).toMatchObject({ notifyTransactions: false, notifyDappRequests: false, notifySecurityAlerts: false });
    expect(navigation.navigate).toHaveBeenCalledWith('ProtectWallet');
  });
});
