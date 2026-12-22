import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render } from '@testing-library/react-native';
import React from 'react';

import { InjectSheetPage, InjectSheetPageProps } from '../../../src/components/pages';
import { APP_CONFIG } from '../../../src/config/app';
import { buildDappRequestUrl } from '../../../src/deeplink/dapp-protocol';
import { ContainerProvider } from '../../../src/di/container-provider';
import { createSheetSession, InjectSheetScreen } from '../../../src/inject-sheet/inject-sheet-screen';
import { setupWallet } from '../../helpers/render-screen';
import { TEST_PASSWORD } from '../../helpers/test-container';

const mockNative = { complete: jest.fn(async () => true), dismiss: jest.fn(), setBusy: jest.fn(), getDefaultBrowser: jest.fn(() => 'com.android.chrome'), canOpenInPackage: jest.fn(() => false) };

jest.mock('../../../src/native/NativeAdenaInjectSheet', () => ({
  __esModule: true,
  get default() {
    return mockNative;
  },
}));
jest.mock('../../../src/components/pages', () => ({
  ...jest.requireActual('../../../src/components/pages'),
  InjectSheetPage: jest.fn(() => null),
}));

const config = APP_CONFIG as { dappApproveDelayMs: number };
const page = (): InjectSheetPageProps => jest.mocked(InjectSheetPage).mock.calls.at(-1)![0];

describe('InjectSheetScreen approval delay', () => {
  afterEach(() => {
    config.dappApproveDelayMs = 0;
    jest.useRealTimers();
  });

  it('cannot connect during the first second', async () => {
    const { env } = await setupWallet();
    const url = buildDappRequestUrl({ version: 2, id: 'req-1', method: 'connect', callback: 'https://dapp.example.com/cb', dapp: { name: 'Example' } });

    jest.useFakeTimers();
    config.dappApproveDelayMs = 1000;
    await render(
      <ContainerProvider container={env.container}>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } })}>
          <InjectSheetScreen requestUrl={url} session={createSheetSession('sheet-1')} />
        </QueryClientProvider>
      </ContainerProvider>,
    );
    await act(async () => page().auth!.onChangePassword(TEST_PASSWORD));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(999);
    });

    expect(page().canApprove).toBe(false);
    await act(async () => page().onApprove());
    expect(env.container.connectedAppService.getConnectedApps()).toHaveLength(0);
    expect(mockNative.complete).not.toHaveBeenCalled();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(1);
    });
    expect(page().canApprove).toBe(true);
    await act(async () => page().onApprove());
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(env.container.connectedAppService.getConnectedApps()).toHaveLength(1);
    expect(mockNative.complete).toHaveBeenCalledTimes(1);
  });
});
