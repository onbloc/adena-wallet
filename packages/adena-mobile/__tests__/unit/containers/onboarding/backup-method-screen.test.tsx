import { act, fireEvent, screen } from '@testing-library/react-native';

import { BackupMethodScreen } from '../../../../src/containers/onboarding/backup-method-screen';
import { useOnboardingStore } from '../../../../src/stores/onboarding.store';
import { renderScreen, resetStores } from '../../../helpers/render-screen';
import { createTestContainer } from '../../../helpers/test-container';

describe('BackupMethodScreen', () => {
  beforeEach(resetStores);

  it('routes each backup choice', async () => {
    const { navigation } = await renderScreen(BackupMethodScreen);

    await fireEvent.press(await screen.findByRole('button', { name: /Set a recovery password/ }));
    expect(navigation.navigate).toHaveBeenLastCalledWith('BackupPassword');
    await fireEvent.press(screen.getByRole('button', { name: 'Skip' }));
    expect(navigation.navigate).toHaveBeenLastCalledWith('PushNotifications');
  });

  it('offers only the cloud backup for an imported phrase', async () => {
    const { navigation } = await renderScreen(BackupMethodScreen, { params: { imported: true } });

    expect(screen.getByText('Back up your wallet')).toBeTruthy();
    await fireEvent.press(await screen.findByRole('button', { name: /Set a recovery password/ }));
    expect(navigation.navigate).toHaveBeenLastCalledWith('BackupPassword');
    expect(screen.queryByRole('button', { name: /Write down recovery phrase/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'What’s a recovery phrase?' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Skip' }));
    expect(navigation.navigate).toHaveBeenLastCalledWith('PushNotifications');
  });

  it('shows the important notes before the manual backup', async () => {
    jest.useFakeTimers();
    const { navigation } = await renderScreen(BackupMethodScreen);

    await fireEvent.press(screen.getByRole('button', { name: /Write down recovery phrase/ }));
    expect(screen.getByText('Some important things to know')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('backup-notice-back'));
    expect(screen.queryByText('Some important things to know')).toBeNull();
    expect(navigation.navigate).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole('button', { name: /Write down recovery phrase/ }));
    await fireEvent.press(screen.getByTestId('backup-notice-continue'));
    await act(async () => jest.runOnlyPendingTimers());
    expect(navigation.navigate).toHaveBeenLastCalledWith('BackupPhrase');
    jest.useRealTimers();
  });

  it('drops a backup password chosen before', async () => {
    useOnboardingStore.setState({ backupPassword: 'violet orbit lantern 42' });
    await renderScreen(BackupMethodScreen);

    expect(useOnboardingStore.getState().backupPassword).toBeNull();
  });

  it('hides the cloud option without a usable cloud', async () => {
    const env = createTestContainer({ cloudBackup: { available: false } });

    await renderScreen(BackupMethodScreen, { env });
    await act(async () => undefined);

    expect(screen.getByTestId('backup-method-manual')).toBeTruthy();
    expect(screen.queryByTestId('backup-method-cloud')).toBeNull();
  });

  it('explains what a recovery phrase is', async () => {
    await renderScreen(BackupMethodScreen);

    await fireEvent.press(screen.getByRole('button', { name: 'What’s a recovery phrase?' }));
    expect(screen.getByRole('button', { name: 'Got it' })).toBeTruthy();
  });
});
