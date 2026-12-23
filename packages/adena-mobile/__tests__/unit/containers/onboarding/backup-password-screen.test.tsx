import { act, fireEvent, screen } from '@testing-library/react-native';

import { SHEET_EXIT_MS } from '../../../../src/components/molecules';
import { BackupPasswordScreen } from '../../../../src/containers/onboarding/backup-password-screen';
import { useOnboardingStore } from '../../../../src/stores/onboarding.store';
import { renderScreen, resetStores } from '../../../helpers/render-screen';

const STRONG = 'violet orbit lantern 42';

const fill = async (password: string, confirm: string): Promise<void> => {
  await fireEvent.changeText(screen.getByTestId('backup-password-input'), password);
  await fireEvent.press(screen.getByTestId('backup-password-submit'));

  if (screen.queryByTestId('backup-password-confirm')) {
    await fireEvent.changeText(screen.getByTestId('backup-password-confirm'), confirm);
    await fireEvent.press(screen.getByTestId('backup-password-submit'));
  }
};

describe('BackupPasswordScreen', () => {
  beforeEach(resetStores);

  it('rejects a weak or mismatched password and keeps nothing', async () => {
    const { navigation } = await renderScreen(BackupPasswordScreen);

    await fill('short', 'short');
    expect(screen.getByText('Backup password must be 12~256 characters')).toBeTruthy();

    expect(screen.queryByTestId('backup-password-confirm')).toBeNull();
    await fill(STRONG, `${STRONG}x`);
    expect(screen.getByText('Passwords do not match')).toBeTruthy();

    // Back from the confirm step returns to the password instead of leaving.
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.goBack).not.toHaveBeenCalled();
    expect(screen.getByTestId('backup-password-input')).toBeTruthy();
    expect(navigation.navigate).not.toHaveBeenCalled();
    expect(useOnboardingStore.getState().backupPassword).toBeNull();
  });

  it('labels the strength and keeps an accepted password for after the wallet is created', async () => {
    const { navigation } = await renderScreen(BackupPasswordScreen);

    expect(screen.getByText('Create your recovery password')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('backup-password-input'), STRONG);
    expect(screen.getByText(/^This is a (good|strong) password$/)).toBeTruthy();

    await fill(STRONG, STRONG);
    expect(screen.getByText('Confirm your backup password')).toBeTruthy();
    // The password is kept only after the user acknowledges it cannot be reset.
    expect(screen.getByText('Save this password')).toBeTruthy();
    expect(useOnboardingStore.getState().backupPassword).toBeNull();
    expect(screen.getByTestId('save-password-continue')).toBeDisabled();

    jest.useFakeTimers();
    await fireEvent.press(screen.getByRole('checkbox'));
    await fireEvent.press(screen.getByTestId('save-password-continue'));
    await act(() => jest.advanceTimersByTime(SHEET_EXIT_MS));
    jest.useRealTimers();

    expect(useOnboardingStore.getState().backupPassword).toBe(STRONG);
    expect(navigation.navigate).toHaveBeenCalledWith('PushNotifications');
  });

  it('stays on the confirmation when the save reminder is closed', async () => {
    const { navigation } = await renderScreen(BackupPasswordScreen);

    await fill(STRONG, STRONG);
    jest.useFakeTimers();
    await fireEvent.press(screen.getByTestId('save-password-back'));
    await act(() => jest.advanceTimersByTime(SHEET_EXIT_MS));
    jest.useRealTimers();

    expect(screen.queryByText('Save this password')).toBeNull();
    expect(screen.getByTestId('backup-password-confirm')).toBeTruthy();
    expect(useOnboardingStore.getState().backupPassword).toBeNull();
    expect(navigation.navigate).not.toHaveBeenCalled();
  });
});
