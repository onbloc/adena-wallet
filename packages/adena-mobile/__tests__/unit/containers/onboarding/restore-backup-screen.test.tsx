import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { RestoreBackupPasswordScreen } from '../../../../src/containers/onboarding/restore-backup-password-screen';
import { backupFileName } from '../../../../src/repositories/cloud-backup/cloud-backup-store';
import { useOnboardingStore } from '../../../../src/stores/onboarding.store';
import { createWrapper } from '../../../helpers/query-wrapper';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../../helpers/test-container';
import { wrapPage } from '../../components/pages/render-page';

type RestoreBackupProps = Parameters<typeof RestoreBackupPasswordScreen>[0];

const FIRST_PASSWORD = 'violet orbit lantern 42';
const SECOND_PASSWORD = 'amber canyon whistle 58';

// A source device backs up, then backs up again with a different backup password.
const backedUpTwice = async () => {
  let clock = 1_700_000_000_000;
  const source = createTestContainer({ now: () => clock });

  await source.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });

  for (const backupPassword of [FIRST_PASSWORD, SECOND_PASSWORD]) {
    clock += 60_000;
    await source.container.cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword, confirmPassword: backupPassword });
  }

  return source.cloudBackupStore.files;
};

describe('RestoreBackupPasswordScreen versions', () => {
  let blur: (() => void) | undefined;
  const navigation = {
    navigate: jest.fn(),
    goBack: jest.fn(),
    addListener: jest.fn((_type: string, handler: () => void) => {
      blur = handler;
      return jest.fn();
    }),
  };
  const renderScreen = async (files: Awaited<ReturnType<typeof backedUpTwice>>) => {
    const { container } = createTestContainer({ cloudBackup: { files } });
    const { Wrapper } = createWrapper({ cloudBackupService: container.cloudBackupService });
    const [backup] = await container.cloudBackupService.findBackups();
    const props = { navigation, route: { key: 'RestoreBackupPassword', name: 'RestoreBackupPassword', params: { backup } } } as unknown as RestoreBackupProps;

    await render(wrapPage(<Wrapper><RestoreBackupPasswordScreen {...props} /></Wrapper>));
    return container.cloudBackupService;
  };

  const submit = async (password: string): Promise<void> => {
    await fireEvent.changeText(screen.getByTestId('restore-backup-password'), password);
    await fireEvent.press(screen.getByTestId('restore-backup-submit'));
  };

  beforeEach(() => {
    jest.clearAllMocks();
    useOnboardingStore.setState({ restoreBackup: null });
    blur = undefined;
  });

  it('opens an older version with the earlier backup password after the newest rejects it', async () => {
    await renderScreen(await backedUpTwice());

    // The versions stay out of sight until the newest one rejects the password.
    expect(screen.queryByTestId('restore-backup-choose-version')).toBeNull();
    await submit(FIRST_PASSWORD);
    await screen.findByText('Incorrect backup password.');
    expect(screen.getByText('Try an older version')).toBeTruthy();
    expect(navigation.navigate).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('restore-backup-choose-version'));
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    expect(screen.getByRole('radio', { name: /^Revision 2 · .+, Latest$/ })).toBeTruthy();
    await fireEvent.press(screen.getByRole('radio', { name: /^Revision 1 · / }));
    expect(screen.queryByText('Try an older version')).toBeNull();
    expect(screen.getByTestId('restore-backup-choose-version')).toBeTruthy();
    expect(screen.getByTestId('restore-backup-version')).toHaveTextContent(/^Opening Revision 1 · /);

    await fireEvent.press(screen.getByTestId('restore-backup-submit'));
    await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith('RestoreWallets'));
    expect(useOnboardingStore.getState().restoreBackup?.revision).toBe(1);
  });

  it('keeps the version picker after a version is chosen, back to the latest too', async () => {
    await renderScreen(await backedUpTwice());
    await submit('not the backup password');
    await screen.findByText('Incorrect backup password.');

    // The wrong older version rejects the password; another one can still be picked.
    await fireEvent.press(screen.getByTestId('restore-backup-choose-version'));
    await fireEvent.press(screen.getByRole('radio', { name: /^Revision 1 · / }));
    await submit(SECOND_PASSWORD);
    await screen.findByText('Incorrect backup password.');
    expect(screen.queryByText('Try an older version')).toBeNull();

    await fireEvent.press(screen.getByTestId('restore-backup-choose-version'));
    await fireEvent.press(screen.getByRole('radio', { name: /^Revision 2 · / }));
    expect(screen.queryByTestId('restore-backup-version')).toBeNull();
    expect(screen.getByTestId('restore-backup-choose-version')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('restore-backup-submit'));
    await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith('RestoreWallets'));
    expect(useOnboardingStore.getState().restoreBackup?.revision).toBe(2);
  });

  it('opens the newest version by default', async () => {
    await renderScreen(await backedUpTwice());
    await submit(SECOND_PASSWORD);
    await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith('RestoreWallets'));
    expect(useOnboardingStore.getState().restoreBackup?.revision).toBe(2);
  });

  it('restores a single-file backup without a version picker', async () => {
    const files = await backedUpTwice();
    const [, file] = [...files].sort(([, a], [, b]) => a.modifiedAt - b.modifiedAt)[0];
    const legacy = new Map([[backupFileName(JSON.parse(file.contents).backupId), file]]);

    await renderScreen(legacy);
    await submit(SECOND_PASSWORD);
    await screen.findByText('Incorrect backup password.');
    expect(screen.queryByText('Try an older version')).toBeNull();
    await submit(FIRST_PASSWORD);
    await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith('RestoreWallets'));
  });

  it('drops an older version opened after the user left the screen', async () => {
    const service = await renderScreen(await backedUpTwice());
    const open = service.openBackup.bind(service);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let hold = false;
    const openBackup = jest.spyOn(service, 'openBackup').mockImplementation(async (...args) => {
      if (hold) {
        await held;
      }

      return open(...args);
    });

    await submit(FIRST_PASSWORD);
    await screen.findByText('Incorrect backup password.');
    hold = true;
    await fireEvent.press(screen.getByTestId('restore-backup-choose-version'));
    await fireEvent.press(screen.getByRole('radio', { name: /^Revision 1 · / }));
    await submit(FIRST_PASSWORD);
    await act(() => blur?.());
    release();
    await waitFor(() => expect(openBackup).toHaveBeenCalledTimes(2));
    await openBackup.mock.results[1].value;
    expect(navigation.navigate).not.toHaveBeenCalled();
    expect(useOnboardingStore.getState().restoreBackup).toBeNull();
  });
});
