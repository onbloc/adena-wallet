import type { Mock } from 'vitest';
// Stub out `@adena-wallet/sdk` to avoid loading @web3auth's native crypto,
// which fails under jsdom's Uint8Array.
vi.mock('@adena-wallet/sdk', () => ({
  WalletResponseFailureType: {
    NO_ACCOUNT: 'NO_ACCOUNT',
    UNEXPECTED_ERROR: 'UNEXPECTED_ERROR',
  },
  WalletMessageInfo: {
    NO_ACCOUNT: { code: 3002, status: 'failure', type: 'NO_ACCOUNT', message: '' },
    UNEXPECTED_ERROR: { code: 9000, status: 'failure', type: 'UNEXPECTED_ERROR', message: '' },
  },
}));

vi.mock('adena-module', () => ({
  isAirgapAccount: (): boolean => false,
}));

const mockNavigate = vi.fn();
let mockSearch = '';
vi.mock('react-router', () => ({
  useNavigate: (): Mock => mockNavigate,
  useLocation: (): { search: string } => ({ search: mockSearch }),
}));

let mockState = 'LOGIN';
vi.mock('@hooks/use-load-accounts', () => ({
  useLoadAccounts: (): { state: string; loadAccounts: Mock } => ({
    state: mockState,
    loadAccounts: vi.fn(),
  }),
}));

const mockEqualsPassword = vi.fn().mockResolvedValue(false);
const mockSetState = vi.fn();
vi.mock('@hooks/use-context', () => ({
  useAdenaContext: (): { walletService: object } => ({
    walletService: { equalsPassword: mockEqualsPassword, updatePassword: vi.fn() },
  }),
  useWalletContext: (): { initWallet: Mock } => ({ initWallet: vi.fn() }),
}));

vi.mock('@hooks/use-current-account', () => ({
  useCurrentAccount: (): { currentAccount: object } => ({ currentAccount: {} }),
}));

// Keep the real module: `@states` builds atoms at import time.
vi.mock('jotai', async () => ({
  ...(await vi.importActual<typeof import('jotai')>('jotai')),
  useAtom: (): [undefined, Mock] => [undefined, mockSetState],
}));

// The FINISH branch renders this; its contents are irrelevant to routing.
vi.mock('./loading-approve-transaction', () => ({ default: (): null => null }));

import { encodeParameter } from '@common/utils/client-utils';
import theme from '@styles/theme';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RoutePath } from '@types';
import type { JSX } from 'react';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import { ApproveLogin } from '.';

function searchFor(type: string): string {
  const data = encodeParameter({ type, key: 'request-key', data: { signer: 'g1', data: 'hi' } });
  return `?key=request-key&hostname=example.com&protocol=https:&data=${data}`;
}

// The request arrives while the wallet is locked, so the page renders first and
// only routes once unlocking flips the state to FINISH. Driving it in that
// order matters: redirect() reads requestData, which the first render sets.
function renderThenUnlock(type: string): void {
  mockSearch = searchFor(type);
  mockState = 'LOGIN';
  // A fresh element each time: React bails out of an update when the element
  // is referentially identical to the previous one.
  const ui = (): JSX.Element => (
    <ThemeProvider theme={theme}>
      <ApproveLogin />
    </ThemeProvider>
  );
  const { rerender } = render(ui());
  mockState = 'FINISH';
  rerender(ui());
}

describe('ApproveLogin redirect', () => {
  beforeEach(() => {
    mockNavigate.mockClear();
    mockSetState.mockClear();
  });

  it('shows Caps Lock and rejected-password feedback independently', async () => {
    mockState = 'LOGIN';
    mockSearch = searchFor('SIGN_AMINO');
    render(
      <ThemeProvider theme={theme}>
        <ApproveLogin />
      </ThemeProvider>,
    );
    const input = screen.getByPlaceholderText('Password');
    fireEvent.change(input, { target: { value: 'incorrect' } });
    fireEvent.keyDown(input, { key: 'Enter', modifierCapsLock: true });
    expect(screen.getByText('Caps Lock is on')).toBeTruthy();
    expect(await screen.findByText('Invalid password')).toBeTruthy();

    fireEvent.keyUp(input, { key: 'CapsLock', modifierCapsLock: false });
    expect(screen.queryByText('Caps Lock is on')).toBeNull();
    fireEvent.mouseDown(input, { modifierCapsLock: true });
    const forgotPassword = screen.getByRole('button', { name: 'Forgot Password?' });
    fireEvent.mouseDown(forgotPassword);
    fireEvent.focusOut(input, { relatedTarget: forgotPassword });
    expect(screen.getByText('Caps Lock is on')).toBeTruthy();
    fireEvent.keyUp(forgotPassword, { key: 'Tab', modifierCapsLock: true });
    expect(screen.queryByText('Caps Lock is on')).toBeNull();
    fireEvent.change(input, { target: { value: 'retry' } });
    expect(screen.queryByText('Invalid password')).toBeNull();
  });

  it('ignores a rejected password after the input changes', async () => {
    mockState = 'LOGIN';
    mockSearch = searchFor('SIGN_AMINO');
    let resolvePassword!: (result: boolean) => void;
    const pending = new Promise<boolean>((resolve) => {
      resolvePassword = resolve;
    });
    mockEqualsPassword.mockReturnValueOnce(pending);
    render(
      <ThemeProvider theme={theme}>
        <ApproveLogin />
      </ThemeProvider>,
    );
    const input = screen.getByPlaceholderText('Password');
    fireEvent.change(input, { target: { value: 'incorrect' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(mockEqualsPassword).toHaveBeenLastCalledWith('incorrect');
    fireEvent.change(input, { target: { value: 'retry' } });
    await act(async () => {
      resolvePassword(false);
      await pending;
    });
    expect(screen.queryByText('Invalid password')).toBeNull();
  });

  it('finishes a successful unlock without rendering Invalid password', async () => {
    mockState = 'LOGIN';
    mockSearch = searchFor('SIGN_AMINO');
    mockEqualsPassword.mockResolvedValueOnce(true);
    // Clearing the password clears errors in an effect. Check every committed render.
    const onRender = vi.fn(() => Boolean(screen.queryByText('Invalid password')));
    render(
      <ThemeProvider theme={theme}>
        <React.Profiler id='approve-login' onRender={onRender}>
          <ApproveLogin />
        </React.Profiler>
      </ThemeProvider>,
    );
    const input = screen.getByPlaceholderText('Password');
    fireEvent.change(input, { target: { value: 'correct' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(mockSetState).toHaveBeenCalledWith('FINISH'));
    expect(onRender).not.toHaveReturnedWith(true);
  });

  // Without this case the request reaches `default`, which answers with no key.
  // `popupMessageListener` drops keyless messages, so the popup would sit on the
  // login screen and the dApp would hear nothing until the window was closed.
  it('routes a SIGN_ARBITRARY request to the signing screen after unlock', () => {
    renderThenUnlock('SIGN_ARBITRARY');

    expect(mockNavigate).toHaveBeenCalledWith(
      RoutePath.ApproveSignArbitrary + mockSearch,
      expect.objectContaining({ state: expect.anything() }),
    );
  });

  it.each([
    ['SIGN_AMINO', RoutePath.ApproveSign],
    ['SIGN_TX', RoutePath.ApproveSignTransaction],
    ['DO_CONTRACT', RoutePath.ApproveTransaction],
  ])('still routes %s to its own screen', (type, expected) => {
    renderThenUnlock(type);

    expect(mockNavigate).toHaveBeenCalledWith(expected + mockSearch, expect.anything());
  });
});
