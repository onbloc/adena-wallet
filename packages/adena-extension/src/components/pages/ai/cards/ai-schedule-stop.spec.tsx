import type { ScheduleCard } from '@adena-wallet/ai-sdk';
import { AiSchedule, aiScheduleId } from '@common/ai/ai-schedule';
import { AI_SCHEDULE_STORAGE_KEY } from '@common/ai/ai-schedule-store';
import { installFakeChrome, removeFakeChrome } from '@common/ai/testing/fake-chrome';
import { TM2Error } from '@gnolang/tm2-js-client';
import theme from '@styles/theme';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import { AiRunningSchedules } from '../ai-running-schedules';
import { AiScheduleCard } from './ai-schedule-card';

const OWNER = `g1${'q'.repeat(38)}`;
const TO = `g1${'p'.repeat(38)}`;
const identity = { chainId: 'onyx-1', owner: OWNER, signer: OWNER };
const NOT_STOPPED = /could not confirm that this schedule stopped/;
const NOT_REMOVED = /could not confirm that the permission was removed/;

const mocks = vi.hoisted(() => ({
  quote: vi.fn(),
  quoteRevoke: vi.fn(),
  sign: vi.fn(),
  broadcast: vi.fn(),
  hasSession: vi.fn(),
  readAccount: vi.fn(),
  accountSequence: vi.fn(),
}));
// The stop, the approval and the removal are the real ones.
vi.mock('@common/ai/start-ai-schedule', async importOriginal => ({
  ...(await importOriginal<object>()),
  quoteSchedule: mocks.quote,
  quoteRevoke: mocks.quoteRevoke,
  hasSession: mocks.hasSession,
}));
vi.mock('@common/ai/sign-ai-transaction', () => ({ signAiTransaction: mocks.sign }));
vi.mock('@common/ai/thread-results', () => ({ markThreadActed: vi.fn() }));
vi.mock('@hooks/ai/use-ai', () => ({
  useAi: (): unknown => ({
    account: { identity, session: { getSnapshot: (): unknown => ({ threadId: null }) } },
  }),
}));
vi.mock('@hooks/ai/use-ai-activities', () => ({ useAiActivities: (): unknown => [] }));
vi.mock('@hooks/ai/use-recipient-check', () => ({
  useRecipientCheck: () => (): unknown => [{ address: TO, sentCount: 2, complete: true, lookAlike: null }],
}));
vi.mock('@hooks/use-context', () => ({
  useAdenaContext: (): unknown => ({
    transactionService: {},
    transactionGasService: {},
    accountService: {
      getCurrentAccountId: async (): Promise<string> => {
        await mocks.readAccount();
        return 'a1';
      },
    },
    chainService: { getCurrentNetwork: async (): Promise<unknown> => ({ chainId: 'onyx-1', rpcUrl: '' }) },
  }),
  useWalletContext: (): unknown => ({ wallet: {}, gnoProvider: { getAccountSequence: mocks.accountSequence } }),
}));
vi.mock('@hooks/use-current-account', () => ({
  useCurrentAccount: (): unknown => ({ currentAccount: { id: 'a1', type: 'HD_WALLET' }, currentAddress: OWNER }),
}));
vi.mock('@hooks/use-link', () => ({ default: (): unknown => ({ openScannerLink: vi.fn() }) }));

const card: ScheduleCard = {
  kind: 'schedule',
  id: 'd1',
  expiresAt: Date.now() + 600_000,
  intervalSeconds: 60,
  checks: 60,
  maxRuns: 60,
  trigger: { kind: 'interval' },
  action: {
    kind: 'messages',
    messages: [{ type: '/bank.MsgSend', value: { from_address: OWNER, to_address: TO, amount: '1000000ugnot' } }],
  },
};
const schedule = (change: Partial<AiSchedule> = {}): AiSchedule => ({
  ...card,
  id: aiScheduleId(identity, 'd1'),
  chainId: 'onyx-1',
  owner: OWNER,
  gasWanted: 1,
  gasFee: 2000,
  maxDeposit: 0,
  accountId: 'a1',
  rpcUrl: '',
  sessionAddress: 's',
  sessionPublicKey: '',
  sessionExpiresAt: 0,
  state: 'active',
  nextSlot: 3,
  completed: 3,
  attempts: 0,
  createdAt: 0,
  updatedAt: 0,
  ...change,
});

const element = <AiScheduleCard card={card} chainId='onyx-1' latest canAsk onAsk={vi.fn()} onOpenLink={vi.fn()} />;

describe('stopping a schedule', () => {
  let areas: ReturnType<typeof installFakeChrome>;
  let posted: string[];
  /** What the background does with a stop, and what it answers. */
  let stop: () => Promise<unknown>;

  const store = (...schedules: AiSchedule[]): Promise<void> =>
    chrome.storage.local.set({ [AI_SCHEDULE_STORAGE_KEY]: schedules });
  const stopped = async (): Promise<unknown> => {
    await store(schedule({ state: 'stopped' }));
    return { stopped: true };
  };
  const stops = (): number => posted.filter(type => type.endsWith('STOP')).length;
  const show = (shown: React.ReactElement): ReturnType<typeof render> => render(
    <QueryClientProvider client={new QueryClient()}>
      <ThemeProvider theme={theme}>{shown}</ThemeProvider>
    </QueryClientProvider>,
  );
  const button = (): HTMLElement => screen.getByRole('button', { name: /^Stop(ping\.\.\.)?$/ });
  const press = async (): Promise<void> => {
    await act(async () => {
      fireEvent.click(button());
    });
  };

  beforeEach(() => {
    mocks.readAccount.mockReset();
    mocks.accountSequence.mockReset().mockResolvedValue(7);
    areas = installFakeChrome();
    posted = [];
    stop = stopped;
    mocks.hasSession.mockReset().mockResolvedValue(false);
    chrome.runtime.sendMessage = (async ({ type }: { type: string }) => {
      posted.push(type);
      return type.endsWith('STOP') ? stop() : undefined;
    }) as typeof chrome.runtime.sendMessage;
    areas.local.set(AI_SCHEDULE_STORAGE_KEY, [schedule()]);
    areas.local.set('ADENA_AI_CONSENTS', [OWNER]);
    areas.session.set('ENCRYPTED_PASSWORD', 'sealed');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    removeFakeChrome();
  });

  describe.each([
    ['the card', element],
    ['the running list', <AiRunningSchedules key='list' />],
  ])('from %s', (_, shown) => {
    const start = async (): Promise<void> => {
      show(shown);
      await screen.findByRole('button', { name: 'Stop' });
    };

    it('says nothing once it is stopped', async () => {
      await start();
      await press();
      await waitFor(() => expect(screen.queryByRole('button', { name: /^Stop/ })).toBeNull());
      expect(screen.queryByText(NOT_STOPPED)).toBeNull();
    });

    it.each<[string, () => Promise<unknown>]>([
      ['the background could not stop it', async () => ({ stopped: false })],
      ['the message is rejected', () => Promise.reject(new Error('No receiver'))],
      ['there is no answer', async () => undefined],
    ])('says that it may still run when %s, and stops it at the next try', async (__, answer) => {
      stop = answer;
      await start();
      await press();
      expect(screen.getByText(NOT_STOPPED)).toHaveAttribute('role', 'alert');
      expect(button()).toBeEnabled();

      stop = stopped;
      await press();
      await waitFor(() => expect(screen.queryByRole('button', { name: /^Stop/ })).toBeNull());
      expect(screen.queryByText(NOT_STOPPED)).toBeNull();
      expect(stops()).toBe(2);
    });

    it.each<[string, AiSchedule[], () => Promise<unknown>]>([
      ['it ended by itself', [schedule({ state: 'done' })], async () => ({ stopped: false })],
      ['another window stopped it', [schedule({ state: 'stopped' })], async () => ({ stopped: false })],
      ['its record is gone', [], async () => ({ stopped: false })],
      ['it was stopped and the answer got lost', [schedule({ state: 'stopped' })], () => Promise.reject(new Error('closed'))],
    ])('takes it as no error when %s', async (__, after, answer) => {
      stop = async () => {
        await store(...after);
        return answer();
      };
      await start();
      await press();
      await waitFor(() => expect(screen.queryByRole('button', { name: /^Stop/ })).toBeNull());
      expect(screen.queryByText(NOT_STOPPED)).toBeNull();
    });

    it('is not pressed twice, and is free again when the answer never comes', async () => {
      stop = () => new Promise(() => undefined);
      await start();
      vi.useFakeTimers();
      await press();
      expect(button()).toBeDisabled();
      await press();
      expect(stops()).toBe(1);
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(button()).toBeEnabled();
      expect(screen.getByText(NOT_STOPPED)).toHaveAttribute('role', 'alert');
    });

    it('is free again when the stored state cannot be read either', async () => {
      stop = () => new Promise(() => undefined);
      await start();
      chrome.storage.local.get = (() => new Promise(() => undefined)) as typeof chrome.storage.local.get;
      vi.useFakeTimers();
      await press();
      await act(() => vi.advanceTimersByTimeAsync(20_000));
      expect(button()).toBeEnabled();
      expect(screen.getByText(NOT_STOPPED)).toHaveAttribute('role', 'alert');
      await press();
      expect(stops()).toBe(2);
    });
  });

  /** A promise the test answers itself. */
  const deferred = <T,>(): { promise: Promise<T>; resolve: (value: T) => void } => {
    let resolve: (value: T) => void = () => undefined;
    const promise = new Promise<T>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  };
  const fee = { gasWanted: 1, gasFee: 3000 };
  /** As the node does: asks whether it may be sent, then answers when the test does. */
  const sentOnce = (answer: Promise<unknown>) => async (maySend: () => Promise<boolean>): Promise<unknown> => {
    await maySend();
    return answer;
  };

  /** Shows the draft, reviews it and presses Approve. The background answers with `approved`. */
  const approve = async (approved: Promise<unknown>): Promise<void> => {
    areas.local.set(AI_SCHEDULE_STORAGE_KEY, []);
    mocks.quote.mockResolvedValue({
      schedule: schedule({ state: 'preparing', createdAt: Date.now(), approveBy: Date.now() + 600_000 }),
      messages: [],
      fee,
      storageDeposit: 0,
      removed: 0,
      allowances: [],
    });
    chrome.runtime.sendMessage = (async ({ type }: { type: string }) => {
      posted.push(type);
      if (type.endsWith('STOP')) return stop();
      if (!type.endsWith('APPROVE')) return undefined;
      const reply = await approved as { accepted?: boolean };
      if (reply.accepted) await store(schedule({ state: 'starting', createHash: 'h' }));
      return reply;
    }) as typeof chrome.runtime.sendMessage;
    show(element);
    fireEvent.click(await screen.findByRole('button', { name: 'Review and sign' }));
    await screen.findByText('60.12 GNOT');
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
  };

  describe('when the approval is cancelled as the background accepts it', () => {
    /** Cancels once the record is `starting` and before the answer to the approval is there. */
    const cancel = async (): Promise<() => Promise<void>> => {
      const approved = deferred<unknown>();
      await approve(approved.promise);
      await waitFor(() => expect(posted.some(type => type.endsWith('APPROVE'))).toBe(true));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await act(async () => store(schedule({ state: 'starting' })));
      return async () => act(async () => approved.resolve({ accepted: true }));
    };
    const cancelLate = async (): Promise<void> => (await cancel())();

    beforeEach(() => {
      mocks.broadcast.mockReset();
      mocks.sign.mockReset().mockResolvedValue({ hash: 'h', broadcast: mocks.broadcast });
    });

    it('says nothing when it is stopped', async () => {
      await cancelLate();
      expect(await screen.findByText('Stopped')).toBeInTheDocument();
      expect(screen.queryByText(NOT_STOPPED)).toBeNull();
      expect(mocks.broadcast).not.toHaveBeenCalled();
    });

    it('says that it may still run when it could not be stopped', async () => {
      stop = async () => ({ stopped: false });
      await cancelLate();
      expect(await screen.findByText(NOT_STOPPED)).toHaveAttribute('role', 'alert');
      expect(mocks.broadcast).not.toHaveBeenCalled();

      stop = stopped;
      await press();
      expect(await screen.findByText('Stopped')).toBeInTheDocument();
      expect(screen.queryByText(NOT_STOPPED)).toBeNull();
    });

    it('keeps Stop busy while the automatic stop is under way', async () => {
      const answer = deferred<unknown>();
      stop = () => answer.promise;
      await cancelLate();
      expect(button()).toBeDisabled();
      expect(button()).toHaveTextContent('Stopping...');
      await press();
      expect(stops()).toBe(1);
      await act(async () => answer.resolve(await stopped()));
      expect(await screen.findByText('Stopped')).toBeInTheDocument();
    });

    it('does not send a second stop after one pressed before the answer', async () => {
      const answer = deferred<unknown>();
      stop = () => answer.promise;
      const accept = await cancel();
      await press();
      await accept();
      expect(stops()).toBe(1);
      expect(button()).toBeDisabled();
      await act(async () => answer.resolve({ stopped: false }));
      expect(await screen.findByText(NOT_STOPPED)).toBeInTheDocument();
      expect(button()).toBeEnabled();
    });
  });

  describe('once it is being sent', () => {
    const cancelButton = (): HTMLElement => screen.getByRole('button', { name: 'Cancel' });

    it('can be cancelled while it is signed, and not after', async () => {
      const signed = deferred<unknown>();
      const sent = deferred<unknown>();
      mocks.sign.mockReset().mockReturnValue(signed.promise);
      mocks.broadcast.mockReset().mockImplementation(sentOnce(sent.promise));
      await approve(Promise.resolve({ accepted: true }));
      expect(cancelButton()).toBeEnabled();

      await act(async () => signed.resolve({ hash: 'h', broadcast: mocks.broadcast }));
      await waitFor(() => expect(cancelButton()).toBeDisabled());
      expect(mocks.broadcast).toHaveBeenCalledOnce();

      await act(async () => {
        await store(schedule({ state: 'starting' }));
        sent.resolve({});
      });
      expect(await screen.findByRole('button', { name: 'Stop' })).toBeEnabled();
      expect(stops()).toBe(0);
    });

    /** Approves the removal of the permission left by a stopped schedule, up to its broadcast. */
    const remove = async (answer?: () => Promise<unknown>): Promise<() => Promise<void>> => {
      const over = schedule({ state: 'stopped' });
      const sent = deferred<unknown>();
      mocks.hasSession.mockResolvedValue(true);
      areas.local.set(AI_SCHEDULE_STORAGE_KEY, [over]);
      mocks.quoteRevoke.mockResolvedValue({
        schedule: over, messages: [], fee, storageDeposit: 0, removed: 1, allowances: [], quotedAt: Date.now(),
      });
      mocks.sign.mockReset().mockResolvedValue({ hash: 'h', sequence: 7, broadcast: mocks.broadcast });
      mocks.broadcast.mockReset().mockImplementation(async (maySend: () => Promise<boolean>) => {
        await maySend();
        return answer ? answer() : sent.promise;
      });
      show(element);
      fireEvent.click(await screen.findByRole('button', { name: 'Remove permission' }));
      await screen.findByText('0.003 GNOT');
      fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
      if (answer) return async () => undefined;
      await waitFor(() => expect(cancelButton()).toBeDisabled());
      expect(mocks.broadcast).toHaveBeenCalledOnce();
      return async () => act(async () => sent.resolve({}));
    };

    it('says that the removal is unconfirmed when its answer is lost and the permission is still found', async () => {
      await remove(() => Promise.reject(new Error('Failed to fetch')));
      expect(await screen.findByText(NOT_REMOVED)).toHaveAttribute('role', 'alert');
      expect(screen.queryByText(/Nothing was sent/)).toBeNull();
      expect(screen.queryByText(/still on chain/)).toBeNull();
    });

    /** Reads the chain again, as coming back to the window does. */
    const readAgain = async (): Promise<void> => {
      const reads = mocks.hasSession.mock.calls.length;
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(Date.now() + 60_000);
      await act(async () => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      });
      await waitFor(() => expect(mocks.hasSession.mock.calls.length).toBeGreaterThan(reads));
      await act(() => new Promise(resolve => setTimeout(resolve, 20)));
    };
    const loseTheAnswer = async (): Promise<void> => {
      await remove(() => Promise.reject(new Error('Failed to fetch')));
      await screen.findByText(NOT_REMOVED);
    };

    it.each([
      ['the account has not passed its sequence', 7],
      ['the sequence cannot be read', 0],
    ])('keeps a removal without an answer unconfirmed on later reads while %s', async (_, sequence) => {
      await loseTheAnswer();
      mocks.accountSequence.mockResolvedValue(sequence);
      await readAgain();
      expect(screen.getByText(NOT_REMOVED)).toBeInTheDocument();
      expect(screen.queryByText(/still on chain/)).toBeNull();
    });

    it('settles it once the account has passed its sequence and the permission is still there', async () => {
      await loseTheAnswer();
      mocks.accountSequence.mockResolvedValue(8);
      await readAgain();
      expect(await screen.findByText(/still on chain/)).toBeInTheDocument();
      expect(screen.queryByText(NOT_REMOVED)).toBeNull();
    });

    const openAgain = (): void => {
      cleanup();
      show(element);
    };
    const staysUnconfirmed = async (): Promise<void> => {
      expect(await screen.findByText(NOT_REMOVED)).toBeInTheDocument();
      expect(screen.queryByText(/still on chain/)).toBeNull();
    };
    const never = (): Promise<never> => new Promise(() => undefined);
    const stopped = (change: Partial<AiSchedule> = {}): void => {
      mocks.hasSession.mockResolvedValue(true);
      areas.local.set(AI_SCHEDULE_STORAGE_KEY, [schedule({ state: 'stopped', ...change })]);
      show(element);
    };

    it('remembers a removal without an answer when the chat is opened again', async () => {
      await loseTheAnswer();
      openAgain();
      await staysUnconfirmed();
    });

    it('remembers a removal that was still being sent when the chat was left', async () => {
      await remove();
      openAgain();
      await staysUnconfirmed();
    });

    it('does not warn about a removal while it is still being sent', async () => {
      await remove();
      await readAgain();
      expect(screen.queryByText(NOT_REMOVED)).toBeNull();
    });

    it('looks for the permission without the account when nothing was removed', async () => {
      mocks.accountSequence.mockImplementation(never);
      stopped();
      expect(await screen.findByRole('button', { name: 'Remove permission' })).toBeInTheDocument();
      expect(screen.getByText(/still on chain/)).toBeInTheDocument();
      expect(mocks.accountSequence).not.toHaveBeenCalled();
    });

    it('looks for the permission although the account of an open removal cannot be read in time', async () => {
      mocks.accountSequence.mockImplementation(never);
      vi.useFakeTimers();
      stopped({ openRemovals: [{ id: 'earlier', sequence: 7 }] });
      // Past the bound of the read. React draws between the acts, so it takes several.
      for (let passed = 0; passed < 5_000; passed += 500) await act(() => vi.advanceTimersByTimeAsync(500));
      expect(screen.getByRole('button', { name: 'Remove permission' })).toBeInTheDocument();
      expect(screen.getByText(NOT_REMOVED)).toBeInTheDocument();
    });

    it.each<[string, () => Promise<boolean>]>([
      ['fails', () => Promise.reject(new Error('No node'))],
      ['says no session, as an error of the node also does', async () => false],
    ])('keeps the warning of an open removal when the chat is opened again and the permission lookup %s', async (_, lookup) => {
      stopped({ openRemovals: [{ id: 'earlier', sequence: 7 }] });
      mocks.hasSession.mockImplementation(lookup);
      cleanup();
      show(element);
      await staysUnconfirmed();
    });

    it('offers no removal while the lookup finds no permission for an open one', async () => {
      stopped({ openRemovals: [{ id: 'earlier', sequence: 7 }] });
      mocks.hasSession.mockResolvedValue(false);
      cleanup();
      show(element);
      await staysUnconfirmed();
      expect(screen.queryByRole('button', { name: 'Remove permission' })).toBeNull();
    });

    it('keeps the warning until a lookup answers, also when the account has passed the open removal', async () => {
      mocks.accountSequence.mockResolvedValue(8);
      mocks.hasSession.mockRejectedValue(new Error('No node'));
      stopped({ openRemovals: [{ id: 'earlier', sequence: 7 }] });
      await staysUnconfirmed();

      mocks.hasSession.mockResolvedValue(true);
      await readAgain();
      expect(await screen.findByText(/still on chain/)).toBeInTheDocument();
      expect(screen.queryByText(NOT_REMOVED)).toBeNull();
    });

    it('drops the card once the account has passed an open removal and the permission is gone', async () => {
      mocks.accountSequence.mockResolvedValue(8);
      mocks.hasSession.mockResolvedValue(false);
      areas.local.set(AI_SCHEDULE_STORAGE_KEY, [schedule({ state: 'stopped', openRemovals: [{ id: 'earlier', sequence: 7 }] })]);
      show(element);
      await waitFor(() => expect(mocks.hasSession).toHaveBeenCalled());
      await act(() => new Promise(resolve => setTimeout(resolve, 50)));
      expect(screen.queryByText(NOT_REMOVED)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Remove permission' })).toBeNull();
    });

    it('tells that it is still on chain once the account has passed an open removal', async () => {
      mocks.accountSequence.mockResolvedValue(8);
      stopped({ openRemovals: [{ id: 'earlier', sequence: 7 }] });
      expect(await screen.findByText(/still on chain/)).toBeInTheDocument();
      expect(screen.queryByText(NOT_REMOVED)).toBeNull();
    });

    it('drops the removal when its answer is lost, once the account has passed it and the permission is gone', async () => {
      await remove(() => {
        mocks.hasSession.mockResolvedValue(false);
        return Promise.reject(new Error('Failed to fetch'));
      });
      // Not found alone proves nothing, as an error of the node reads the same.
      expect(await screen.findByText(NOT_REMOVED)).toBeInTheDocument();
      mocks.accountSequence.mockResolvedValue(8);
      await readAgain();
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove permission' })).toBeNull());
      expect(screen.queryByText(NOT_REMOVED)).toBeNull();
    });

    it('says that the network refused the removal when the node does', async () => {
      await remove(() => Promise.reject(new TM2Error('invalid sequence error')));
      expect(await screen.findByText(/network refused the removal/)).toHaveAttribute('role', 'alert');
      expect(screen.queryByText(/Nothing was sent/)).toBeNull();
      expect(screen.queryByText(NOT_REMOVED)).toBeNull();
    });

    describe('when the view is left while the device signs', () => {
      /** Presses Approve, leaves and then signs. Returns what the node was told on asking. */
      const leave = async (start: () => Promise<void>, aiTurnedOff: boolean): Promise<unknown[]> => {
        const { answers, sign } = await signing(start);
        if (aiTurnedOff) areas.local.set('ADENA_AI_CONSENTS', []);
        cleanup();
        await sign();
        return answers;
      };
      /** Presses Approve and waits for the device. */
      const signing = async (start: () => Promise<void>): Promise<{ answers: unknown[]; sign: () => Promise<void> }> => {
        const signed = deferred<unknown>();
        const answers: unknown[] = [];
        mocks.sign.mockReset().mockReturnValue(signed.promise);
        mocks.broadcast.mockReset().mockImplementation(async (maySend: () => Promise<boolean>) => {
          answers.push(await maySend());
          return {};
        });
        await start();
        await waitFor(() => expect(mocks.sign).toHaveBeenCalledOnce());
        const sign = async (): Promise<void> => {
          await act(async () => signed.resolve({ hash: 'h', broadcast: mocks.broadcast }));
          await settle();
        };
        return { answers, sign };
      };
      const settle = async (): Promise<void> => {
        await act(() => new Promise(resolve => setTimeout(resolve, 50)));
      };
      /** Holds back the settings read that leaving makes. */
      const holdSettings = (): (() => Promise<void>) => {
        const held = deferred<unknown>();
        const get = chrome.storage.local.get.bind(chrome.storage.local);
        vi.spyOn(chrome.storage.local, 'get').mockImplementationOnce((async (keys: string[]) => {
          await held.promise;
          return get(keys);
        }) as unknown as typeof chrome.storage.local.get);
        return async () => {
          await act(async () => held.resolve(undefined));
          await settle();
        };
      };
      const removal = async (): Promise<void> => {
        const over = schedule({ state: 'stopped' });
        mocks.hasSession.mockResolvedValue(true);
        areas.local.set(AI_SCHEDULE_STORAGE_KEY, [over]);
        mocks.quoteRevoke.mockResolvedValue({
          schedule: over, messages: [], fee, storageDeposit: 0, removed: 1, allowances: [], quotedAt: Date.now(),
        });
        show(element);
        fireEvent.click(await screen.findByRole('button', { name: 'Remove permission' }));
        await screen.findByText('0.003 GNOT');
        fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
      };

      it('still removes a permission when the AI was turned off', async () => {
        expect(await leave(removal, true)).toEqual([true]);
      });

      it('removes nothing when it was only left', async () => {
        expect(await leave(removal, false)).not.toContain(true);
      });

      it.each([true, false])('asks the node nothing until it is known why it was left, with the AI turned off: %s', async (aiTurnedOff) => {
        const { answers, sign } = await signing(removal);
        if (aiTurnedOff) areas.local.set('ADENA_AI_CONSENTS', []);
        const read = holdSettings();
        cleanup();
        await sign();
        expect(answers).toEqual([]);
        await read();
        expect(answers).toEqual([aiTurnedOff]);
      });

      it.each([true, false])('also when it is left while the wallet is read, with the AI turned off: %s', async (aiTurnedOff) => {
        const wallet = deferred<unknown>();
        mocks.readAccount.mockImplementationOnce(() => wallet.promise);
        const { answers, sign } = await signing(removal);
        await sign();
        expect(answers).toEqual([]);
        if (aiTurnedOff) areas.local.set('ADENA_AI_CONSENTS', []);
        const read = holdSettings();
        cleanup();
        await act(async () => wallet.resolve(undefined));
        await settle();
        expect(answers).toEqual([]);
        await read();
        expect(answers).toEqual([aiTurnedOff]);
      });

      it.each([true, false])('creates nothing, with the AI turned off: %s', async (aiTurnedOff) => {
        expect(await leave(() => approve(Promise.resolve({ accepted: true })), aiTurnedOff)).toEqual([]);
      });
    });

    it('cannot be cancelled either while a permission is removed', async () => {
      const finish = await remove();
      expect(cancelButton()).toBeDisabled();
      mocks.hasSession.mockResolvedValue(false);
      await finish();
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove permission' })).toBeNull());
      expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
      expect(screen.queryByText(NOT_REMOVED)).toBeNull();
    });

    it.each<[string, (late: Promise<unknown>) => Promise<unknown>]>([
      ['does not answer', late => late],
      ['fails', () => Promise.reject(new Error('No node'))],
    ])('closes the review and says that the removal is unconfirmed when the node %s', async (_, answer) => {
      const late = deferred<unknown>();
      const finish = await remove();
      mocks.hasSession.mockImplementation(() => answer(late.promise));
      vi.useFakeTimers();
      await finish();
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Remove permission' })).toBeEnabled();
      expect(screen.getByText(NOT_REMOVED)).toHaveAttribute('role', 'alert');
      expect(screen.queryByText(/still on chain/)).toBeNull();

      // Opening a retry reads nothing new, so nothing is known better than before.
      const stillUnconfirmed = (): void => {
        expect(screen.getByText(NOT_REMOVED)).toBeInTheDocument();
        expect(screen.queryByText(/still on chain/)).toBeNull();
      };
      vi.useRealTimers();
      fireEvent.click(screen.getByRole('button', { name: 'Remove permission' }));
      await screen.findByText('0.003 GNOT');
      stillUnconfirmed();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      stillUnconfirmed();

      // A read that answers settles it.
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(Date.now() + 60_000);
      mocks.hasSession.mockResolvedValue(true);
      await act(async () => {
        late.resolve(true);
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      });
      expect(await screen.findByText(/still on chain/)).toBeInTheDocument();
      expect(screen.queryByText(NOT_REMOVED)).toBeNull();
      focusManager.setFocused(undefined);
    });
  });
});
