import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';

import { RecoveryPhraseScreen } from '../../../src/containers/main/recovery-phrase-screen';
import { renderScreen, resetStores, setupWallet } from '../../helpers/render-screen';
import { TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

describe('RecoveryPhraseScreen', () => {
  beforeEach(resetStores);

  it('reveals the phrase with the right password and forgets it on blur', async () => {
    const { env, account } = await setupWallet();
    const { navigation } = await renderScreen(RecoveryPhraseScreen, { env, params: { keyringId: account.keyringId } });

    expect(screen.queryByText('about')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Reveal' }));
    await fireEvent.press(screen.getByRole('button', { name: 'View' }));
    const input = screen.getByLabelText('Password');

    await fireEvent.changeText(input, 'wrong password');
    await fireEvent.press(screen.getByRole('button', { name: 'Reveal phrase' }));
    expect(await screen.findByText('Incorrect password.')).toBeTruthy();

    await fireEvent.changeText(screen.getByLabelText('Password'), TEST_PASSWORD);
    expect(screen.queryByText('Incorrect password.')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Reveal phrase' }));

    expect(await screen.findByText('about')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reveal' })).toBeNull();

    await act(() => navigation.emit('blur'));
    expect(screen.queryByText('about')).toBeNull();
    // Revealing again asks for the password from an empty field.
    await fireEvent.press(screen.getByRole('button', { name: 'Reveal' }));
    await fireEvent.press(screen.getByRole('button', { name: 'View' }));
    expect(screen.getByLabelText('Password').props.value).toBe('');

    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('clears the backup reminder of this keyring once the phrase was shown', async () => {
    const { env, account } = await setupWallet();

    env.container.backupReminder.require(account.keyringId);
    await renderScreen(RecoveryPhraseScreen, { env, params: { keyringId: account.keyringId } });
    await fireEvent.press(screen.getByRole('button', { name: 'Reveal' }));
    await fireEvent.press(screen.getByRole('button', { name: 'View' }));
    await fireEvent.changeText(screen.getByLabelText('Password'), 'wrong password');
    await fireEvent.press(screen.getByRole('button', { name: 'Reveal phrase' }));
    await screen.findByText('Incorrect password.');
    expect(env.container.backupReminder.getKeyringId()).toBe(account.keyringId);

    await fireEvent.changeText(screen.getByLabelText('Password'), TEST_PASSWORD);
    await fireEvent.press(screen.getByRole('button', { name: 'Reveal phrase' }));
    await screen.findByText('about');
    expect(env.container.backupReminder.getKeyringId()).toBeNull();
  });

  it('shows other failures as they are', async () => {
    const { env } = await setupWallet();

    await renderScreen(RecoveryPhraseScreen, { env, params: { keyringId: 'missing' } });
    jest.spyOn(env.container.walletService, 'revealMnemonic').mockRejectedValueOnce(new Error('Keyring not found'));
    await fireEvent.press(screen.getByRole('button', { name: 'Reveal' }));
    await fireEvent.press(screen.getByRole('button', { name: 'View' }));
    await fireEvent.changeText(screen.getByLabelText('Password'), TEST_PASSWORD);
    await fireEvent.press(screen.getByRole('button', { name: 'Reveal phrase' }));

    expect(await screen.findByText('Keyring not found')).toBeTruthy();
  });

  it('asks to view the phrase in private when opened, and stays hidden when closed', async () => {
    const { env, account } = await setupWallet();

    await renderScreen(RecoveryPhraseScreen, { env, params: { keyringId: account.keyringId } });
    expect(screen.getByText('View this in a private place')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('recovery-privacy-close'));
    expect(screen.queryByText('View this in a private place')).toBeNull();
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
  });

  it('verifies the phrase in the backup flow before the reminder goes', async () => {
    jest.useFakeTimers();
    const { env, account } = await setupWallet();
    const words = TEST_MNEMONIC.split(' ');

    env.container.backupReminder.require(account.keyringId);
    const { navigation } = await renderScreen(RecoveryPhraseScreen, { env, params: { keyringId: account.keyringId, backup: true } });

    // The notes were read on the previous step, so the password comes straight away.
    expect(screen.queryByText('View this in a private place')).toBeNull();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Reveal' }));
    await fireEvent.changeText(screen.getByLabelText('Password'), TEST_PASSWORD);
    await fireEvent.press(screen.getByRole('button', { name: 'Reveal phrase' }));
    await waitFor(() => expect(screen.getByTestId('mnemonic-word-1')).toBeTruthy());
    // Seeing the words is not enough in this flow.
    expect(env.container.backupReminder.getKeyringId()).toBe(account.keyringId);

    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByText('Let’s confirm you got it right')).toBeTruthy();
    // Back returns to the phrase instead of leaving.
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('Write down your recovery phrase')).toBeTruthy();
    expect(navigation.goBack).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));

    // Repeated words have a chip each; the next unused one is picked.
    for (const word of words) {
      const chip = screen.getAllByTestId(/^verify-chip-/).find(node => !node.props.accessibilityState?.disabled && within(node).queryByText(word, { exact: true }));

      await fireEvent.press(chip!);
    }

    await fireEvent.press(screen.getByTestId('verify-phrase-continue'));
    await fireEvent.press(screen.getByRole('checkbox'));
    await fireEvent.press(screen.getByTestId('verify-finish-continue'));
    await act(() => jest.advanceTimersByTime(1000));

    expect(env.container.backupReminder.getKeyringId()).toBeNull();
    expect(navigation.popTo).toHaveBeenCalledWith('Main');
    jest.useRealTimers();
  });
});
