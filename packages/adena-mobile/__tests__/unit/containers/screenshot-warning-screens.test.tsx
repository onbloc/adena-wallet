import { act, fireEvent, screen } from '@testing-library/react-native';
import React, { ComponentType } from 'react';

import { ScreenshotWarningHost } from '../../../src/app/screenshot-warning-host';
import { ImportAccountScreen } from '../../../src/containers/main/import-account-screen';
import { RecoveryPhraseScreen } from '../../../src/containers/main/recovery-phrase-screen';
import { BackupPhraseScreen } from '../../../src/containers/onboarding/backup-phrase-screen';
import { ImportWalletScreen } from '../../../src/containers/onboarding/import-wallet-screen';
import { RestoreBackupScreen } from '../../../src/containers/onboarding/restore-backup-screen';
import { VerifyPhraseScreen } from '../../../src/containers/onboarding/verify-phrase-screen';
import NativeAdenaScreenshot from '../../../src/native/NativeAdenaScreenshot';
import { useOnboardingStore } from '../../../src/stores/onboarding.store';
import { renderScreen, resetStores, setupWallet } from '../../helpers/render-screen';
import { TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

jest.mock('../../../src/native/NativeAdenaScreenshot', () => ({
  __esModule: true,
  default: jest.requireActual<typeof import('../../helpers/fake-screenshot')>('../../helpers/fake-screenshot').fakeScreenshot(),
}));

const native = NativeAdenaScreenshot as unknown as ReturnType<typeof import('../../helpers/fake-screenshot').fakeScreenshot>;

// The host sits beside the screen, as it does in the app shell.
const renderWithHost = (Screen: ComponentType<object>, options?: Parameters<typeof renderScreen>[1]) =>
  renderScreen((props: object) => (
    <>
      <Screen {...props} />
      <ScreenshotWarningHost />
    </>
  ), options);

const takeScreenshot = () => act(async () => native.take());
const warning = () => screen.queryByText('Screenshot taken');

describe('screenshot warning on screens with a secret', () => {
  const realNow = Date.now.bind(Date);
  let offset = 0;

  afterEach(() => jest.restoreAllMocks());

  beforeEach(() => {
    // Each case starts well past the exposure of the one before.
    offset += 60_000;
    jest.spyOn(Date, 'now').mockImplementation(() => realNow() + offset);
    resetStores();
    native.listeners.clear();
  });

  it('warns on the revealed recovery phrase and its verification, not before', async () => {
    const { env, account } = await setupWallet();

    await renderWithHost(RecoveryPhraseScreen as ComponentType<object>, { env, params: { keyringId: account.keyringId, backup: true } });
    await takeScreenshot();
    expect(warning()).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Reveal' }));
    await fireEvent.changeText(screen.getByLabelText('Password'), TEST_PASSWORD);
    await fireEvent.press(screen.getByRole('button', { name: 'Reveal phrase' }));
    await screen.findByText('about');
    await takeScreenshot();
    expect(warning()).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'OK' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    await takeScreenshot();
    expect(warning()).toBeTruthy();
  });

  it('warns on the new phrase once it is revealed', async () => {
    useOnboardingStore.setState({ mnemonic: TEST_MNEMONIC });
    await renderWithHost(BackupPhraseScreen as ComponentType<object>);
    await takeScreenshot();
    expect(warning()).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Reveal' }));
    await takeScreenshot();

    expect(warning()).toBeTruthy();
  });

  it('warns on the phrase verification', async () => {
    useOnboardingStore.setState({ mnemonic: TEST_MNEMONIC });
    await renderWithHost(VerifyPhraseScreen as ComponentType<object>);

    await takeScreenshot();

    expect(warning()).toBeTruthy();
  });

  it.each([
    ['wallet import', ImportWalletScreen, 'Recovery phrase'],
    ['account import', ImportAccountScreen, 'Recovery phrase'],
  ])('warns on %s once something is typed', async (_name, Screen, label) => {
    await renderWithHost(Screen as ComponentType<object>);
    await takeScreenshot();
    expect(warning()).toBeNull();

    await fireEvent.changeText(screen.getByLabelText(label), TEST_MNEMONIC);
    await takeScreenshot();

    expect(warning()).toBeTruthy();
  });

  it('warns on the phrase typed while restoring', async () => {
    await renderWithHost(RestoreBackupScreen as ComponentType<object>);
    const input = await screen.findByTestId('restore-phrase-input');

    await takeScreenshot();
    expect(warning()).toBeNull();

    await fireEvent.changeText(input, TEST_MNEMONIC);
    await takeScreenshot();

    expect(warning()).toBeTruthy();
  });
});
