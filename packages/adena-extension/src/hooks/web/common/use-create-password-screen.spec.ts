import { WalletError } from '@common/errors';
import { act, renderHook } from '@testing-library/react';
import React from 'react';

import { useCreatePasswordScreen } from './use-create-password-screen';

const mocks = vi.hoisted(() => ({
  saveNewWallet: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock('@hooks/use-context', () => ({
  useAdenaContext: (): unknown => ({
    walletService: { saveNewWallet: mocks.saveNewWallet },
    accountService: { changeCurrentAccount: async (): Promise<boolean> => true },
    sessionRepository: { setMany: async (): Promise<void> => undefined },
  }),
}));
vi.mock('@hooks/use-app-navigate', () => ({ default: (): unknown => ({ navigate: mocks.navigate }) }));
vi.mock('@hooks/wallet/broadcast-transaction/use-indicator-step', () => ({ default: (): unknown => ({}) }));
vi.mock('@services/wallet/pending-wallet-store', () => ({
  pendingWalletStore: {
    has: (): boolean => true,
    consume: (): unknown => ({ currentAccount: {}, destroy: (): void => undefined }),
    consumePostSave: (): null => null,
    clear: (): void => undefined,
  },
}));

const PASSWORD = 'Strong-password-1!';

const type = (result: { current: ReturnType<typeof useCreatePasswordScreen> }, name: string): void => {
  act(() => {
    result.current.passwordState.onChange({
      target: { name, value: PASSWORD },
    } as React.ChangeEvent<HTMLInputElement>);
  });
};

describe('saving the new wallet', () => {
  beforeEach(() => {
    mocks.navigate.mockClear();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('says why when another window has set up a wallet since', async () => {
    mocks.saveNewWallet.mockRejectedValue(new WalletError('ALREADY_EXISTS'));
    const { result } = renderHook(() => useCreatePasswordScreen());
    type(result, 'password');
    type(result, 'confirmPassword');

    await act(async () => {
      await result.current.buttonState.onClick();
      await new Promise(resolve => setTimeout(resolve, 0));
    });

    expect(result.current.errorMessage).toBe('A wallet already exists. Please reload this page.');
    expect(mocks.navigate).not.toHaveBeenCalledWith(expect.stringContaining('all-set'));
  });
});
