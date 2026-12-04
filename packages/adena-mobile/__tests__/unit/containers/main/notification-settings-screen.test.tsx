import { act, fireEvent, screen } from '@testing-library/react-native';

import { NotificationSettingsScreen } from '../../../../src/containers/main/notification-settings-screen';
import { allNotifications } from '../../../../src/domain/preferences';
import { renderScreen, resetStores } from '../../../helpers/render-screen';
import { createTestContainer } from '../../../helpers/test-container';

const isOn = (name: string): boolean | undefined => screen.getByRole('switch', { name }).props.accessibilityState?.checked;

describe('NotificationSettingsScreen', () => {
  beforeEach(resetStores);

  it('shows the stored topics and saves each toggle', async () => {
    const env = createTestContainer();

    env.container.preferenceService.update({ ...allNotifications(false), notifySecurityAlerts: true });
    const { navigation } = await renderScreen(NotificationSettingsScreen, { env });

    expect(isOn('Transactions')).toBe(false);
    expect(isOn('dApp requests')).toBe(false);
    expect(isOn('Security alerts')).toBe(true);

    await fireEvent.press(screen.getByRole('switch', { name: 'Transactions' }));
    expect(env.container.preferenceService.get().notifyTransactions).toBe(true);
    expect(isOn('Transactions')).toBe(true);

    // Changes made elsewhere (e.g. onboarding) show up live.
    await act(async () => void env.container.preferenceService.update({ notifySecurityAlerts: false }));
    expect(isOn('Security alerts')).toBe(false);

    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.goBack).toHaveBeenCalled();
  });
});
