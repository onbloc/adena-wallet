import { act, render, screen } from '@testing-library/react-native';
import React, { ReactElement } from 'react';

import { AppShell } from '../../../src/app/app-shell';
import { navigationRef } from '../../../src/navigation/navigation-ref';
import { useDappRequestStore } from '../../../src/stores/dapp-request.store';
import { SessionStatus, useSessionStore } from '../../../src/stores/session.store';
import { createWrapper } from '../../helpers/query-wrapper';
import { wrapPage } from '../components/pages/render-page';

type MockProps = { route?: { params?: unknown } };

// A declaration, so the hoisted mock factories can use it.
function mockScreen(name: string, { route }: MockProps): ReactElement {
  const { Text } = jest.requireActual('react-native');

  return <Text>{route?.params === undefined ? name : `${name} ${JSON.stringify(route.params)}`}</Text>;
}

jest.mock('../../../src/navigation/main-tabs', () => ({ MainTabs: (props: MockProps) => mockScreen('MainTabs', props) }));
jest.mock('../../../src/containers/main/backup-method-screen', () => ({ BackupMethodScreen: (props: MockProps) => mockScreen('MainBackupMethod', props) }));
jest.mock('../../../src/containers/reset-wallet-screen', () => ({ ResetWalletScreen: (props: MockProps) => mockScreen('ResetWallet', props) }));
jest.mock('../../../src/containers/main/dapp-request-screen', () => ({ DappRequestScreen: (props: MockProps) => mockScreen('DappRequest', props) }));
jest.mock('../../../src/containers/splash-screen', () => ({ SplashScreen: (props: MockProps) => mockScreen('Splash', props) }));
jest.mock('../../../src/containers/unlock-screen', () => ({ UnlockScreen: (props: MockProps) => mockScreen('Unlock', props) }));
jest.mock('../../../src/containers/onboarding/welcome-screen', () => ({ WelcomeScreen: (props: MockProps) => mockScreen('Welcome', props) }));
jest.mock('../../../src/containers/onboarding/backup-method-screen', () => ({ BackupMethodScreen: (props: MockProps) => mockScreen('OnboardingBackupMethod', props) }));
jest.mock('../../../src/containers/onboarding/backup-password-screen', () => ({ BackupPasswordScreen: (props: MockProps) => mockScreen('BackupPassword', props) }));
jest.mock('../../../src/containers/onboarding/backup-phrase-screen', () => ({ BackupPhraseScreen: (props: MockProps) => mockScreen('BackupPhrase', props) }));
jest.mock('../../../src/containers/onboarding/verify-phrase-screen', () => ({ VerifyPhraseScreen: (props: MockProps) => mockScreen('VerifyPhrase', props) }));
jest.mock('../../../src/containers/onboarding/import-method-screen', () => ({ ImportMethodScreen: (props: MockProps) => mockScreen('ImportMethod', props) }));
jest.mock('../../../src/containers/onboarding/import-wallet-screen', () => ({ ImportWalletScreen: (props: MockProps) => mockScreen('ImportWallet', props) }));
jest.mock('../../../src/containers/onboarding/select-accounts-screen', () => ({ SelectAccountsScreen: (props: MockProps) => mockScreen('SelectAccounts', props) }));
jest.mock('../../../src/containers/onboarding/protect-wallet-screen', () => ({ ProtectWalletScreen: (props: MockProps) => mockScreen('ProtectWallet', props) }));
jest.mock('../../../src/containers/onboarding/create-password-screen', () => ({ CreatePasswordScreen: (props: MockProps) => mockScreen('CreatePassword', props) }));

type Step = [route: string, params?: object];

const navigate = ([route, params]: Step): Promise<void> => act(async () => (navigationRef.navigate as (name: string, params?: object) => void)(route, params));

const routeNames = (): string[] | undefined => navigationRef.getRootState()?.routes.map(route => route.name);

// Each session status has its own stack; a route the old stack shares by name must not carry into the next one.
describe('AppShell stack switches', () => {
  const getStatus = jest.fn();

  const launch = async (status: SessionStatus): Promise<void> => {
    getStatus.mockResolvedValue(status);
    const { Wrapper } = createWrapper({ walletService: { getStatus, lock: jest.fn() }, dappService: { isProcessed: () => false } });

    await render(wrapPage(<Wrapper><AppShell /></Wrapper>));
    await act(async () => undefined);
  };

  const switchTo = (status: SessionStatus): Promise<void> => act(async () => useSessionStore.getState().setStatus(status));

  beforeEach(() => {
    getStatus.mockReset();
    useSessionStore.setState({ status: SessionStatus.BOOTING });
    useDappRequestStore.setState({ queue: [], active: null, inFlight: false });
  });

  it.each<[string, Step[]]>([
    ['a created wallet backed up to the cloud', [['BackupMethod'], ['BackupPassword'], ['ProtectWallet'], ['CreatePassword']]],
    ['a created wallet with its phrase written down', [['BackupMethod'], ['BackupPhrase'], ['VerifyPhrase'], ['ProtectWallet'], ['CreatePassword']]],
    ['an imported wallet backed up to the cloud', [['ImportMethod'], ['ImportWallet'], ['SelectAccounts'], ['BackupMethod', { imported: true }], ['BackupPassword'], ['ProtectWallet'], ['CreatePassword']]],
  ])('opens Home after onboarding %s', async (_name, steps) => {
    await launch(SessionStatus.EMPTY);
    expect(await screen.findByText('Welcome')).toBeTruthy();

    for (const step of steps) {
      await navigate(step);
    }

    expect(screen.getByText('CreatePassword')).toBeTruthy();
    await switchTo(SessionStatus.UNLOCKED);

    expect(await screen.findByText('MainTabs')).toBeTruthy();
    expect(screen.queryByText(/MainBackupMethod/)).toBeNull();
    expect(routeNames()).toEqual(['Main']);
  });

  it('opens the splash, not the reset page, when the wallet locks on the reset page', async () => {
    await launch(SessionStatus.UNLOCKED);
    await navigate(['ResetWallet']);
    expect(await screen.findByText('ResetWallet')).toBeTruthy();

    await switchTo(SessionStatus.LOCKED);

    expect(await screen.findByText('Splash')).toBeTruthy();
    expect(routeNames()).toEqual(['Splash']);
  });

  it('opens Home, not the reset page, after unlocking from the reset page', async () => {
    await launch(SessionStatus.LOCKED);
    await navigate(['ResetWallet']);
    expect(await screen.findByText('ResetWallet')).toBeTruthy();

    await switchTo(SessionStatus.UNLOCKED);

    expect(await screen.findByText('MainTabs')).toBeTruthy();
    expect(routeNames()).toEqual(['Main']);
  });

  it('still opens a dApp request that waited for the unlock on the new stack', async () => {
    await launch(SessionStatus.LOCKED);
    expect(await screen.findByText('Splash')).toBeTruthy();
    await act(async () => useDappRequestStore.getState().enqueue({ requestId: 'r1', callbackOrigin: 'https://dapp.example', callbackUrl: 'https://dapp.example/cb' } as never));

    await switchTo(SessionStatus.UNLOCKED);

    expect(await screen.findByText('DappRequest')).toBeTruthy();
    expect(routeNames()).toEqual(['Main', 'DappRequest']);
  });
});
