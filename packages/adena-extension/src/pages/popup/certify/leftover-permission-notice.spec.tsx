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
  removeAccount: vi.fn(async (): Promise<string> => 'removed'),
  navigate: vi.fn(),
}));

vi.mock('@hooks/use-clear', () => ({ useClear: (): unknown => ({ clear: mocks.clear }) }));
vi.mock('@hooks/use-context', () => ({ useWalletContext: (): unknown => ({ wallet: mocks.wallet }) }));
vi.mock('@hooks/use-current-account', () => ({
  useCurrentAccount: (): unknown => ({ currentAccount: mocks.currentAccount }),
}));
vi.mock('@hooks/use-remove-account', () => ({
  useRemoveAccount: (): unknown => ({ removeAccount: mocks.removeAccount }),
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
const ALLOWANCE = 'their permissions, and what GnoSwap may spend of your tokens, may still be on chain.';
const UNREAD_NOTICE = `If you used AI schedules, ${ALLOWANCE} ${REMOVE_FIRST}`;
const UNREAD_FORGOTTEN_NOTICE = `If you used AI schedules, ${ALLOWANCE} ${FORGOTTEN}`;
const UNREAD_ACCOUNT_NOTICE = `If this account used AI schedules, ${ALLOWANCE} Adena can remove them only while it has this account, so remove them on their schedule cards first if you can.`;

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

  /** `detail` is the click's place in a quick series: 2 for the second click of a double click. */
  const click = async (name: string, detail = 1): Promise<void> => {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name }), { detail });
    });
    await settle();
  };

  /** Holds the storage answers back until told. */
  const deferRead = (): { finish: () => Promise<void>; fail: () => Promise<void> } => {
    const read = chrome.storage.local.get as (keys: unknown) => Promise<Record<string, unknown>>;
    let answer: () => void = () => undefined;
    let refuse: (error: Error) => void = () => undefined;
    const answered = new Promise<void>((resolve, reject) => {
      answer = resolve;
      refuse = reject;
    });
    vi.spyOn(chrome.storage.local, 'get').mockImplementation(((keys: unknown) => answered.then(() => read(keys))) as never);
    const then = async (settleRead: () => void): Promise<void> => {
      await act(async () => settleRead());
      await settle();
    };
    return { finish: () => then(answer), fail: () => then(() => refuse(new Error('unreadable'))) };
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
    // The only account is left for a reset to remove.
    mocks.removeAccount.mockReset().mockImplementation(async () =>
      ((mocks.wallet?.accounts.length ?? 0) > 1 ? 'removed' : 'last'));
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

    const button = Screen === ResetWallet ? 'Reset' : 'Remove';

    it('says nothing and resets at once after a read that fails', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      vi.spyOn(chrome.storage.local, 'get').mockImplementation(() => Promise.reject(new Error('unreadable')));
      await open(Screen);
      expect(notice()).toBeNull();

      await click(button);
      expect(mocks.clear).toHaveBeenCalledTimes(1);
    });

    describe('while the records are being read', () => {
      it('says nothing before a click', async () => {
        deferRead();
        await open(Screen);
        expect(notice()).toBeNull();
      });

      it('holds back one click to say what may be left', async () => {
        deferRead();
        await open(Screen);

        await click(button);
        expect(notice()).toBe(UNREAD_NOTICE);
        expect(mocks.clear).not.toHaveBeenCalled();
        expect(jotai.get(WalletState.state)).not.toBe('LOADING');
        expect((screen.getByRole('button', { name: button }) as HTMLButtonElement).disabled).toBe(false);

        // The read may never end.
        await click(button);
        expect(mocks.clear).toHaveBeenCalledTimes(1);
      });

      it.each([
        ['leftovers', [schedule()], RESET_NOTICE],
        ['nothing left', [], null],
      ])('shows the result of a read that ends with %s after that click', async (_case, records, result) => {
        seed(...records);
        const read = deferRead();
        await open(Screen);
        await click(button);

        await read.finish();
        expect(notice()).toBe(result);
        expect(mocks.clear).not.toHaveBeenCalled();

        await click(button);
        expect(mocks.clear).toHaveBeenCalledTimes(1);
      });

      it('takes the text away when that read fails', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const read = deferRead();
        await open(Screen);
        await click(button);

        await read.fail();
        expect(notice()).toBeNull();
        await click(button);
        expect(mocks.clear).toHaveBeenCalledTimes(1);
      });

      it('does not take the second click of a double click as read', async () => {
        deferRead();
        await open(Screen);

        await click(button, 1);
        await click(button, 2);
        await click(button, 3);
        expect(mocks.clear).not.toHaveBeenCalled();

        await click(button, 1);
        expect(mocks.clear).toHaveBeenCalledTimes(1);
      });

      it.each([
        ['before the warning', false],
        ['once the records are read', true],
      ])('confirms nothing by a held Enter key %s, and goes on with a fresh press', async (_case, isRead) => {
        const read = deferRead();
        await open(Screen);
        const confirm = (): HTMLElement => screen.getByRole('button', { name: button });
        // What a native button gets for one Enter press, held: a click with detail 0 for each keydown.
        // Each event on its own, as the repeats of a held key come with renders in between.
        const fire = (event: () => void): Promise<void> => act(async () => event());
        const press = async (repeats: number): Promise<void> => {
          await fire(() => fireEvent.keyDown(confirm(), { key: 'Enter' }));
          await fire(() => fireEvent.click(confirm(), { detail: 0 }));
          for (let index = 0; index < repeats; index += 1) {
            // Another key pressed and let go while Enter stays down.
            await fire(() => fireEvent.keyDown(confirm(), { key: 'Shift' }));
            await fire(() => fireEvent.keyUp(confirm(), { key: 'Shift' }));
            await fire(() => fireEvent.keyDown(confirm(), { key: 'Enter', repeat: true }));
            await fire(() => fireEvent.click(confirm(), { detail: 0 }));
          }
          await fire(() => fireEvent.keyUp(confirm(), { key: 'Enter' }));
          await settle();
        };

        if (isRead) {
          await click(button);
          await read.finish();
        }
        else {
          await press(3);
          expect(notice()).toBe(UNREAD_NOTICE);
        }
        expect(mocks.clear).not.toHaveBeenCalled();

        await press(0);
        expect(mocks.clear).toHaveBeenCalledTimes(1);
      });

      it('confirms nothing when Shift is let go while Enter of a Shift+Enter stays down', async () => {
        deferRead();
        await open(Screen);
        const confirm = (): HTMLElement => screen.getByRole('button', { name: button });
        const fire = (event: () => void): Promise<void> => act(async () => event());

        await fire(() => fireEvent.keyDown(confirm(), { key: 'Shift' }));
        await fire(() => fireEvent.keyDown(confirm(), { key: 'Enter', shiftKey: true }));
        await fire(() => fireEvent.click(confirm(), { detail: 0 }));
        expect(notice()).toBe(UNREAD_NOTICE);
        await fire(() => fireEvent.keyUp(confirm(), { key: 'Shift' }));
        await fire(() => fireEvent.keyDown(confirm(), { key: 'Enter', repeat: true }));
        await fire(() => fireEvent.click(confirm(), { detail: 0 }));
        await settle();
        expect(mocks.clear).not.toHaveBeenCalled();
      });

      it('confirms nothing by an Enter key held down before the button got the focus', async () => {
        deferRead();
        await open(Screen);
        const confirm = (): HTMLElement => screen.getByRole('button', { name: button });
        const fire = (event: () => void): Promise<void> => act(async () => event());

        // Its first keydown went elsewhere; only the repeats come to the button.
        for (let index = 0; index < 3; index += 1) {
          await fire(() => fireEvent.keyDown(confirm(), { key: 'Enter', repeat: true }));
          await fire(() => fireEvent.click(confirm(), { detail: 0 }));
        }
        await fire(() => fireEvent.keyUp(confirm(), { key: 'Enter' }));
        await settle();
        expect(mocks.clear).not.toHaveBeenCalled();

        await fire(() => fireEvent.keyDown(confirm(), { key: 'Enter' }));
        await fire(() => fireEvent.click(confirm(), { detail: 0 }));
        expect(notice()).toBe(UNREAD_NOTICE);
        expect(mocks.clear).not.toHaveBeenCalled();
      });

      it('takes a click without a key as a fresh press once a held Enter key left the button', async () => {
        deferRead();
        await open(Screen);
        const confirm = (): HTMLElement => screen.getByRole('button', { name: button });

        await act(async () => fireEvent.keyDown(confirm(), { key: 'Enter', repeat: true }));
        await act(async () => fireEvent.blur(confirm()));
        await click(button, 0);
        await click(button, 0);
        expect(mocks.clear).toHaveBeenCalledTimes(1);
      });

      it('takes a click without a key, such as from assistive software, as a fresh press', async () => {
        deferRead();
        await open(Screen);

        await click(button, 0);
        await click(button, 0);
        expect(mocks.clear).toHaveBeenCalledTimes(1);
      });

      it('does not hold back the retry of a failed reset', async () => {
        deferRead();
        jotai.set(WalletState.resetStatus, 'FAILED');
        await open(Screen);

        await click(button);
        expect(mocks.clear).toHaveBeenCalledTimes(1);
      });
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

  it('gives no advice to a locked wallet while the records are being read', async () => {
    mocks.params = { from: 'forgot-password' };
    mocks.wallet = null;
    mocks.currentAccount = null;
    deferRead();
    await open(ResetWallet);

    await click('Reset');
    expect(notice()).toBe(UNREAD_FORGOTTEN_NOTICE);
    expect(mocks.clear).not.toHaveBeenCalled();
  });

  describe('Remove Account of one of several accounts', () => {
    const own = account('1', 'g1owner');
    const other = account('2', 'g1other');

    beforeEach(() => {
      mocks.wallet = { accounts: [own, other] };
      mocks.currentAccount = own;
    });

    /** An account whose address takes until told. */
    const slow = (): { finish: () => Promise<void> } => {
      let answer: (address: string) => void = () => undefined;
      const address = new Promise<string>((resolve) => {
        answer = resolve;
      });
      const pending = { ...own, getAddress: (): Promise<string> => address };
      mocks.wallet = { accounts: [pending, other] };
      mocks.currentAccount = pending;
      return {
        finish: async (): Promise<void> => {
          await act(async () => answer('g1owner'));
          await settle();
        },
      };
    };

    it('holds back one click while the records are being read', async () => {
      deferRead();
      await open(RemoveAccount);

      await click('Remove');
      expect(notice()).toBe(UNREAD_ACCOUNT_NOTICE);
      expect(mocks.removeAccount).not.toHaveBeenCalled();
      expect(jotai.get(WalletState.state)).not.toBe('LOADING');

      await click('Remove');
      expect(mocks.removeAccount).toHaveBeenCalledTimes(1);
    });

    it('holds back one click while the address is being looked up', async () => {
      seed(schedule());
      const lookup = slow();
      await open(RemoveAccount);

      await click('Remove');
      expect(notice()).toBe(UNREAD_ACCOUNT_NOTICE);
      expect(mocks.removeAccount).not.toHaveBeenCalled();

      await lookup.finish();
      expect(notice()).toBe(ACCOUNT_NOTICE);
      await click('Remove');
      expect(mocks.removeAccount).toHaveBeenCalledTimes(1);
    });

    it('does not wait for the address when no schedule can have left anything', async () => {
      slow();
      await open(RemoveAccount);

      await click('Remove');
      expect(notice()).toBeNull();
      expect(mocks.removeAccount).toHaveBeenCalledTimes(1);
    });

    it('does not hold back a click after an address lookup that fails', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      seed(schedule());
      const broken = { ...own, getAddress: (): Promise<string> => Promise.reject(new Error('no address')) };
      mocks.wallet = { accounts: [broken, other] };
      mocks.currentAccount = broken;
      await open(RemoveAccount);

      await click('Remove');
      expect(notice()).toBeNull();
      expect(mocks.removeAccount).toHaveBeenCalledTimes(1);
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
      let finish: (result: string) => void = () => undefined;
      mocks.removeAccount.mockImplementationOnce(() => new Promise<string>((resolve) => {
        finish = resolve;
      }));
      await click('Remove');

      // The wallet as it is once saved, before the screen is left.
      mocks.wallet = { accounts: [other] };
      mocks.currentAccount = other;
      await rerender();
      expect(notice()).toBe(ACCOUNT_NOTICE);
      await act(async () => finish('removed'));
    });
  });

  describe('Remove Account after another window changed the accounts', () => {
    const own = account('1', 'g1owner');
    const other = account('2', 'g1other');
    const LIST_CHANGED = 'The account list has changed. Please try again.';

    /** The removal finds `accounts` stored instead, and the screen reads them again. */
    const changeTo = (accounts: TestAccount[], current: TestAccount): void => {
      mocks.removeAccount.mockImplementationOnce(async () => {
        mocks.wallet = { accounts };
        mocks.currentAccount = current;
        return 'list-changed';
      });
    };

    it('tells about a removal of the account it was opened for once there are others', async () => {
      seed(schedule());
      const rerender = await open(RemoveAccount);
      expect(notice()).toBe(RESET_NOTICE);
      // Reading the wallet again selects the stored current account.
      changeTo([own, other], other);

      await click('Remove');
      await rerender();

      expect(notice()).toBe(ACCOUNT_NOTICE);
      expect(screen.getByText(LIST_CHANGED)).toBeTruthy();
      expect(mocks.clear).not.toHaveBeenCalled();
    });

    it('tells about a reset once it is the last account', async () => {
      mocks.wallet = { accounts: [own, other] };
      mocks.currentAccount = own;
      seed(schedule());
      const rerender = await open(RemoveAccount);
      expect(notice()).toBe(ACCOUNT_NOTICE);
      changeTo([own], own);

      await click('Remove');
      await rerender();

      expect(notice()).toBe(RESET_NOTICE);
      expect(screen.getByText(LIST_CHANGED)).toBeTruthy();
      await click('Remove');
      expect(mocks.clear).toHaveBeenCalledTimes(1);
    });
  });
});
