import type { AiSchedule } from '@common/ai/ai-schedule';
import { AI_SCHEDULE_STORAGE_KEY, clearSchedules } from '@common/ai/ai-schedule-store';
import { installFakeChrome, removeFakeChrome } from '@common/ai/testing/fake-chrome';
import { WalletState } from '@states';
import theme from '@styles/theme';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RoutePath } from '@types';
import { createStore, Provider } from 'jotai';
import React, { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from 'styled-components';

import { RemoveAccount } from './remove-account';
import { ResetWallet } from './reset-wallet';

interface TestAccount {
  id: string;
  type: string;
  getAddress: () => Promise<string>;
}

const mocks = vi.hoisted(() => ({
  wallet: null as { accounts: unknown[] } | null,
  currentAccount: null as unknown,
  existWallet: true,
  params: null as { from: string } | null,
  clear: vi.fn(async (): Promise<boolean> => true),
  removeAccount: vi.fn(async (): Promise<boolean> => true),
  navigate: vi.fn(),
}));

vi.mock('@hooks/use-clear', () => ({ useClear: (): unknown => ({ clear: mocks.clear }) }));
vi.mock('@hooks/use-context', () => ({ useWalletContext: (): unknown => ({ wallet: mocks.wallet }) }));
vi.mock('@hooks/use-current-account', () => ({
  useCurrentAccount: (): unknown => ({ currentAccount: mocks.currentAccount }),
}));
vi.mock('@hooks/use-remove-account', () => ({
  useRemoveAccount: (): unknown => ({
    availRemoveAccount: async () => (mocks.wallet?.accounts.length ?? 0) > 1,
    removeAccount: mocks.removeAccount,
  }),
}));
vi.mock('@hooks/use-wallet', () => ({ useWallet: (): unknown => ({ existWallet: mocks.existWallet }) }));
vi.mock('@hooks/use-app-navigate', () => ({
  default: (): unknown => ({ navigate: mocks.navigate, goBack: vi.fn(), params: mocks.params }),
}));

const account = (id: string, address: string, type = 'HD_WALLET'): TestAccount => ({
  id,
  type,
  getAddress: async () => address,
});

const schedule = (change: Partial<AiSchedule> = {}): AiSchedule => ({
  id: 'gnoland-1|g1owner|draft',
  owner: 'g1owner',
  chainId: 'gnoland-1',
  state: 'done',
  createHash: 'a'.repeat(64),
  createCost: 1000,
  action: { kind: 'messages', messages: [] },
  ...change,
} as AiSchedule);

const swap = { kind: 'swap', inputToken: 'gno.land/r/demo/foo' } as AiSchedule['action'];

const PERMISSIONS = 'Permissions of your AI schedules may still be on chain.';
const SWAP_PERMISSIONS = 'Permissions of your AI schedules, and what GnoSwap may spend of your tokens, may still be on chain.';
const FORGOTTEN = 'After a reset their schedule cards cannot remove them.';
const REMOVE_FIRST = 'After a reset their schedule cards cannot remove them, so remove them there first if you can.';
const RESET_NOTICE = `${PERMISSIONS} ${REMOVE_FIRST}`;
const ACCOUNT_NOTICE = 'Permissions of this account’s AI schedules may still be on chain. Adena can remove them only while it has this account, so remove them on their schedule cards first if you can.';

describe('leftover schedule permissions on the screens that forget them', () => {
  let areas: ReturnType<typeof installFakeChrome>;
  let jotai = createStore();

  const seed = (...schedules: AiSchedule[]): void => {
    areas.local.set(AI_SCHEDULE_STORAGE_KEY, schedules);
  };

  const view = (Screen: () => ReactElement): ReactElement => (
    <Provider store={jotai}>
      <ThemeProvider theme={theme}>
        <MemoryRouter initialEntries={[RoutePath.ResetWallet]}>
          <Screen />
        </MemoryRouter>
      </ThemeProvider>
    </Provider>
  );

  /** Lets the storage and address reads finish. */
  const settle = (): Promise<void> => act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
  });

  const open = async (Screen: () => ReactElement): Promise<() => Promise<void>> => {
    const { rerender } = render(view(Screen));
    await settle();
    return async () => {
      rerender(view(Screen));
      await settle();
    };
  };

  const notice = (): string | null => screen.queryByRole('note')?.textContent ?? null;

  const click = async (name: string): Promise<void> => {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name }));
    });
    await settle();
  };

  /** Like `useClear`: the records are gone already when another step fails. */
  const failingClear = async (): Promise<boolean> => {
    act(() => jotai.set(WalletState.resetStatus, 'PENDING'));
    await clearSchedules();
    mocks.wallet = null;
    mocks.currentAccount = null;
    act(() => jotai.set(WalletState.resetStatus, 'FAILED'));
    return false;
  };

  beforeEach(() => {
    areas = installFakeChrome();
    jotai = createStore();
    const first = account('1', 'g1owner');
    mocks.wallet = { accounts: [first] };
    mocks.currentAccount = first;
    mocks.existWallet = true;
    mocks.params = null;
    mocks.clear.mockReset().mockResolvedValue(true);
    mocks.removeAccount.mockReset().mockResolvedValue(true);
    mocks.navigate.mockReset();
  });

  afterEach(() => {
    cleanup();
    removeFakeChrome();
    vi.restoreAllMocks();
  });

  describe.each([
    ['Reset Wallet', ResetWallet],
    ['Remove Account of the last account', RemoveAccount],
  ])('%s', (_name, Screen) => {
    it('says nothing without records', async () => {
      await open(Screen);
      expect(notice()).toBeNull();
    });

    it.each([
      ['never approved', { state: 'preparing', createHash: undefined, createCost: undefined }],
      ['stopped before an approval', { state: 'stopped', createHash: undefined, createCost: undefined }],
      ['approved but never sent', { state: 'stopped', createCost: 0 }],
    ] as const)('says nothing for one that was %s', async (_case, change) => {
      seed(schedule(change));
      await open(Screen);
      expect(notice()).toBeNull();
    });

    // A removal is not recorded, so a removed one cannot be told apart.
    it.each(['starting', 'active', 'done', 'stopped', 'failed'] as const)('says one may be left for a %s one', async (state) => {
      seed(schedule({ state }));
      await open(Screen);
      expect(notice()).toBe(RESET_NOTICE);
    });

    it('counts a record without the cost of its approval', async () => {
      seed(schedule({ createCost: undefined }));
      await open(Screen);
      expect(notice()).toBe(RESET_NOTICE);
    });

    it('names the token allowance of a swap', async () => {
      seed(schedule(), schedule({ id: 'swap', action: swap }));
      await open(Screen);
      expect(notice()).toBe(`${SWAP_PERMISSIONS} ${REMOVE_FIRST}`);
    });

    it('counts other accounts and networks', async () => {
      seed(schedule({ owner: 'g1someone', chainId: 'onyx-1' }));
      await open(Screen);
      expect(notice()).toBe(RESET_NOTICE);
    });

    it.each([
      ['a read that fails', (): Promise<never> => Promise.reject(new Error('unreadable'))],
      ['a read that never ends', (): Promise<never> => new Promise<never>(() => undefined)],
    ])('says nothing and resets after %s', async (_case, get) => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      vi.spyOn(chrome.storage.local, 'get').mockImplementation(get);
      await open(Screen);
      expect(notice()).toBeNull();

      await click(Screen === ResetWallet ? 'Reset' : 'Remove');
      expect(mocks.clear).toHaveBeenCalledTimes(1);
    });

    it('says nothing for records it cannot make sense of', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      areas.local.set(AI_SCHEDULE_STORAGE_KEY, [null]);
      await open(Screen);
      expect(notice()).toBeNull();
    });

    it('keeps saying it through a failed reset and a retry, without the advice', async () => {
      seed(schedule({ action: swap }));
      await open(Screen);
      const button = Screen === ResetWallet ? 'Reset' : 'Remove';

      mocks.clear.mockImplementationOnce(failingClear);
      await click(button);
      expect(areas.local.has(AI_SCHEDULE_STORAGE_KEY)).toBe(false);
      expect(screen.getByText('Could not reset the wallet. Please try again.')).toBeTruthy();
      expect(notice()).toBe(`${SWAP_PERMISSIONS} ${FORGOTTEN}`);

      let finish: (isDone: boolean) => void = () => undefined;
      mocks.clear.mockImplementationOnce(() => {
        act(() => jotai.set(WalletState.resetStatus, 'PENDING'));
        return new Promise<boolean>((resolve) => {
          finish = resolve;
        });
      });
      await click(button);
      expect(notice()).toBe(`${SWAP_PERMISSIONS} ${FORGOTTEN}`);
      await act(async () => finish(true));
    });
  });

  it('does not tell a locked wallet to remove them first', async () => {
    mocks.params = { from: 'forgot-password' };
    mocks.wallet = null;
    mocks.currentAccount = null;
    seed(schedule());
    await open(ResetWallet);
    expect(notice()).toBe(`${PERMISSIONS} ${FORGOTTEN}`);
  });

  describe('Remove Account of one of several accounts', () => {
    const own = account('1', 'g1owner');
    const other = account('2', 'g1other');

    beforeEach(() => {
      mocks.wallet = { accounts: [own, other] };
      mocks.currentAccount = own;
    });

    it('tells about the schedules of that account only', async () => {
      seed(schedule());
      await open(RemoveAccount);
      await waitFor(() => expect(notice()).toBe(ACCOUNT_NOTICE));
    });

    it('says nothing for the schedules of another account', async () => {
      seed(schedule({ owner: 'g1other' }));
      await open(RemoveAccount);
      expect(notice()).toBeNull();
    });

    it.each(['PRIVATE_KEY', 'LEDGER'])('says nothing while a %s account can still sign for the address', async (type) => {
      mocks.wallet = { accounts: [own, account('3', 'g1owner', type), other] };
      seed(schedule());
      await open(RemoveAccount);
      expect(notice()).toBeNull();
    });

    it('says it when only an account that cannot use the AI keeps the address', async () => {
      mocks.wallet = { accounts: [own, account('3', 'g1owner', 'AIRGAP'), other] };
      seed(schedule());
      await open(RemoveAccount);
      expect(notice()).toBe(ACCOUNT_NOTICE);
    });

    it('keeps the text while the account is being removed', async () => {
      seed(schedule(), schedule({ id: 'theirs', owner: 'g1other' }));
      const rerender = await open(RemoveAccount);
      let finish: (isDone: boolean) => void = () => undefined;
      mocks.removeAccount.mockImplementationOnce(() => new Promise<boolean>((resolve) => {
        finish = resolve;
      }));
      await click('Remove');

      // The wallet as it is once saved, before the screen is left.
      mocks.wallet = { accounts: [other] };
      mocks.currentAccount = other;
      await rerender();
      expect(notice()).toBe(ACCOUNT_NOTICE);
      await act(async () => finish(true));
    });
  });
});
