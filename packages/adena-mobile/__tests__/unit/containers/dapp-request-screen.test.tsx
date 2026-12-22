import { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Linking, Platform } from 'react-native';

import { DappRequestPage, DappRequestPageProps } from '../../../src/components/pages';
import { APP_CONFIG } from '../../../src/config/app';
import { DappRequestScreen } from '../../../src/containers/main/dapp-request-screen';
import { AppError, AppErrorCode, TransactionPendingError } from '../../../src/core/errors';
import { LedgerError, LedgerErrorKind } from '../../../src/crypto/ledger/ledger-errors';
import { decodeBase64Url } from '../../../src/deeplink/base64url';
import { buildDappRequestUrl, DappRequestPayload, parseDappRequestUrl } from '../../../src/deeplink/dapp-protocol';
import { setRelayCallbackHandler } from '../../../src/deeplink/open-dapp-callback';
import { DappRequest } from '../../../src/domain/dapp';
import NativeAdenaInjectSheet from '../../../src/native/NativeAdenaInjectSheet';
import { relayCallbackUrl } from '../../../src/relay/relay-protocol';
import { DEFAULT_GNO_BROADCAST_TIMEOUT_MS } from '../../../src/repositories/chain/gno/gno-provider';
import { RelaySessionRepository } from '../../../src/repositories/relay-session.repository';
import { useDappRequestStore } from '../../../src/stores/dapp-request.store';
import { useSessionStore } from '../../../src/stores/session.store';
import { useToastStore } from '../../../src/stores/toast.store';
import { connectSession, TestSession } from '../../helpers/dapp-session';
import { createMockNavigation, renderScreen, resetStores, setupWallet, TestEnv } from '../../helpers/render-screen';

jest.mock('../../../src/native/NativeAdenaInjectSheet', () => ({
  __esModule: true,
  default: { openBrowsable: jest.fn(async () => true), canOpenInPackage: jest.fn(() => false), getDefaultBrowser: jest.fn(() => 'com.android.chrome') },
}));

jest.mock('../../../src/components/pages', () => {
  const actual = jest.requireActual('../../../src/components/pages');

  return { ...actual, DappRequestPage: jest.fn(actual.DappRequestPage) };
});

const ORIGIN = 'https://dapp.example.com';
const pageProps = (): DappRequestPageProps => jest.mocked(DappRequestPage).mock.calls.at(-1)![0];
const client = (): QueryClient => new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });

const readResponse = (callbackUrl: string) => JSON.parse(decodeBase64Url(decodeURIComponent(new URLSearchParams(new URL(callbackUrl).hash.slice(1)).get('response') ?? '')));

let linked: { env: TestEnv; session: TestSession } | undefined;

const activate = (overrides: Partial<DappRequestPayload> = {}, patch: Partial<DappRequest> = {}): DappRequest => {
  const payload: DappRequestPayload = { version: 2, id: 'req-1', method: 'connect', callback: `${ORIGIN}/cb`, dapp: { name: 'Example' }, ...overrides };
  // A connected app's requests carry its session and are parsed by the wallet; the rest are only read.
  const signed = payload.method === 'connect' ? undefined : linked;
  const url = buildDappRequestUrl(payload, signed?.session);
  const request = { ...(signed ? signed.env.container.dappService.parseRequestUrl(url) : parseDappRequestUrl(url)), ...patch } as DappRequest;

  useDappRequestStore.getState().setActive({ url, request });
  return request;
};

const callRequest = (address: string, chainId = 'gnoland-1'): Partial<DappRequestPayload> => ({
  method: 'sign-and-broadcast',
  expiresAt: Date.now() + 600_000,
  chainId,
  params: { memo: 'hello memo', messages: [{ type: '/vm.m_call', value: { caller: address, pkg_path: 'gno.land/r/demo/counter', func: 'Increment', args: [] } }] },
});

// Connects the current account and funds its fee token, which approval checks.
const connect = (env: TestEnv, callback = `${ORIGIN}/cb`): void => {
  const account = env.container.accountService.getCurrentAccount()!;
  const network = env.container.networkService.getCurrentNetwork();

  linked = { env, session: connectSession(env.container.dappService, callback) };
  env.gno.state.balances[env.container.accountService.getAddress(account, network)] = '1000000000ugnot';
};

jest.setTimeout(30_000);

describe('DappRequestScreen', () => {
  const openURL = jest.mocked(Linking.openURL);

  beforeEach(() => {
    resetStores();
    linked = undefined;
    openURL.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('renders nothing without an active request', async () => {
    const { env } = await setupWallet();

    await renderScreen(DappRequestScreen, { env, client: client() });

    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('approves a connect request and answers through the callback', async () => {
    const { env, address } = await setupWallet();

    activate();
    const { navigation } = await renderScreen(DappRequestScreen, { env, client: client() });

    expect(screen.getByText('Connect request')).toBeTruthy();
    expect(screen.getByText('dapp.example.com')).toBeTruthy();
    expect(screen.getByText('Unverified app')).toBeTruthy();
    expect(screen.getByText(env.container.accountService.getCurrentAccount()!.name)).toBeTruthy();
    expect(screen.getByText('App permissions')).toBeTruthy();
    expect(screen.queryByText('Memo')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Connect' }));

    await waitFor(() => expect(openURL).toHaveBeenCalledTimes(1));
    expect(readResponse(openURL.mock.calls[0][0])).toMatchObject({ status: 'success', data: { address } });
    expect(useDappRequestStore.getState()).toMatchObject({ active: null, inFlight: false });
    expect(navigation.goBack).toHaveBeenCalled();
    expect(env.container.connectedAppService.getConnectedApps()).toHaveLength(1);
    expect(useToastStore.getState().toast).toMatchObject({ message: 'Connected', tone: 'success', placement: 'top' });
  });

  it('undoes a connect whose answer could not be delivered and does not report it as connected', async () => {
    const { env } = await setupWallet();

    openURL.mockRejectedValue(new Error('No activity'));
    const request = activate();

    await renderScreen(DappRequestScreen, { env, client: client() });
    await fireEvent.press(screen.getByRole('button', { name: 'Connect' }));

    await waitFor(() => expect(useToastStore.getState().toast).toMatchObject({ tone: 'error', message: expect.stringContaining('did not complete') }));
    expect(env.container.connectedAppService.getConnectedApps()).toHaveLength(0);
    expect(env.container.dappService.isProcessed(request)).toBe(false);
  });

  it('keeps what the relay reports about a pairing over the connected notice', async () => {
    const { env } = await setupWallet();

    jest.spyOn(env.container.relayService, 'assertActive').mockImplementation(() => undefined);
    setRelayCallbackHandler(async () => useToastStore.getState().show('Pairing failed', 'error'));

    try {
      activate({}, { callbackUrl: relayCallbackUrl('a'.repeat(64)) });
      await renderScreen(DappRequestScreen, { env, client: client() });
      await fireEvent.press(screen.getByRole('button', { name: 'Connect' }));

      await waitFor(() => expect(env.container.connectedAppService.getConnectedApps()).toHaveLength(1));
      await waitFor(() => expect(useToastStore.getState().toast).toMatchObject({ message: 'Pairing failed', tone: 'error' }));
    }
    finally {
      setRelayCallbackHandler(null);
    }
  });

  describe('a relay connect', () => {
    const RELAY_URL = relayCallbackUrl('a'.repeat(64));
    const NOTICE = 'This replaces your current connection to dapp.example.com.';

    // A session the current account already has with the app, as an earlier pairing left it.
    const seedSession = (env: TestEnv, patch: Record<string, unknown> = {}) => {
      const repository = (env.container.relayService as unknown as { repository: RelaySessionRepository }).repository;

      // The pairing behind this request is not set up here.
      jest.spyOn(env.container.relayService, 'assertActive').mockImplementation(() => undefined);
      repository.saveSessions([{
        topic: 'b'.repeat(64),
        key: 'c'.repeat(64),
        origin: ORIGIN,
        dapp: { name: 'Example' },
        accountId: env.container.accountService.getCurrentAccount()!.id,
        createdAt: Date.now(),
        expiresAt: Date.now() + 60_000,
        ...patch,
      }]);
      return repository;
    };

    it('says it replaces the live session of that site and keeps it when cancelled', async () => {
      const { env } = await setupWallet();
      const repository = seedSession(env);

      activate({}, { callbackUrl: RELAY_URL });
      await renderScreen(DappRequestScreen, { env, client: client() });

      expect(screen.getByText(NOTICE)).toBeTruthy();
      await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));

      expect(repository.getSessions()).toHaveLength(1);
    });

    it.each<[string, Record<string, unknown>]>([
      ['another account', { accountId: 'other' }],
      ['another site', { origin: 'https://other.example.com' }],
      ['an expired session', { expiresAt: 1 }],
    ])('does not mention a replacement for %s', async (_, patch) => {
      const { env } = await setupWallet();

      seedSession(env, patch);
      activate({}, { callbackUrl: RELAY_URL });
      await renderScreen(DappRequestScreen, { env, client: client() });

      expect(screen.queryByText(/replaces your current connection/)).toBeNull();
    });

    it('does not mention a replacement for a deep link connect', async () => {
      const { env } = await setupWallet();

      seedSession(env);
      activate();
      await renderScreen(DappRequestScreen, { env, client: client() });

      expect(screen.queryByText(/replaces your current connection/)).toBeNull();
    });

    it('never marks the site verified, even one on the verified list', async () => {
      const { env } = await setupWallet();

      activate({}, { callbackUrl: RELAY_URL, callbackOrigin: 'https://app.gnoswap.io' });
      await renderScreen(DappRequestScreen, { env, client: client() });

      expect(screen.queryByTestId('dapp-verified')).toBeNull();
      expect(screen.getByText('Unverified app')).toBeTruthy();
    });
  });

  it('connects without the transaction biometric check', async () => {
    const { env } = await setupWallet();
    const confirm = jest.spyOn(env.container.walletService, 'confirmTransactionBiometrics');

    activate();
    await renderScreen(DappRequestScreen, { env, client: client() });
    await fireEvent.press(screen.getByRole('button', { name: 'Connect' }));

    await waitFor(() => expect(openURL).toHaveBeenCalledTimes(1));
    expect(confirm).not.toHaveBeenCalled();
  });

  it('shows a verified site without the unverified notice', async () => {
    const { env } = await setupWallet();

    activate({ callback: 'https://app.gnoswap.io/cb' });
    await renderScreen(DappRequestScreen, { env, client: client() });

    expect(screen.getByText('app.gnoswap.io')).toBeTruthy();
    expect(screen.getByTestId('dapp-verified')).toBeTruthy();
    expect(screen.queryByText('Unverified app')).toBeNull();
  });

  it('shows a transaction from a listed site as unverified', async () => {
    const { env, address } = await setupWallet();

    activate({ ...callRequest(address), callback: 'https://app.gnoswap.io/cb' });
    await renderScreen(DappRequestScreen, { env, client: client() });

    expect(screen.getByText('app.gnoswap.io')).toBeTruthy();
    expect(screen.queryByTestId('dapp-verified')).toBeNull();
    expect(screen.getByTestId('dapp-identity-notice')).toHaveTextContent(/^Unverified app\./);
  });

  it('signs a message for a connected site after the transaction biometric check', async () => {
    const { env, address } = await setupWallet();
    const confirm = jest.spyOn(env.container.walletService, 'confirmTransactionBiometrics')
      .mockRejectedValueOnce(new AppError(AppErrorCode.BIOMETRICS_CANCELED, 'Authentication was canceled'));

    connect(env);
    activate({ method: 'sign-arbitrary', expiresAt: Date.now() + 600_000, params: { signer: address, data: 'Sign in to Example', purpose: 'auth/SignIn' } });
    await renderScreen(DappRequestScreen, { env, client: client() });

    expect(screen.getByText('Request from dapp.example.com')).toBeTruthy();
    expect(screen.getByText('Sign in to Example')).toBeTruthy();
    expect(screen.getByText('auth/SignIn')).toBeTruthy();

    // A cancelled check signs nothing, answers nobody and keeps the sheet.
    await fireEvent.press(screen.getByRole('button', { name: 'Sign' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(openURL).not.toHaveBeenCalled();
    expect(useDappRequestStore.getState()).toMatchObject({ inFlight: false, active: expect.anything() });
    expect(useToastStore.getState().toast).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Sign' }));
    await waitFor(() => expect(openURL).toHaveBeenCalledTimes(1));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(readResponse(openURL.mock.calls[0][0])).toMatchObject({
      status: 'success',
      data: { signed: { msgs: [{ type: 'sign/MsgSignData', value: { signer: address, origin: ORIGIN, purpose: 'auth/SignIn' } }] } },
    });
  });

  it('rejects without going back when there is no screen below and swallows callback failures', async () => {
    const { env } = await setupWallet();
    const navigation = createMockNavigation();

    navigation.canGoBack.mockReturnValue(false);
    openURL.mockRejectedValue(new Error('no handler'));
    activate();
    await renderScreen(DappRequestScreen, { env, navigation, client: client() });
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(openURL).toHaveBeenCalledTimes(1));
    expect(readResponse(openURL.mock.calls[0][0])).toMatchObject({ status: 'failure' });
    expect(navigation.goBack).not.toHaveBeenCalled();
    expect(useDappRequestStore.getState().active).toBeNull();
  });

  it('tells the user when no app could open the answer', async () => {
    const { env } = await setupWallet();

    openURL.mockRejectedValue(new Error('no handler'));
    activate({ callback: 'exampleapp://cb' });
    await renderScreen(DappRequestScreen, { env, client: client() });
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(useToastStore.getState().toast).toMatchObject({ message: 'Could not open the app to return the response.', tone: 'error' }));
  });

  describe('Android back', () => {
    type BeforeRemove = (event: { data: { action: { type: string } }; preventDefault: () => void }) => void;
    const beforeRemove = (navigation: ReturnType<typeof createMockNavigation>): BeforeRemove => (navigation.addListener.mock.calls as unknown as [string, BeforeRemove][])
      .filter(([event]) => event === 'beforeRemove').at(-1)![1];

    it('answers the dApp like Cancel', async () => {
      const { env } = await setupWallet();
      const navigation = createMockNavigation();
      const preventDefault = jest.fn();

      activate();
      await renderScreen(DappRequestScreen, { env, navigation, client: client() });
      await act(async () => beforeRemove(navigation)({ data: { action: { type: 'GO_BACK' } }, preventDefault }));

      expect(preventDefault).toHaveBeenCalled();
      await waitFor(() => expect(openURL).toHaveBeenCalledTimes(1));
      expect(readResponse(openURL.mock.calls[0][0])).toMatchObject({ status: 'failure' });
      expect(useDappRequestStore.getState().active).toBeNull();
    });

    it('stays while the approval is in flight and lets a reset pass', async () => {
      const { env } = await setupWallet();
      const navigation = createMockNavigation();
      const preventDefault = jest.fn();

      activate();
      await renderScreen(DappRequestScreen, { env, navigation, client: client() });
      useDappRequestStore.getState().setInFlight(true);
      await act(async () => beforeRemove(navigation)({ data: { action: { type: 'GO_BACK' } }, preventDefault }));
      await act(async () => beforeRemove(navigation)({ data: { action: { type: 'RESET' } }, preventDefault }));

      expect(preventDefault).toHaveBeenCalledTimes(1);
      expect(openURL).not.toHaveBeenCalled();
      expect(useDappRequestStore.getState().active).not.toBeNull();
    });

    it('answers Android back like Cancel and keeps the sheet while signing', async () => {
      const { env } = await setupWallet();
      const navigation = createMockNavigation();

      activate();
      await renderScreen(DappRequestScreen, { env, navigation, client: client() });
      const beforeRemove = navigation.addListener.mock.calls.find(([event]) => event === 'beforeRemove')![1] as unknown as (event: { data: { action: { type: string } }; preventDefault: () => void }) => void;
      const attempt = (): jest.Mock => {
        const preventDefault = jest.fn();

        beforeRemove({ data: { action: { type: 'GO_BACK' } }, preventDefault });
        return preventDefault;
      };

      // The scrim does not dismiss the request sheet.
      await fireEvent.press(screen.getByTestId('sheet-scrim'));
      expect(navigation.goBack).not.toHaveBeenCalled();

      useDappRequestStore.getState().setInFlight(true);
      expect(attempt()).toHaveBeenCalled();
      expect(openURL).not.toHaveBeenCalled();

      useDappRequestStore.getState().setInFlight(false);
      await act(async () => {
        expect(attempt()).toHaveBeenCalled();
      });
      await waitFor(() => expect(openURL).toHaveBeenCalledTimes(1));
      expect(readResponse(openURL.mock.calls[0][0])).toMatchObject({ status: 'failure', error: { code: 'USER_REJECTED' } });
      expect(useDappRequestStore.getState().active).toBeNull();
      // Once answered, leaving is no longer held back.
      expect(attempt()).not.toHaveBeenCalled();
    });
  });

  it('reports NOT_CONNECTED for a transaction from an unknown site', async () => {
    const { env, address } = await setupWallet();

    activate(callRequest(address));
    await renderScreen(DappRequestScreen, { env, client: client() });

    expect(screen.getByText('This app is not connected to this account. Connect the app first.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(openURL).toHaveBeenCalledTimes(1));
    expect(readResponse(openURL.mock.calls[0][0])).toMatchObject({ status: 'failure', error: { code: 'NOT_CONNECTED' } });
  });

  describe('sign-transaction answer target', () => {
    const WARNING = 'Unprotected return link';

    it('warns that an app-scheme answer could reach another app, and signs only once approved', async () => {
      const { env, address } = await setupWallet();
      const sign = jest.spyOn(env.container.transactionService, 'sign');

      env.gno.state.balances[address] = '1000000000ugnot';
      connect(env, 'exampleapp://cb');
      activate({ ...callRequest(address), method: 'sign-transaction', callback: 'exampleapp://cb' });
      await renderScreen(DappRequestScreen, { env, client: client() });

      expect(await screen.findByText('Network fee', {}, { timeout: 10_000 })).toBeTruthy();
      expect(screen.getByText(WARNING)).toBeTruthy();
      expect(screen.getByText(/another installed app could also open/)).toBeTruthy();
      expect(sign).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByRole('button', { name: 'Sign' }));

      await waitFor(() => expect(openURL).toHaveBeenCalledTimes(1));
      expect(openURL.mock.calls[0][0]).toMatch(/^exampleapp:\/\/cb#response=/);
      expect(readResponse(openURL.mock.calls[0][0]).data.signedTx).toEqual(expect.any(String));
      expect(sign).toHaveBeenCalledTimes(1);
    });

    it('warns about a signed https answer from a QR request on Android and opens it only in the default browser', async () => {
      const os = Platform.OS;
      const openBrowsable = jest.mocked(NativeAdenaInjectSheet!.openBrowsable).mockClear();

      try {
        const { env, address } = await setupWallet();

        // Connected before the switch: an Android connect would bind the session to the browser, which no scan names.
        connect(env);
        Platform.OS = 'android';
        activate({ method: 'sign-arbitrary', expiresAt: Date.now() + 600_000, params: { signer: address, data: 'Sign in to Example', purpose: 'auth/SignIn' } });
        await renderScreen(DappRequestScreen, { env, client: client() });

        expect(screen.getByText(WARNING)).toBeTruthy();
        await fireEvent.press(screen.getByRole('button', { name: 'Sign' }));
        await waitFor(() => expect(openBrowsable).toHaveBeenCalledTimes(1));
        expect(openBrowsable).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/dapp\.example\.com\/cb#response=/), true);
        expect(openURL).not.toHaveBeenCalled();
      }
      finally {
        Platform.OS = os;
      }
    });

    it('shows no warning for an https callback', async () => {
      const { env, address } = await setupWallet();

      connect(env);
      activate({ ...callRequest(address), method: 'sign-transaction' });
      await renderScreen(DappRequestScreen, { env, client: client() });

      expect(await screen.findByText('Network fee', {}, { timeout: 10_000 })).toBeTruthy();
      expect(screen.queryByText(WARNING)).toBeNull();
    });
  });

  it('falls back to placeholders when no account is available', async () => {
    const { env } = await setupWallet();

    activate({}, { chainId: undefined });
    env.container.accountService.clear();
    await renderScreen(DappRequestScreen, { env, client: client() });

    expect(screen.getByText('No account available')).toBeTruthy();
    // The wallet row; connect sheets have no network row.
    expect(screen.getAllByText('-')).toHaveLength(1);
    expect(screen.queryByText('Network')).toBeNull();
  });

  it('names the unconfigured network in the error', async () => {
    const { env, address } = await setupWallet();

    connect(env);
    activate(callRequest(address, 'unknown-9'));
    await renderScreen(DappRequestScreen, { env, client: client() });

    expect(screen.getByText('The requested network is not configured in Adena')).toBeTruthy();
  });

  it('signs and broadcasts a connected transaction', async () => {
    const { env, address } = await setupWallet();

    connect(env);
    activate(callRequest(address));
    await renderScreen(DappRequestScreen, { env, client: client() });

    expect(screen.getByText('hello memo')).toBeTruthy();
    expect(await screen.findByText('Network fee', {}, { timeout: 10_000 })).toBeTruthy();
    // The sheet signs on the selected network, so it shows no network row.
    expect(screen.queryByText('Gno.land Mainnet')).toBeNull();
    // gno.land/r/demo/counter is outside the verified namespaces.
    expect(screen.getByText('Unverified smart contract')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(openURL).toHaveBeenCalledTimes(1));
    expect(readResponse(openURL.mock.calls[0][0])).toMatchObject({ status: 'success', data: { hash: 'HASH' } });
    expect(env.gno.state.broadcasts).toHaveLength(1);
  });

  it('shows the simulated storage deposit and blocks approval when the balance cannot cover it', async () => {
    const { env, address } = await setupWallet();
    const deposit = new TextEncoder().encode('1500000ugnot');

    connect(env);
    env.gno.state.simulate = () => ({
      gas_used: 100_000n,
      response_base: {
        events: [{ type_url: '/tm.StorageDepositEvent', value: new Uint8Array([0x12, deposit.length, ...deposit]) }],
        data: new Uint8Array(),
        log: '',
        info: '',
      },
    });
    env.gno.state.balances[address] = '1000000ugnot';
    activate(callRequest(address));
    await renderScreen(DappRequestScreen, { env, client: client() });

    expect(await screen.findByText('Insufficient GNOT for the network fee and storage deposit', {}, { timeout: 10_000 })).toBeTruthy();
    expect(pageProps().canApprove).toBe(false);

    // Cancelling tells the dApp why it could not be approved.
    await fireEvent.press(screen.getByTestId('dapp-reject'));
    await waitFor(() => expect(openURL).toHaveBeenCalledTimes(1));
    expect(readResponse(openURL.mock.calls[0][0]).error).toEqual({ code: 'INSUFFICIENT_BALANCE', message: 'Insufficient GNOT for the network fee and storage deposit' });
    expect(env.gno.state.broadcasts).toHaveLength(0);
  });

  it('shows the storage deposit row of a funded request', async () => {
    const { env, address } = await setupWallet();
    const deposit = new TextEncoder().encode('1500000ugnot');

    connect(env);
    env.gno.state.simulate = () => ({
      gas_used: 100_000n,
      response_base: {
        events: [{ type_url: '/tm.StorageDepositEvent', value: new Uint8Array([0x12, deposit.length, ...deposit]) }],
        data: new Uint8Array(),
        log: '',
        info: '',
      },
    });
    activate(callRequest(address));
    await renderScreen(DappRequestScreen, { env, client: client() });

    expect(await screen.findByText('Storage deposit', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen.getByText('1.5 GNOT')).toBeTruthy();
  });

  it('broadcasts nothing when the transaction biometric check fails', async () => {
    const { env, address } = await setupWallet();

    jest.spyOn(env.container.walletService, 'confirmTransactionBiometrics')
      .mockRejectedValue(new AppError(AppErrorCode.BIOMETRICS_UNAVAILABLE, 'Biometric authentication is unavailable'));
    connect(env);
    activate(callRequest(address));
    await renderScreen(DappRequestScreen, { env, client: client() });

    await screen.findByText('Network fee', {}, { timeout: 10_000 });
    await fireEvent.press(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(useToastStore.getState().toast).toMatchObject({ message: 'Biometric authentication is unavailable', tone: 'error' }));
    expect(env.gno.state.broadcasts).toHaveLength(0);
    expect(openURL).not.toHaveBeenCalled();
    expect(env.container.dappService.isProcessed(useDappRequestStore.getState().active!.request)).toBe(false);
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeEnabled();
  });

  it.each([
    ['cleared', false],
    ['replaced by another request', true],
  ])('signs nothing when the request is %s while the biometric prompt is up', async (_name, replace) => {
    const { env, address } = await setupWallet();
    let pass: () => void = () => undefined;
    const confirm = jest.spyOn(env.container.walletService, 'confirmTransactionBiometrics').mockImplementationOnce(() => new Promise<void>((resolve) => {
      pass = resolve;
    }));

    connect(env);
    activate(callRequest(address));
    await renderScreen(DappRequestScreen, { env, client: client() });
    await screen.findByText('Network fee', {}, { timeout: 10_000 });
    await fireEvent.press(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));

    await act(async () => {
      if (replace) {
        activate({ ...callRequest(address), id: 'req-2' });
      }
      else {
        useDappRequestStore.getState().setActive(null);
      }
    });

    if (replace) {
      // The new request is ready to sign, so only the binding keeps the old prompt from signing it.
      await waitFor(() => expect(pageProps().loading).toBe(false), { timeout: 10_000 });
      await waitFor(() => expect(pageProps().fee).toBeDefined(), { timeout: 10_000 });
    }

    await act(async () => pass());

    expect(env.gno.state.broadcasts).toHaveLength(0);
    expect(openURL).not.toHaveBeenCalled();
    expect(useToastStore.getState().toast).toBeNull();
  });

  it('opens the transaction in the app when the request has no callback', async () => {
    const { env, address } = await setupWallet();

    connect(env);
    activate({ ...callRequest(address), callback: undefined, dapp: { name: 'Example', url: `${ORIGIN}/swap` } });
    const { navigation } = await renderScreen(DappRequestScreen, { env, client: client() });

    await screen.findByText('Network fee', {}, { timeout: 10_000 });
    await fireEvent.press(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(navigation.replace).toHaveBeenCalledTimes(1));
    expect(navigation.replace).toHaveBeenCalledWith('ActivityDetail', {
      activity: expect.objectContaining({ hash: 'HASH', status: 'SUCCESS', from: address, networkFee: expect.objectContaining({ denom: 'ugnot' }) }),
      networkId: env.container.networkService.getCurrentNetwork().id,
    });
    expect(openURL).not.toHaveBeenCalled();
    expect(useDappRequestStore.getState().active).toBeNull();
  });

  it.each([
    ['returns to the Home right below on Activity', 'Main', true],
    ['keeps the screen below (e.g. a send in progress)', 'SendAmount', false],
  ])('%s when a request without a callback is not committed yet', async (_name, below, home) => {
    const { env, address } = await setupWallet();

    connect(env);
    activate({ ...callRequest(address), callback: undefined, dapp: { name: 'Example', url: `${ORIGIN}/swap` } });
    jest.spyOn(env.container.dappService, 'broadcastOf').mockReturnValue({ hash: 'HASH', committed: false } as never);
    const navigation = createMockNavigation();

    navigation.getState.mockReturnValue({ routes: [{ key: 'below', name: below }, { key: 'test-route', name: 'DappRequest' }] });
    await renderScreen(DappRequestScreen, { env, client: client(), navigation });

    await screen.findByText('Network fee', {}, { timeout: 10_000 });
    await fireEvent.press(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(useDappRequestStore.getState().active).toBeNull());

    if (home) {
      expect(navigation.popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet', params: { tab: 'activity' } });
      expect(navigation.goBack).not.toHaveBeenCalled();
    }
    else {
      expect(navigation.goBack).toHaveBeenCalledTimes(1);
      expect(navigation.popTo).not.toHaveBeenCalled();
    }

    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it('closes a rejected request without a callback and answers nobody', async () => {
    const { env, address } = await setupWallet();

    connect(env);
    activate({ ...callRequest(address), callback: undefined, dapp: { name: 'Example', url: ORIGIN } });
    const { navigation } = await renderScreen(DappRequestScreen, { env, client: client() });

    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(useDappRequestStore.getState().active).toBeNull());
    expect(navigation.goBack).toHaveBeenCalled();
    expect(openURL).not.toHaveBeenCalled();
  });

  it('signs once and ignores reject when approve is tapped twice before re-rendering', async () => {
    const { env, address } = await setupWallet();
    let settle: (url: string) => void = () => undefined;
    const approveTransaction = jest.spyOn(env.container.dappService, 'approveTransaction')
      .mockImplementation(() => new Promise<string>((resolve) => {
        settle = resolve;
      }));

    connect(env);
    activate(callRequest(address));
    await renderScreen(DappRequestScreen, { env, client: client() });
    await screen.findByText('Network fee', {}, { timeout: 10_000 });
    const { onApprove, onReject } = pageProps();

    await act(async () => {
      onApprove();
      onApprove();
      onReject();
    });
    await waitFor(() => expect(approveTransaction).toHaveBeenCalledTimes(1));
    expect(openURL).not.toHaveBeenCalled();
    await act(async () => settle(`${ORIGIN}/cb#response=ok`));
    await waitFor(() => expect(openURL).toHaveBeenCalledTimes(1));
    expect(approveTransaction).toHaveBeenCalledTimes(1);
  });

  it('stays on the request when the broadcast fails', async () => {
    const { env, address } = await setupWallet();

    connect(env);
    jest.spyOn(env.container.dappService, 'approveTransaction').mockRejectedValue(new Error('broadcast failed'));
    activate(callRequest(address));
    const { navigation } = await renderScreen(DappRequestScreen, { env, client: client() });

    await screen.findByText('Network fee', {}, { timeout: 10_000 });
    await fireEvent.press(screen.getByRole('button', { name: 'Confirm' }));

    expect(await screen.findByText('broadcast failed')).toBeTruthy();
    expect(openURL).not.toHaveBeenCalled();
    expect(navigation.goBack).not.toHaveBeenCalled();
    expect(useDappRequestStore.getState()).toMatchObject({ inFlight: false, active: expect.anything() });
  });

  it('locks approval after a broadcast the chain rejected and answers that failure on cancel', async () => {
    const { env, address } = await setupWallet();

    connect(env);
    const broadcast = jest.spyOn(env.container.transactionService, 'broadcast').mockRejectedValue(new AppError(AppErrorCode.TRANSACTION_FAILED, 'out of gas'));
    const request = activate(callRequest(address));

    await renderScreen(DappRequestScreen, { env, client: client() });
    await screen.findByText('Network fee', {}, { timeout: 10_000 });
    await fireEvent.press(screen.getByRole('button', { name: 'Confirm' }));

    expect(await screen.findByText('out of gas')).toBeTruthy();
    // Approving again could only answer DUPLICATE_REQUEST.
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(openURL).toHaveBeenCalledTimes(1));
    expect(readResponse(openURL.mock.calls[0][0])).toMatchObject({ status: 'failure', error: { code: 'TRANSACTION_FAILED', message: 'out of gas' } });
    expect(env.container.dappService.isProcessed(request)).toBe(true);
    expect(broadcast).toHaveBeenCalledTimes(1);
  });

  it('answers an unknown broadcast outcome with its code and hash, not a rejection', async () => {
    const { env, address } = await setupWallet();

    connect(env);
    jest.spyOn(env.container.transactionService, 'signAndBroadcast').mockRejectedValue(new TransactionPendingError('PENDINGHASH'));
    activate(callRequest(address));
    await renderScreen(DappRequestScreen, { env, client: client() });

    await screen.findByText('Network fee', {}, { timeout: 10_000 });
    await fireEvent.press(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(openURL).toHaveBeenCalledTimes(1));
    expect(readResponse(openURL.mock.calls[0][0])).toMatchObject({ status: 'failure', error: { code: 'TRANSACTION_PENDING' }, data: { hash: 'PENDINGHASH' } });
    expect(useDappRequestStore.getState().active).toBeNull();

    // A stale Cancel or back press does not answer it a second time.
    await act(async () => pageProps().onReject());
    expect(openURL).toHaveBeenCalledTimes(1);
  });

  it('keeps showing an unknown broadcast outcome when the request has no callback', async () => {
    const { env, address } = await setupWallet();

    connect(env);
    jest.spyOn(env.container.transactionService, 'signAndBroadcast').mockRejectedValue(new TransactionPendingError('PENDINGHASH'));
    activate(callRequest(address), { callbackUrl: undefined });
    const { navigation } = await renderScreen(DappRequestScreen, { env, client: client() });

    await screen.findByText('Network fee', {}, { timeout: 10_000 });
    await fireEvent.press(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(pageProps().canApprove).toBe(false));
    expect(useDappRequestStore.getState()).toMatchObject({ inFlight: false, active: expect.anything() });
    expect(navigation.goBack).not.toHaveBeenCalled();
    expect(openURL).not.toHaveBeenCalled();
  });

  it('leaves the signing state when the node never answers the broadcast, and answers the dApp with the hash', async () => {
    const { env, address } = await setupWallet();
    const broadcasts: string[] = [];

    connect(env);
    env.gno.provider.sendTransaction = (encoded: string) => new Promise<never>(() => {
      broadcasts.push(encoded);
    });
    activate(callRequest(address));
    await renderScreen(DappRequestScreen, { env, client: client() });
    await screen.findByText('Network fee', {}, { timeout: 10_000 });

    try {
      jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
      await act(async () => {
        void pageProps().onApprove();
      });

      while (broadcasts.length === 0) {
        await act(async () => {
          await jest.advanceTimersByTimeAsync(0);
        });
      }

      // Signing: the sheet cannot answer yet.
      expect(useDappRequestStore.getState().inFlight).toBe(true);
      expect(openURL).not.toHaveBeenCalled();

      await act(async () => {
        await jest.advanceTimersByTimeAsync(DEFAULT_GNO_BROADCAST_TIMEOUT_MS);
      });
    }
    finally {
      jest.useRealTimers();
    }

    const hash = env.container.chainRegistry.forNetwork(env.container.networkService.getCurrentNetwork()).transactionHash({ encoded: broadcasts[0] });

    // Answered without any further user action.
    await waitFor(() => expect(openURL).toHaveBeenCalledTimes(1));
    expect(readResponse(openURL.mock.calls[0][0])).toMatchObject({ status: 'failure', error: { code: 'TRANSACTION_PENDING' }, data: { hash } });
    expect(useDappRequestStore.getState()).toMatchObject({ inFlight: false, active: null });

    await act(async () => pageProps().onReject());
    expect(openURL).toHaveBeenCalledTimes(1);
    expect(broadcasts).toHaveLength(1);
  });

  it('asks to switch networks and switches on confirm', async () => {
    const { env, address } = await setupWallet();

    connect(env);
    activate(callRequest(address, 'onyx-1'));
    await renderScreen(DappRequestScreen, { env, client: client() });

    expect(screen.getByText('Switch network?')).toBeTruthy();
    expect(screen.getByText('Use Onyx for this action.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));

    expect(env.container.networkService.getCurrentNetwork().id).toBe('onyx-1');
    expect(useSessionStore.getState().revision).toBe(1);
    await waitFor(() => expect(screen.queryByText('Switch network?')).toBeNull());
  });

  it('rejects the request when the network switch is declined', async () => {
    const { env, address } = await setupWallet();

    connect(env);
    activate(callRequest(address, 'onyx-1'));
    await renderScreen(DappRequestScreen, { env, client: client() });
    await fireEvent.press(screen.getAllByRole('button', { name: 'Cancel' }).find(button => button.props.testID !== 'dapp-reject')!);

    await waitFor(() => expect(openURL).toHaveBeenCalledTimes(1));
    expect(readResponse(openURL.mock.calls[0][0])).toMatchObject({ status: 'failure' });
    expect(env.container.networkService.getCurrentNetwork().id).toBe('gnoland-1');
  });

  describe('when the review crashes', () => {
    beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => undefined));

    it('answers the dApp with an error and leaves', async () => {
      const { env } = await setupWallet();

      activate({}, { method: 'bogus' as never });
      const { navigation } = await renderScreen(DappRequestScreen, { env, client: client() });

      await waitFor(() => expect(openURL).toHaveBeenCalledTimes(1));
      expect(readResponse(openURL.mock.calls[0][0])).toMatchObject({ status: 'failure' });
      expect(useDappRequestStore.getState().active).toBeNull();
      expect(navigation.goBack).toHaveBeenCalled();
    });

    it('does not go back without a screen below and swallows callback failures', async () => {
      const { env } = await setupWallet();
      const navigation = createMockNavigation();

      navigation.canGoBack.mockReturnValue(false);
      openURL.mockRejectedValue(new Error('no handler'));
      activate({}, { method: 'bogus' as never });
      await renderScreen(DappRequestScreen, { env, navigation, client: client() });

      await waitFor(() => expect(openURL).toHaveBeenCalledTimes(1));
      expect(navigation.goBack).not.toHaveBeenCalled();
    });

    it('leaves an in-flight request alone', async () => {
      const { env } = await setupWallet();

      activate({}, { method: 'bogus' as never });
      useDappRequestStore.getState().setInFlight(true);
      const { navigation } = await renderScreen(DappRequestScreen, { env, client: client() });

      expect(openURL).not.toHaveBeenCalled();
      expect(navigation.goBack).not.toHaveBeenCalled();
      expect(useDappRequestStore.getState().active).not.toBeNull();
    });
  });
});

describe('DappRequestScreen after a rejection on the Ledger', () => {
  const openURL = jest.mocked(Linking.openURL);

  beforeEach(() => {
    resetStores();
    linked = undefined;
    openURL.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['transaction', false],
    ['message signature', true],
  ])('answers a %s request as rejected and closes the review', async (_label, signMessage) => {
    const { env, address } = await setupWallet();

    connect(env);
    jest.spyOn(env.container.transactionService, signMessage ? 'signArbitrary' : 'signAndBroadcast').mockRejectedValue(new LedgerError(LedgerErrorKind.USER_REJECTED));
    const request = activate(signMessage
      ? { method: 'sign-arbitrary', expiresAt: Date.now() + 600_000, params: { signer: address, data: 'Sign in to Example', purpose: 'auth/SignIn' } }
      : callRequest(address));
    const { navigation } = await renderScreen(DappRequestScreen, { env, client: client() });

    await screen.findByText(signMessage ? 'Sign in to Example' : 'Network fee', {}, { timeout: 10_000 });
    await fireEvent.press(screen.getByRole('button', { name: signMessage ? 'Sign' : 'Confirm' }));

    await waitFor(() => expect(openURL).toHaveBeenCalledTimes(1));
    expect(readResponse(openURL.mock.calls[0][0])).toMatchObject({ status: 'failure', error: { code: 'USER_REJECTED' } });
    expect(useDappRequestStore.getState().active).toBeNull();
    expect(navigation.goBack).toHaveBeenCalled();
    expect(env.container.dappService.isProcessed(request)).toBe(true);
  });

  it('closes the review of a request without a callback', async () => {
    const { env, address } = await setupWallet();

    connect(env);
    jest.spyOn(env.container.transactionService, 'signAndBroadcast').mockRejectedValue(new LedgerError(LedgerErrorKind.USER_REJECTED));
    activate(callRequest(address), { callbackUrl: undefined });
    const { navigation } = await renderScreen(DappRequestScreen, { env, client: client() });

    await screen.findByText('Network fee', {}, { timeout: 10_000 });
    await fireEvent.press(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(useDappRequestStore.getState().active).toBeNull());
    expect(navigation.goBack).toHaveBeenCalled();
    expect(openURL).not.toHaveBeenCalled();
  });

  it('keeps a dropped link on screen to retry', async () => {
    const { env, address } = await setupWallet();

    connect(env);
    jest.spyOn(env.container.transactionService, 'signAndBroadcast').mockRejectedValue(new LedgerError(LedgerErrorKind.DISCONNECTED));
    activate(callRequest(address));
    const { navigation } = await renderScreen(DappRequestScreen, { env, client: client() });

    await screen.findByText('Network fee', {}, { timeout: 10_000 });
    await fireEvent.press(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(useDappRequestStore.getState().inFlight).toBe(false));
    expect(useDappRequestStore.getState().active).not.toBeNull();
    expect(navigation.goBack).not.toHaveBeenCalled();
    expect(openURL).not.toHaveBeenCalled();
  });
});

describe('DappRequestScreen approval delay', () => {
  const config = APP_CONFIG as { dappApproveDelayMs: number };

  beforeEach(() => resetStores());

  afterEach(() => {
    config.dappApproveDelayMs = 0;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('cannot connect during the first second', async () => {
    const { env } = await setupWallet();

    activate();
    jest.useFakeTimers();
    config.dappApproveDelayMs = 1000;
    await renderScreen(DappRequestScreen, { env, client: client() });

    expect(screen.getByRole('button', { name: 'Connect' })).toBeDisabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Connect' }));
    expect(env.container.connectedAppService.getConnectedApps()).toHaveLength(0);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
    expect(screen.getByRole('button', { name: 'Connect' })).toBeEnabled();
  });
});
