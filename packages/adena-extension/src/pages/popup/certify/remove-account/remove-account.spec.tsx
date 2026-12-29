import theme from '@styles/theme';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import { ResetWallet } from '../reset-wallet';
import { RemoveAccount } from '.';

const mocks = vi.hoisted(() => ({
  clear: vi.fn(),
  navigate: vi.fn(),
  account: { id: 'account' } as { id: string } | null,
  wallet: { accounts: [] } as { accounts: never[] } | null,
}));

vi.mock('@hooks/use-clear', () => ({ useClear: (): unknown => ({ clear: mocks.clear }) }));
vi.mock('@hooks/use-app-navigate', () => ({
  default: (): unknown => ({ navigate: mocks.navigate, goBack: vi.fn() }),
}));
vi.mock('@hooks/use-context', () => ({ useWalletContext: (): unknown => ({ wallet: mocks.wallet }) }));
vi.mock('@hooks/use-current-account', () => ({
  useCurrentAccount: (): unknown => ({ currentAccount: mocks.account }),
}));
vi.mock('@hooks/use-remove-account', () => ({
  useRemoveAccount: (): unknown => ({ availRemoveAccount: async () => false, removeAccount: vi.fn() }),
}));

describe('a failed wallet reset', () => {
  beforeEach(() => {
    mocks.account = { id: 'account' };
    mocks.wallet = { accounts: [] };
    mocks.navigate.mockClear();
    mocks.clear.mockReset().mockRejectedValueOnce(new Error('stuck')).mockResolvedValue(true);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['ResetWallet', ResetWallet, 'Reset'],
    ['RemoveAccount', RemoveAccount, 'Remove'],
  ])('keeps %s open until a retry succeeds', async (_name, Page, label) => {
    const page = (): React.ReactElement => (
      <ThemeProvider theme={theme}>
        <Page />
      </ThemeProvider>
    );
    const { rerender } = render(page());
    const confirm = (): void => {
      fireEvent.click(screen.getByRole('button', { name: label }));
    };

    confirm();
    await waitFor(() => expect(console.error).toHaveBeenCalled());
    expect(mocks.navigate).not.toHaveBeenCalled();

    // The reset drops the current account first, and a page sync then the wallet.
    mocks.account = null;
    mocks.wallet = null;
    rerender(page());
    confirm();
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledTimes(1));
    expect(mocks.clear).toHaveBeenCalledTimes(2);
  });
});
