import { act, fireEvent, screen } from '@testing-library/react-native';

import { SHEET_EXIT_MS } from '../../../../src/components/molecules';
import { BackupMethodScreen } from '../../../../src/containers/main/backup-method-screen';
import { renderScreen, resetStores } from '../../../helpers/render-screen';
import { createTestContainer } from '../../../helpers/test-container';

describe('BackupMethodScreen (Home backup)', () => {
  beforeEach(resetStores);

  afterEach(() => jest.useRealTimers());

  it('offers the cloud backup and the manual backup, without Skip', async () => {
    const { navigation } = await renderScreen(BackupMethodScreen, { params: { keyringId: 'k1' } });

    expect(screen.getByText('Choose your backup method')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
    expect(screen.getByText(/^Record your 24 secret words/)).toBeTruthy();
    await fireEvent.press(await screen.findByRole('button', { name: /Set a recovery password/ }));
    expect(navigation.navigate).toHaveBeenLastCalledWith('CloudBackup', { start: true });
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('shows the important notes, then the phrase in the backup flow', async () => {
    jest.useFakeTimers();
    const { navigation } = await renderScreen(BackupMethodScreen, { params: { keyringId: 'k1' } });

    await fireEvent.press(screen.getByRole('button', { name: /Write down recovery phrase/ }));
    expect(screen.getByText('Some important things to know')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('backup-notice-continue'));
    await act(() => jest.advanceTimersByTime(SHEET_EXIT_MS));
    expect(navigation.navigate).toHaveBeenCalledWith('RecoveryPhrase', { keyringId: 'k1', backup: true });
  });

  it('hides the cloud option without a provider', async () => {
    const env = createTestContainer({ cloudBackup: { available: false } });

    await renderScreen(BackupMethodScreen, { env, params: { keyringId: 'k1' } });
    await act(async () => undefined);
    expect(screen.queryByRole('button', { name: /Set a recovery password/ })).toBeNull();
  });
});
