import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ComponentType } from 'react';

import { ImportAccountScreen } from '../../../src/containers/main/import-account-screen';
import { RecoveryPhraseScreen } from '../../../src/containers/main/recovery-phrase-screen';
import { BackupPhraseScreen } from '../../../src/containers/onboarding/backup-phrase-screen';
import { ImportWalletScreen } from '../../../src/containers/onboarding/import-wallet-screen';
import { RestoreBackupScreen } from '../../../src/containers/onboarding/restore-backup-screen';
import { VerifyPhraseScreen } from '../../../src/containers/onboarding/verify-phrase-screen';
import NativeAdenaScreenshot from '../../../src/native/NativeAdenaScreenshot';
import { useOnboardingStore } from '../../../src/stores/onboarding.store';
import { useToastStore } from '../../../src/stores/toast.store';
import { renderScreen, resetStores, setupWallet } from '../../helpers/render-screen';
import { TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

jest.mock('../../../src/native/NativeAdenaScreenshot', () => ({
  __esModule: true,
  default: jest.requireActual<typeof import('../../helpers/fake-screenshot')>('../../helpers/fake-screenshot').fakeScreenshot(),
}));

const native = NativeAdenaScreenshot as unknown as ReturnType<typeof import('../../helpers/fake-screenshot').fakeScreenshot>;

const OTHER_MNEMONIC = 'legal winner thank year wave sausage worth useful legal winner thank yellow';

const takeScreenshot = () => act(async () => native.take());
const warning = () => screen.queryByText('Screenshot taken');

describe('screenshot warning on screens with a secret', () => {
  beforeEach(() => {
    resetStores();
    native.listeners.clear();
  });

  it('warns on the revealed recovery phrase and its verification, not before', async () => {
    const { env, account } = await setupWallet();

    await renderScreen(RecoveryPhraseScreen, { env, params: { keyringId: account.keyringId, backup: true } });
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
    await renderScreen(BackupPhraseScreen);
    await takeScreenshot();
    expect(warning()).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Reveal' }));
    await takeScreenshot();

    expect(warning()).toBeTruthy();
  });

  it('warns on the phrase verification', async () => {
    useOnboardingStore.setState({ mnemonic: TEST_MNEMONIC });
    await renderScreen(VerifyPhraseScreen);

    await takeScreenshot();

    expect(warning()).toBeTruthy();
  });

  it.each([
    ['wallet import', ImportWalletScreen, 'Recovery phrase'],
    ['account import', ImportAccountScreen, 'Recovery phrase'],
  ])('warns on %s once something is typed', async (_name, Screen, label) => {
    await renderScreen(Screen as ComponentType<object>);
    await takeScreenshot();
    expect(warning()).toBeNull();

    await fireEvent.changeText(screen.getByLabelText(label), TEST_MNEMONIC);
    await takeScreenshot();

    expect(warning()).toBeTruthy();
  });

  it('finishes an account import only after the warning is acknowledged', async () => {
    const { env } = await setupWallet();
    let finish: () => void = () => undefined;
    const add = env.container.walletService.addMnemonicKeyring.bind(env.container.walletService);

    jest.spyOn(env.container.walletService, 'addMnemonicKeyring').mockImplementation(async (...args) => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return add(...args);
    });
    const { navigation } = await renderScreen(ImportAccountScreen, { env });

    await fireEvent.changeText(screen.getByLabelText('Recovery phrase'), OTHER_MNEMONIC);
    await fireEvent.press(screen.getByRole('button', { name: 'Import' }));
    await takeScreenshot();
    await act(async () => finish());
    await waitFor(() => expect(useToastStore.getState().toast?.message).toMatch(/imported$/));
    expect(navigation.popToTop).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole('button', { name: 'OK' }));

    expect(navigation.popToTop).toHaveBeenCalledTimes(1);
  });

  it('warns on the phrase typed while restoring', async () => {
    await renderScreen(RestoreBackupScreen);
    const input = await screen.findByTestId('restore-phrase-input');

    await takeScreenshot();
    expect(warning()).toBeNull();

    await fireEvent.changeText(input, TEST_MNEMONIC);
    await takeScreenshot();

    expect(warning()).toBeTruthy();
  });
});
