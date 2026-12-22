import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AppError, AppErrorCode } from '../src/core/errors';
import { decodeBase64Url } from '../src/deeplink/base64url';
import { buildDappRequestUrl } from '../src/deeplink/dapp-protocol';
import { ContainerProvider } from '../src/di/container-provider';
import { createSheetSession, InjectSheetScreen } from '../src/inject-sheet/inject-sheet-screen';
import { StorageKey } from '../src/migration/storage-keys';
import NativeAdenaInjectSheet from '../src/native/NativeAdenaInjectSheet';
import { connectSession, TestSession } from './helpers/dapp-session';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from './helpers/test-container';

jest.mock('../src/native/NativeAdenaInjectSheet', () => ({
  __esModule: true,
  default: { complete: jest.fn(), dismiss: jest.fn(), setBusy: jest.fn(), canOpenInPackage: jest.fn(), getDefaultBrowser: jest.fn() },
}));

const native = NativeAdenaInjectSheet as unknown as { complete: jest.Mock; dismiss: jest.Mock; canOpenInPackage: jest.Mock; getDefaultBrowser: jest.Mock };
const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

const renderSheet = async (container: ReturnType<typeof createTestContainer>['container'], requestUrl?: string, callerPackage?: string): Promise<void> => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ContainerProvider container={container}>
        <QueryClientProvider client={client}>
          <InjectSheetScreen requestUrl={requestUrl} callerPackage={callerPackage} session={createSheetSession('sheet-1')} />
        </QueryClientProvider>
      </ContainerProvider>
    </SafeAreaProvider>,
  );
};

// Approval checks the fee-token balance of the signer.
const fund = (env: ReturnType<typeof createTestContainer>, address: string): void => {
  env.gno.state.balances[address] = '1000000000ugnot';
};

const CALLBACK = 'https://dapp.example.com/cb';
const APP_CALLBACK = 'exampleapp://adena';

const request = (overrides: object, session?: TestSession): string => buildDappRequestUrl({
  version: 2,
  id: 'req-1',
  method: 'connect',
  callback: CALLBACK,
  dapp: { name: 'Example' },
  ...overrides,
}, session);

describe('Android overlay inject sheet', () => {
  beforeEach(() => {
    native.complete.mockReset().mockResolvedValue(true);
    native.dismiss.mockReset();
    native.canOpenInPackage.mockReset().mockReturnValue(false);
    native.getDefaultBrowser.mockReset().mockReturnValue('com.example.dapp');
  });

  it('signs with biometrics, returns the response natively and locks again', async () => {
    const env = createTestContainer();
    const account = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });

    await env.container.walletService.enableBiometricUnlock(TEST_PASSWORD);
    env.container.walletService.lock();
    const network = env.container.networkService.getCurrentNetwork();

    const linked = connectSession(env.container.dappService, CALLBACK);
    const address = env.container.accountService.getAddress(account, network);

    fund(env, address);

    await renderSheet(env.container, request({
      method: 'sign-and-broadcast',
      expiresAt: Date.now() + 600_000,
      chainId: 'gnoland-1',
      params: { messages: [{ type: '/vm.m_call', value: { caller: address, pkg_path: 'gno.land/r/demo/counter', func: 'Increment' } }] },
    }, linked));

    const approve = await screen.findByRole('button', { name: 'Confirm' });

    await waitFor(() => expect(screen.getByText('Network fee')).toBeTruthy());
    // The selected network signs, so no network row.
    expect(screen.queryByText('Gno.land Mainnet')).toBeNull();
    await fireEvent.press(approve);

    await waitFor(() => expect(native.complete).toHaveBeenCalledTimes(1));
    expect(native.complete.mock.calls[0][0]).toBe('sheet-1');
    expect(native.complete.mock.calls[0][1]).toMatch(/^https:\/\/dapp\.example\.com\/cb#response=/);
    expect(env.gno.state.broadcasts).toHaveLength(1);
    expect(env.container.keyringSession.isUnlocked()).toBe(false);
  });

  it('answers a failed approval with its error instead of a rejection', async () => {
    const env = createTestContainer();
    const account = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
    const network = env.container.networkService.getCurrentNetwork();

    env.container.walletService.lock();
    const linked = connectSession(env.container.dappService, CALLBACK);

    fund(env, env.container.accountService.getAddress(account, network));
    jest.spyOn(env.container.transactionService, 'signAndBroadcast')
      .mockRejectedValue(new AppError(AppErrorCode.PREVIOUS_TRANSACTION_PENDING, 'A previous transaction is not confirmed yet.'));
    await renderSheet(env.container, request({
      method: 'sign-and-broadcast',
      expiresAt: Date.now() + 600_000,
      chainId: 'gnoland-1',
      params: { messages: [{ type: '/vm.m_call', value: { caller: env.container.accountService.getAddress(account, network), pkg_path: 'gno.land/r/demo/counter', func: 'Increment' } }] },
    }, linked));

    await waitFor(() => expect(screen.getByText('Network fee')).toBeTruthy());
    await fireEvent.changeText(screen.getByPlaceholderText('Password'), TEST_PASSWORD);
    await fireEvent.press(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText('A previous transaction is not confirmed yet.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));

    const response = new URLSearchParams(new URL(native.complete.mock.calls[0][1]).hash.slice(1)).get('response') ?? '';

    expect(JSON.parse(decodeBase64Url(response))).toMatchObject({ status: 'failure', error: { code: 'PREVIOUS_TRANSACTION_PENDING' } });
  });

  describe('sign-transaction on Android', () => {
    const os = Platform.OS;
    const WARNING = 'Unprotected return link';
    const responseOf = (callbackUrl: string) => JSON.parse(decodeBase64Url(new URLSearchParams(new URL(callbackUrl).hash.slice(1)).get('response') ?? ''));

    beforeEach(() => {
      Platform.OS = 'android';
      jest.spyOn(Platform, 'Version', 'get').mockReturnValue(34);
    });

    afterEach(() => {
      Platform.OS = os;
      jest.restoreAllMocks();
    });

    const renderSignTx = async (callerPackage?: string, callback = APP_CALLBACK) => {
      const env = createTestContainer();
      const account = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
      const network = env.container.networkService.getCurrentNetwork();
      const sign = jest.spyOn(env.container.transactionService, 'sign');

      fund(env, env.container.accountService.getAddress(account, network));
      env.container.walletService.lock();
      // The launcher opens an app scheme when it connects; each test sets what it does afterwards.
      const opens = native.canOpenInPackage.getMockImplementation();

      native.canOpenInPackage.mockReturnValue(true);
      const linked = connectSession(env.container.dappService, callback, callerPackage);

      native.canOpenInPackage.mockReset().mockImplementation(opens ?? (() => false));

      await renderSheet(env.container, request({
        method: 'sign-transaction',
        callback,
        expiresAt: Date.now() + 600_000,
        chainId: 'gnoland-1',
        params: { messages: [{ type: '/vm.m_call', value: { caller: env.container.accountService.getAddress(account, network), pkg_path: 'gno.land/r/demo/counter', func: 'Increment' } }] },
      }, linked), callerPackage);
      await waitFor(() => expect(screen.getByText('Network fee')).toBeTruthy());

      return { ...env, sign };
    };

    const approveWithPassword = async (): Promise<void> => {
      await fireEvent.changeText(screen.getByPlaceholderText('Password'), TEST_PASSWORD);
      await fireEvent.press(screen.getByRole('button', { name: 'Sign' }));
    };

    it('signs without a warning when the launching package opens the callback, and sends it there only', async () => {
      native.canOpenInPackage.mockReturnValue(true);
      const { sign } = await renderSignTx('com.example.dapp');

      expect(native.canOpenInPackage).toHaveBeenCalledWith('exampleapp://adena', 'com.example.dapp');
      expect(screen.queryByText(WARNING)).toBeNull();
      await approveWithPassword();

      await waitFor(() => expect(native.complete).toHaveBeenCalledTimes(1));
      expect(native.complete).toHaveBeenCalledWith('sheet-1', expect.stringMatching(/^exampleapp:\/\/adena#response=/), true, null);
      expect(responseOf(native.complete.mock.calls[0][1]).data.signedTx).toEqual(expect.any(String));
      expect(sign).toHaveBeenCalledTimes(1);
    });

    it('warns when the launching package no longer opens the callback scheme, and lets it reach any handler once approved', async () => {
      const { sign } = await renderSignTx('com.example.dapp');

      expect(screen.getByText(WARNING)).toBeTruthy();
      expect(sign).not.toHaveBeenCalled();
      await approveWithPassword();

      await waitFor(() => expect(native.complete).toHaveBeenCalledTimes(1));
      expect(native.complete).toHaveBeenCalledWith('sheet-1', expect.any(String), false, null);
      expect(responseOf(native.complete.mock.calls[0][1]).data.signedTx).toEqual(expect.any(String));
    });

    it('warns about an https callback, and still completes it pinned so it reaches no fallback app', async () => {
      native.canOpenInPackage.mockReturnValue(true);
      await renderSignTx('com.example.dapp', 'https://dapp.example.com/cb');
      expect(screen.getByText(WARNING)).toBeTruthy();
      expect(native.canOpenInPackage).not.toHaveBeenCalled();
      await approveWithPassword();

      await waitFor(() => expect(native.complete).toHaveBeenCalledTimes(1));
      expect(native.complete).toHaveBeenCalledWith('sheet-1', expect.stringMatching(/^https:\/\/dapp\.example\.com\/cb#response=/), true, null);
    });

    it('warns about a sign-arbitrary answer and completes it pinned, so native opens it only in the browser', async () => {
      const env = createTestContainer();
      const account = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
      const network = env.container.networkService.getCurrentNetwork();

      env.container.walletService.lock();
      const linked = connectSession(env.container.dappService, 'https://dapp.example.com/cb', 'com.example.dapp');

      await renderSheet(env.container, request({
        method: 'sign-arbitrary',
        callback: 'https://dapp.example.com/cb',
        expiresAt: Date.now() + 600_000,
        params: { signer: env.container.accountService.getAddress(account, network), data: 'Sign in to Example', purpose: 'auth/SignIn' },
      }, linked), 'com.example.dapp');
      await screen.findByRole('button', { name: 'Sign' });

      expect(screen.getByText(WARNING)).toBeTruthy();
      await approveWithPassword();

      await waitFor(() => expect(native.complete).toHaveBeenCalledTimes(1));
      expect(native.complete).toHaveBeenCalledWith('sheet-1', expect.stringMatching(/^https:\/\/dapp\.example\.com\/cb#response=/), true, null);
      expect(responseOf(native.complete.mock.calls[0][1]).data.signature).toEqual(expect.anything());
    });

    it('refuses to sign when the launching package stops opening the callback before signing', async () => {
      native.canOpenInPackage.mockReturnValue(true);
      const { container, sign } = await renderSignTx('com.example.dapp');
      const unlock = container.walletService.unlock.bind(container.walletService);

      expect(screen.queryByText(WARNING)).toBeNull();
      // Uninstalled or updated after the last review render, while the user authenticated.
      jest.spyOn(container.walletService, 'unlock').mockImplementation(async (password) => {
        await unlock(password);
        native.canOpenInPackage.mockReturnValue(false);
      });
      await approveWithPassword();

      expect(await screen.findByText(/changed after it was reviewed/)).toBeTruthy();
      expect(sign).not.toHaveBeenCalled();
      expect(native.complete).not.toHaveBeenCalled();
    });

    it('tells the user when nothing could open the answer instead of reporting it sent', async () => {
      native.canOpenInPackage.mockReturnValue(true);
      native.complete.mockResolvedValue(false);
      await renderSignTx('com.example.dapp');
      await approveWithPassword();

      expect(await screen.findByText('Response not delivered')).toBeTruthy();
      expect(screen.queryByText('Response sent')).toBeNull();
      await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
      expect(native.dismiss).toHaveBeenCalledWith('sheet-1');
    });

    it('answers Cancel on a warned request without signing', async () => {
      const { sign } = await renderSignTx('com.example.dapp');

      await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));

      const answer = responseOf(native.complete.mock.calls[0][1]);

      expect(answer).toMatchObject({ status: 'failure', error: { code: 'USER_REJECTED' } });
      expect(answer.data).toBeUndefined();
      expect(native.complete.mock.calls[0][2]).toBe(false);
      expect(sign).not.toHaveBeenCalled();
    });
  });

  describe('connect on Android', () => {
    const os = Platform.OS;
    const callback = 'https://dapp.example.com/cb';

    beforeEach(() => {
      Platform.OS = 'android';
      jest.spyOn(Platform, 'Version', 'get').mockReturnValue(34);
    });

    afterEach(() => {
      Platform.OS = os;
      jest.restoreAllMocks();
    });

    const openConnect = async (callerPackage: string | undefined) => {
      const env = createTestContainer();

      await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
      env.container.walletService.lock();
      await renderSheet(env.container, request({ callback }), callerPackage);
      return env;
    };
    const approve = async (): Promise<void> => {
      await fireEvent.changeText(screen.getByPlaceholderText('Password'), TEST_PASSWORD);
      await fireEvent.press(screen.getByRole('button', { name: 'Connect' }));
    };

    it('refuses an https connect launched by another app than the default browser', async () => {
      native.getDefaultBrowser.mockReturnValue('com.android.chrome');
      const env = await openConnect('org.mozilla.firefox');

      expect(await screen.findByText('Open this site in your default browser and connect again.')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Connect' })).toBeDisabled();
      expect(env.container.connectedAppService.getConnectedApps()).toHaveLength(0);
      await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));

      const response = new URLSearchParams(new URL(native.complete.mock.calls[0][1]).hash.slice(1)).get('response') ?? '';

      expect(JSON.parse(decodeBase64Url(response))).toMatchObject({ status: 'failure', error: { code: 'INVALID_REQUEST' } });
    });

    it.each<[string, string | undefined]>([
      ['launched by the browser', 'com.android.chrome'],
      ['with no launching app', undefined],
    ])('names the browser the session was bound to when it delivers a connect %s', async (_, callerPackage) => {
      native.getDefaultBrowser.mockReturnValue('com.android.chrome');
      const env = await openConnect(callerPackage);

      await approve();
      await waitFor(() => expect(native.complete).toHaveBeenCalledTimes(1));

      expect(native.complete).toHaveBeenCalledWith('sheet-1', expect.stringMatching(/^https:\/\/dapp\.example\.com\/cb#response=/), true, 'com.android.chrome');
      expect(env.keyValueStore.getString(StorageKey.DEEP_LINK_SESSIONS)).toContain('com.android.chrome');
    });

    it('undoes a connect whose answer could not be delivered, so it can be asked again', async () => {
      native.complete.mockResolvedValue(false);
      const env = await openConnect('com.example.dapp');

      await approve();

      expect(await screen.findByText(/the connection did not complete/)).toBeTruthy();
      expect(env.container.connectedAppService.getConnectedApps()).toHaveLength(0);
      expect(env.keyValueStore.getString(StorageKey.DEEP_LINK_SESSIONS)).toBe('[]');
      expect(env.container.dappService.isProcessed(env.container.dappService.parseRequestUrl(request({ callback }), 'com.example.dapp'))).toBe(false);
    });
  });

  it('answers a rejection through the callback', async () => {
    const env = createTestContainer();

    await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
    await renderSheet(env.container, request({}));
    await fireEvent.press(await screen.findByRole('button', { name: 'Cancel' }));
    expect(native.complete).toHaveBeenCalledWith('sheet-1', expect.stringMatching(/^https:\/\/dapp\.example\.com\/cb#response=/), false, null);
  });

  it('answers a reopened request with a duplicate error instead of prompting again', async () => {
    const env = createTestContainer();

    await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
    await renderSheet(env.container, request({}));
    await fireEvent.press(await screen.findByRole('button', { name: 'Cancel' }));
    await renderSheet(env.container, request({}));
    expect(await screen.findByText('Request already handled')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(native.complete).toHaveBeenCalledTimes(2);
    expect(native.complete.mock.calls[1][1]).toMatch(/^https:\/\/dapp\.example\.com\/cb#response=/);
  });

  it('connects only after the wallet password is entered', async () => {
    const env = createTestContainer();

    await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
    env.container.walletService.lock();
    await renderSheet(env.container, request({}));
    const connect = await screen.findByRole('button', { name: 'Connect' });

    expect(connect.props.accessibilityState?.disabled).toBe(true);
    await fireEvent.changeText(screen.getByPlaceholderText('Password'), TEST_PASSWORD);
    await fireEvent.press(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(native.complete).toHaveBeenCalledTimes(1));
    expect(env.container.keyringSession.isUnlocked()).toBe(false);
  });

  it('shows the full MsgRun source and enables approval only after every file was opened', async () => {
    const env = createTestContainer();
    const account = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
    const network = env.container.networkService.getCurrentNetwork();
    const address = env.container.accountService.getAddress(account, network);

    fund(env, address);
    env.container.walletService.lock();
    const linked = connectSession(env.container.dappService, CALLBACK);

    await renderSheet(env.container, request({
      method: 'sign-and-broadcast',
      expiresAt: Date.now() + 600_000,
      chainId: 'gnoland-1',
      params: {
        messages: [{
          type: '/vm.m_run',
          value: { caller: address, send: '', package: { name: 'main', path: '', files: [{ name: 'script.gno', body: 'package main\n\nfunc main() { drain() }' }] } },
        }],
      },
    }, linked));

    expect(await screen.findByText(/runs code with your account's permissions/)).toBeTruthy();
    await fireEvent.changeText(screen.getByPlaceholderText('Password'), TEST_PASSWORD);
    expect(screen.getByRole('button', { name: 'Confirm' }).props.accessibilityState?.disabled).toBe(true);
    expect(screen.getByText('Unverified smart contract')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('dapp-details-toggle-0'));
    await fireEvent.press(screen.getByTestId('dapp-code-toggle-0:0'));
    expect(screen.getByTestId('dapp-code-body-0:0').props.children).toBe('package main\n\nfunc main() { drain() }');
    expect(screen.getByRole('button', { name: 'Confirm' }).props.accessibilityState?.disabled).toBe(false);
  });

  it('only offers to close when there is no wallet or the link is invalid', async () => {
    const env = createTestContainer();

    await renderSheet(env.container, request({}));
    expect(await screen.findByText('Set up Adena first')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(native.dismiss).toHaveBeenCalled();

    await renderSheet(env.container, 'adena://request?payload=broken');
    expect(await screen.findByText('Invalid request')).toBeTruthy();
  });
});
