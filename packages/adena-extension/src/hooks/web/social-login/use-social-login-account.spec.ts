import { pendingWalletStore } from '@services/wallet/pending-wallet-store';
import { renderHook, waitFor } from '@testing-library/react';
import { AdenaWallet, SingleAccount, Web3AuthKeyring } from 'adena-module';
import type { Mock } from 'vitest';

import useSocialLoginAccount, { toSocialLoginFailType } from './use-social-login-account';

// Stub out the SDK to avoid pulling in @web3auth's native crypto at test time.
vi.mock('@adena-wallet/sdk', () => ({}));

vi.mock('adena-module', () => ({
  AdenaWallet: { createByWeb3Auth: vi.fn() },
  Web3AuthKeyring: { fromPrivateKeyStr: vi.fn() },
  SingleAccount: { createBy: vi.fn() },
  arrayToHex: vi.fn(() => 'hex'),
}));

vi.mock('@common/utils/social-login', () => ({
  requestSocialPrivateKey: vi.fn(async () => 'private-key'),
}));

vi.mock('@services/wallet/pending-wallet-store', () => ({
  pendingWalletStore: { set: vi.fn() },
}));

const mockNavigate = vi.fn();
const mockExistsWallet = vi.fn();
const mockMutateWallet = vi.fn();
const mockShowCurrentAccount = vi.fn();

vi.mock('@hooks/use-app-navigate', () => ({
  __esModule: true,
  default: (): unknown => ({ navigate: mockNavigate }),
}));

vi.mock('@hooks/use-context', () => ({
  useAdenaContext: (): unknown => ({
    walletService: { existsWallet: mockExistsWallet, mutateWallet: mockMutateWallet },
  }),
}));

vi.mock('@hooks/use-current-account', () => ({
  useCurrentAccount: (): unknown => ({ showCurrentAccount: mockShowCurrentAccount }),
}));

const createByWeb3AuthMock = AdenaWallet.createByWeb3Auth as Mock;
const pendingWalletSetMock = pendingWalletStore.set as Mock;

const makeProvider = (): unknown => ({
  connect: vi.fn(async () => true),
  disconnect: vi.fn(async () => true),
});

describe('useSocialLoginAccount cancellation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('does not create a wallet when the request is abandoned mid-flight', async () => {
    // Hold the wallet lookup open so the request can be canceled while the
    // account path is already running.
    let releaseExistsWallet!: (exists: boolean) => void;
    mockExistsWallet.mockReturnValue(
      new Promise<boolean>((resolve) => {
        releaseExistsWallet = resolve;
      }),
    );

    const { result } = renderHook(() => useSocialLoginAccount());

    let isCurrent = true;
    const connecting = result.current.connectWithProvider(
      makeProvider() as never,
      'WEB3_AUTH_EMAIL',
      () => isCurrent,
    );

    // Cancel only once the account path is past the earlier guards and waiting
    // on the wallet lookup - that is the window the guard has to cover.
    await waitFor(() => expect(mockExistsWallet).toHaveBeenCalled());
    isCurrent = false;
    releaseExistsWallet(false);
    await connecting;

    expect(createByWeb3AuthMock).not.toHaveBeenCalled();
    expect(pendingWalletSetMock).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('creates the wallet when the request is still current', async () => {
    mockExistsWallet.mockResolvedValue(false);
    createByWeb3AuthMock.mockResolvedValue({ destroy: vi.fn() });

    const { result } = renderHook(() => useSocialLoginAccount());

    await result.current.connectWithProvider(
      makeProvider() as never,
      'WEB3_AUTH_EMAIL',
      () => true,
    );

    expect(createByWeb3AuthMock).toHaveBeenCalledWith('private-key', 'WEB3_AUTH_EMAIL');
    expect(pendingWalletSetMock).toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalled();
  });
});

describe('useSocialLoginAccount cancellation on the existing-wallet path', () => {
  const account = { id: 'new-account', publicKey: new Uint8Array(33), index: 0 };

  type Edit = (latest: unknown) => { rejected?: string; selected?: unknown };

  const makeLatest = (): Record<string, unknown> => {
    const accounts: unknown[] = [];
    return {
      accounts,
      nextAccountName: 'Account 2',
      lastAccountIndex: 1,
      addAccount: vi.fn((added: unknown) => accounts.push(added)),
      addKeyring: vi.fn(),
    };
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockExistsWallet.mockResolvedValue(true);
    (SingleAccount.createBy as Mock).mockResolvedValue(account);
    (Web3AuthKeyring.fromPrivateKeyStr as Mock).mockResolvedValue({ id: 'keyring' });
  });

  it('does not write to the wallet when the request is abandoned mid-flight', async () => {
    let releaseLock!: () => void;
    const lock = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    let decided: { rejected?: string } | undefined;
    mockMutateWallet.mockImplementation(async (edit: Edit) => {
      await lock;
      decided = edit(makeLatest());
      return decided;
    });

    const { result } = renderHook(() => useSocialLoginAccount());

    let isCurrent = true;
    const connecting = result.current.connectWithProvider(
      makeProvider() as never,
      'WEB3_AUTH_EMAIL',
      () => isCurrent,
    );

    await waitFor(() => expect(mockMutateWallet).toHaveBeenCalled());
    isCurrent = false;
    releaseLock();
    await connecting;

    expect(decided).toEqual({ rejected: 'canceled' });
    expect(mockShowCurrentAccount).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('does not navigate when the request is abandoned while the save is pending', async () => {
    let finishSave!: () => void;
    const saving = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    mockMutateWallet.mockImplementation(async (edit: Edit) => {
      const decided = edit(makeLatest());
      await saving;
      return decided;
    });

    const { result } = renderHook(() => useSocialLoginAccount());

    let isCurrent = true;
    const connecting = result.current.connectWithProvider(
      makeProvider() as never,
      'WEB3_AUTH_EMAIL',
      () => isCurrent,
    );

    await waitFor(() => expect(mockMutateWallet).toHaveBeenCalled());
    isCurrent = false;
    finishSave();
    await connecting;

    // The wallet was already saved by this point, but a canceled login must not
    // take over the screen.
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('saves the wallet before switching the screen to the account', async () => {
    const order: string[] = [];
    mockMutateWallet.mockImplementation(async (edit: Edit) => {
      const decided = edit(makeLatest());
      order.push('saved');
      return decided;
    });
    mockShowCurrentAccount.mockImplementation(() => {
      order.push('shown');
    });

    const { result } = renderHook(() => useSocialLoginAccount());

    await result.current.connectWithProvider(
      makeProvider() as never,
      'WEB3_AUTH_EMAIL',
      () => true,
    );

    // Showing it first would show an account the wallet has not stored yet.
    expect(order).toEqual(['saved', 'shown']);
    expect(mockNavigate).toHaveBeenCalled();
  });
});

describe('a social login into a wallet set up again elsewhere', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockExistsWallet.mockResolvedValue(true);
    (SingleAccount.createBy as Mock).mockResolvedValue({ id: 'new-account', publicKey: new Uint8Array(33) });
    (Web3AuthKeyring.fromPrivateKeyStr as Mock).mockResolvedValue({ id: 'keyring' });
  });

  it('ends on the reload instruction', async () => {
    mockMutateWallet.mockResolvedValue({ rejected: 'wallet-replaced' });
    const { result } = renderHook(() => useSocialLoginAccount());

    const error = await result.current
      .connectWithProvider(makeProvider() as never, 'WEB3_AUTH_EMAIL', () => true)
      .catch((e: unknown) => e);

    expect(toSocialLoginFailType(error)).toBe('WALLET_REPLACED');
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
