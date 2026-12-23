import { act, render } from '@testing-library/react-native';
import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AddWalletScreen } from '../../../../src/containers/main/add-wallet-screen/add-wallet-screen';
import { KeyAccount } from '../../../../src/domain/account';
import { createWrapper } from '../../../helpers/query-wrapper';
import { SAFE_AREA_METRICS } from '../../../helpers/render-screen';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../../helpers/test-container';

const mockPage: { props?: { onCreate: () => Promise<void> } } = {};

jest.mock('../../../../src/components/pages', () => ({
  ...jest.requireActual('../../../../src/components/pages'),
  AddWalletPage: (props: { onCreate: () => Promise<void> }) => {
    mockPage.props = props;
    return null;
  },
}));

describe('AddWalletScreen', () => {
  it('adds one account per tap even when the second tap lands before the re-render', async () => {
    const env = createTestContainer();

    await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
    let finish: (account: KeyAccount) => void = () => undefined;
    const create = jest.spyOn(env.container.accountService, 'createAccount').mockImplementation(() => new Promise((resolve) => {
      finish = resolve;
    }));
    const { Wrapper } = createWrapper({ ...env.container });
    const Screen = AddWalletScreen as unknown as React.ComponentType<{ navigation: unknown; route: unknown }>;

    await render(<SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}><Wrapper><Screen navigation={{ navigate: jest.fn(), replace: jest.fn(), goBack: jest.fn(), isFocused: () => true, addListener: () => () => undefined }} route={{ key: 'AddWallet', name: 'AddWallet' }} /></Wrapper></SafeAreaProvider>);
    const { onCreate } = mockPage.props!;

    // Both taps reach the same handler before React re-renders with `adding`.
    let first: Promise<void> = Promise.resolve();

    await act(async () => {
      first = onCreate();
      void onCreate();
    });
    expect(create).toHaveBeenCalledTimes(1);

    await act(async () => {
      finish(env.container.accountService.getKeyAccounts()[0]);
      await first;
    });
  });
});
