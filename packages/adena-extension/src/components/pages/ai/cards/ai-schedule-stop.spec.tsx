import type { ScheduleCard } from '@adena-wallet/ai-sdk';
import { AiSchedule, aiScheduleId } from '@common/ai/ai-schedule';
import { AI_SCHEDULE_STORAGE_KEY } from '@common/ai/ai-schedule-store';
import { installFakeChrome, removeFakeChrome } from '@common/ai/testing/fake-chrome';
import theme from '@styles/theme';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import { AiRunningSchedules } from '../ai-running-schedules';
import { AiScheduleCard } from './ai-schedule-card';

const OWNER = `g1${'q'.repeat(38)}`;
const TO = `g1${'p'.repeat(38)}`;
const identity = { chainId: 'onyx-1', owner: OWNER, signer: OWNER };
const NOT_STOPPED = /could not confirm that this schedule stopped/;

const mocks = vi.hoisted(() => ({ quote: vi.fn(), sign: vi.fn(), broadcast: vi.fn() }));
// The stop and the approval are the real ones.
vi.mock('@common/ai/start-ai-schedule', async importOriginal => ({
  ...(await importOriginal<object>()),
  quoteSchedule: mocks.quote,
  hasSession: async (): Promise<boolean> => false,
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
  useAdenaContext: (): unknown => ({ transactionService: {}, transactionGasService: {} }),
  useWalletContext: (): unknown => ({ wallet: {}, gnoProvider: {} }),
}));
vi.mock('@hooks/use-current-account', () => ({
  useCurrentAccount: (): unknown => ({ currentAccount: { type: 'HD_WALLET' }, currentAddress: OWNER }),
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
    areas = installFakeChrome();
    posted = [];
    stop = stopped;
    chrome.runtime.sendMessage = (async ({ type }: { type: string }) => {
      posted.push(type);
      return type.endsWith('STOP') ? stop() : undefined;
    }) as typeof chrome.runtime.sendMessage;
    areas.local.set(AI_SCHEDULE_STORAGE_KEY, [schedule()]);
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
  });

  describe('when the approval is cancelled as the background accepts it', () => {
    /** Cancels once the record is `starting` and before the answer to the approval is there. */
    const cancelLate = async (): Promise<void> => {
      let accept: () => void = () => undefined;
      areas.local.set(AI_SCHEDULE_STORAGE_KEY, []);
      mocks.quote.mockResolvedValue({
        schedule: schedule({ state: 'preparing', createdAt: Date.now() }),
        messages: [],
        fee: { gasWanted: 1, gasFee: 3000 },
        storageDeposit: 0,
        removed: 0,
        allowances: [],
      });
      mocks.sign.mockResolvedValue({ hash: 'h', broadcast: mocks.broadcast });
      chrome.runtime.sendMessage = (async ({ type }: { type: string }) => {
        posted.push(type);
        if (type.endsWith('STOP')) return stop();
        if (!type.endsWith('APPROVE')) return undefined;
        await new Promise<void>((resolve) => {
          accept = resolve;
        });
        return { accepted: true };
      }) as typeof chrome.runtime.sendMessage;
      show(element);
      fireEvent.click(await screen.findByRole('button', { name: 'Review and sign' }));
      await screen.findByText('60.12 GNOT');
      fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
      await waitFor(() => expect(posted.some(type => type.endsWith('APPROVE'))).toBe(true));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await act(async () => {
        await store(schedule({ state: 'starting' }));
        accept();
      });
    };

    beforeEach(() => mocks.broadcast.mockReset());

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
  });
});
