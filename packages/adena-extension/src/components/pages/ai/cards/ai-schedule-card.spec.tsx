import type { ChatMessage, ScheduleCard, TransactionRequest } from '@adena-wallet/ai-sdk';
import { AiActivity, toActivityItems } from '@common/ai/ai-activity';
import { AiSchedule, aiScheduleId } from '@common/ai/ai-schedule';
import { AI_SCHEDULE_STORAGE_KEY } from '@common/ai/ai-schedule-store';
import { checkRecipients } from '@common/ai/recipient-check';
import { installFakeChrome, removeFakeChrome } from '@common/ai/testing/fake-chrome';
import theme from '@styles/theme';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TransactionInfo } from '@types';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import { AiTurn } from '../ai-messages';
import { AiRunningSchedules } from '../ai-running-schedules';
import { AiScheduleCard } from './ai-schedule-card';

const OWNER = `g1${'q'.repeat(38)}`;
const TO = `g1${'p'.repeat(38)}`;
const GNS = 'gno.land/r/gnoswap/gns.GNS';
const WUGNOT = 'gno.land/r/gnoland/wugnot.wugnot';
const identity = { chainId: 'onyx-1', owner: OWNER, signer: OWNER };

const mocks = vi.hoisted(() => ({
  gnoProvider: {
    evaluateFunction: async (): Promise<unknown> => ({ value: '6', rest: '' }),
    getAccountSequence: async (): Promise<number> => 0,
  },
  quote: vi.fn(),
  approve: vi.fn(),
  discard: vi.fn(),
  stop: vi.fn(),
  revoke: vi.fn(),
  present: false,
  sentBefore: 0,
  check: null as null | ((request: { messages: unknown[] }) => unknown),
}));
vi.mock('@common/ai/start-ai-schedule', async importOriginal => ({
  ...(await importOriginal<object>()),
  quoteSchedule: mocks.quote,
  approveSchedule: mocks.approve,
  discardSchedule: mocks.discard,
  stopSchedule: mocks.stop,
  quoteRevoke: mocks.revoke,
  hasSession: async (): Promise<boolean> => mocks.present,
}));
const chat = vi.hoisted(() => ({ threadId: null as string | null, acted: vi.fn() }));
vi.mock('@common/ai/thread-results', () => ({ markThreadActed: chat.acted }));
vi.mock('@hooks/ai/use-ai', () => ({
  useAi: (): unknown => ({
    account: { identity, session: { getSnapshot: (): unknown => ({ threadId: chat.threadId }) } },
  }),
}));
vi.mock('@hooks/ai/use-ai-activities', () => ({ useAiActivities: (): unknown => [] }));
vi.mock('@hooks/ai/use-recipient-check', () => ({
  useRecipientCheck: () => (request: { messages: unknown[] }): unknown => mocks.check?.(request)
    ?? (request.messages.length === 0 ? [] : [{ address: TO, sentCount: mocks.sentBefore, complete: true, lookAlike: null }]),
}));
vi.mock('@hooks/use-context', () => ({
  useAdenaContext: (): unknown => ({ transactionService: {}, transactionGasService: {} }),
  useWalletContext: (): unknown => ({ wallet: {}, gnoProvider: mocks.gnoProvider }),
}));
vi.mock('@hooks/use-current-account', () => ({
  useCurrentAccount: (): unknown => ({ currentAccount: { type: 'HD_WALLET' }, currentAddress: OWNER }),
}));
vi.mock('@hooks/use-link', () => ({ default: (): unknown => ({ openScannerLink: vi.fn() }) }));

const card = (change: Partial<ScheduleCard> = {}): ScheduleCard => ({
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
  ...change,
});
const watch: Partial<ScheduleCard> = {
  intervalSeconds: 300,
  checks: 2016,
  maxRuns: 1,
  trigger: { kind: 'price', asset: 'gno-land', provider: 'CMC', direction: 'at_or_above', usd: '2' },
  action: {
    kind: 'swap',
    inputToken: GNS,
    outputToken: WUGNOT,
    amount: 'all',
    route: `${GNS}:${WUGNOT}:3000`,
    shares: '100',
    slippageBps: 50,
  },
};
const schedule = (change: Partial<AiSchedule> = {}): AiSchedule => ({
  ...card(),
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
  nextSlot: 5,
  completed: 3,
  attempts: 0,
  createdAt: 0,
  updatedAt: 0,
  ...change,
});

describe('AiScheduleCard', () => {
  let areas: ReturnType<typeof installFakeChrome>;
  const show = (element: React.ReactElement): ReturnType<typeof render> => render(
    <QueryClientProvider client={new QueryClient()}>
      <ThemeProvider theme={theme}>{element}</ThemeProvider>
    </QueryClientProvider>,
  );
  const showCard = (change?: Partial<ScheduleCard>): ReturnType<typeof render> =>
    show(<AiScheduleCard card={card(change)} chainId='onyx-1' latest canAsk onAsk={vi.fn()} onOpenLink={vi.fn()} />);

  beforeEach(() => {
    areas = installFakeChrome();
    vi.clearAllMocks();
    mocks.present = false;
    mocks.sentBefore = 2;
    mocks.check = null;
    mocks.quote.mockResolvedValue({ schedule: schedule({ state: 'preparing' }), messages: [], fee: { gasWanted: 1, gasFee: 3000 }, storageDeposit: 0, removed: 1 });
    mocks.approve.mockResolvedValue(undefined);
    mocks.discard.mockResolvedValue(undefined);
    mocks.stop.mockResolvedValue(true);
  });
  afterEach(() => {
    cleanup();
    removeFakeChrome();
  });

  it('shows every term and the most it can cost before it is approved', async () => {
    showCard();
    expect(await screen.findByText(TO)).toBeInTheDocument();
    expect(screen.getByText('Every minute')).toBeInTheDocument();
    expect(screen.getByText('60 over 59 minutes')).toBeInTheDocument();
    expect(screen.getByText(/signs every run without asking again/)).toBeInTheDocument();
    expect(mocks.quote).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Review and sign' }));
    expect(await screen.findByText('60.12 GNOT')).toBeInTheDocument();
    expect(screen.getByText('Old permissions removed')).toBeInTheDocument();
    expect(mocks.approve).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(mocks.approve).toHaveBeenCalledOnce());
    expect(mocks.discard).not.toHaveBeenCalled();
  });

  it('shows the condition, the swap and the most it can swap', async () => {
    mocks.quote.mockResolvedValue({
      schedule: schedule({ ...watch, state: 'preparing', maxDeposit: 50_000, tokenCap: '1500000' } as Partial<AiSchedule>),
      messages: [],
      fee: { gasWanted: 1, gasFee: 3000 },
      storageDeposit: 0,
      removed: 0,
      swap: { amount: '1500000', output: '360000' },
    });
    showCard(watch);
    expect(await screen.findByText('GNOT is $2 or more')).toBeInTheDocument();
    expect(screen.getByText('Every 5 minutes for 7 days')).toBeInTheDocument();
    expect(screen.getByText('All GNS you hold then')).toBeInTheDocument();
    expect(screen.getByText(/a price reached meanwhile is missed/)).toBeInTheDocument();
    expect(screen.getByText(/You get wugnot/)).toBeInTheDocument();
    expect(screen.getByText('100%: GNS → wugnot (0.3% pool)')).toBeInTheDocument();
    expect(screen.getByText('Not checked on this network')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Review and sign' }));
    expect(await screen.findByText('1.5 GNS')).toBeInTheDocument();
    expect(await screen.findByText('0.36 wugnot')).toBeInTheDocument();
  });

  it('does not take a token with the name of wrapped GNOT for it', async () => {
    const fake = 'gno.land/r/evil/x.wugnot';
    showCard({ ...watch, action: { ...watch.action, outputToken: fake, route: `${GNS}:${fake}:3000` } as ScheduleCard['action'] });
    expect(await screen.findByText(`100%: GNS → ${fake} (0.3% pool)`)).toBeInTheDocument();
    expect(screen.queryByText(/You get wugnot/)).toBeNull();
  });

  it('shows every command, and what the permission allows beyond them', async () => {
    const value = { caller: OWNER, pkg_path: 'gno.land/r/demo/x', func: 'Tick', args: ['7'], send: '', max_deposit: '' };
    showCard({ action: { kind: 'messages', messages: [{ type: '/vm.m_call', value }] } });
    expect(await screen.findByText('gno.land/r/demo/x')).toBeInTheDocument();
    expect(screen.getByText('Tick')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByText(/may call any function of gno.land\/r\/demo\/x/)).toBeInTheDocument();
  });

  it('goes on with the approval when the record changes to started meanwhile', async () => {
    let signal: AbortSignal | undefined;
    let finish: () => void = () => undefined;
    mocks.approve.mockImplementation((_: unknown, __: unknown, given: AbortSignal, onSending: () => void) => {
      signal = given;
      return new Promise<void>((resolve) => {
        finish = (): void => {
          onSending();
          resolve();
        };
      });
    });
    chat.threadId = 't1';
    showCard();
    fireEvent.click(await screen.findByRole('button', { name: 'Review and sign' }));
    await screen.findByText('60.12 GNOT');
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    areas.local.set(AI_SCHEDULE_STORAGE_KEY, [schedule({ state: 'starting' })]);
    await chrome.storage.local.set({ [AI_SCHEDULE_STORAGE_KEY]: [schedule({ state: 'starting' })] });
    await waitFor(() => expect(mocks.approve).toHaveBeenCalledOnce());
    expect(signal?.aborted).toBe(false);
    // Nothing is noted before it is sent. Another chat is open by then: the mark still goes to the card's chat.
    expect(chat.acted).not.toHaveBeenCalled();
    chat.threadId = 't2';
    finish();
    expect(await screen.findByText(/Waiting for the permission/)).toBeInTheDocument();
    await waitFor(() => expect(chat.acted).toHaveBeenCalledWith(undefined, 't1'));
    expect(signal?.aborted).toBe(false);
    expect(mocks.discard).not.toHaveBeenCalled();
  });

  it('says what the last check found', async () => {
    areas.local.set(AI_SCHEDULE_STORAGE_KEY, [
      schedule({ ...watch, completed: 0, lastCheck: { at: Date.now(), wait: 'not_met', price: '1.9' } } as Partial<AiSchedule>),
    ]);
    showCard(watch);
    expect(await screen.findByText(/\$1\.9, not met yet/)).toBeInTheDocument();
    expect(screen.getByText('0 of 1 run made')).toBeInTheDocument();
  });

  it('asks to check an address the account never sent to', async () => {
    mocks.sentBefore = 0;
    showCard();
    const button = await screen.findByRole('button', { name: 'Review and sign' });
    expect(button).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(button).toBeEnabled();
  });

  describe('with a token transfer', () => {
    const FOO = 'gno.land/r/demo/foo20';
    /** Shortens to the same text as TO. */
    const ALIKE = `g1pp${'z'.repeat(32)}pppp`;
    const transfer = (to: string): TransactionRequest['messages'][number] => ({
      type: '/vm.m_call',
      value: { caller: OWNER, pkg_path: FOO, func: 'Transfer', args: [to, '5'], send: '', max_deposit: '' },
    });
    const sentTo = (to: string): AiActivity => ({
      id: 'a',
      proposalId: 'earlier',
      chainId: 'onyx-1',
      owner: OWNER,
      state: 'confirmed',
      items: toActivityItems([transfer(to)]),
      hash: 'ab'.repeat(32),
      expiresAt: 0,
      createdAt: 0,
      updatedAt: 0,
    });
    const showTransfers = (
      recipients: string[],
      activities: AiActivity[] = [],
      transactions: TransactionInfo[] = [],
    ): void => {
      mocks.check = (request): unknown => checkRecipients(
        { owner: OWNER, messages: request.messages as TransactionRequest['messages'] },
        { transactions, complete: true },
        activities,
      );
      showCard({ action: { kind: 'messages', messages: recipients.map(transfer) } });
    };
    const button = (): Promise<HTMLElement> => screen.findByRole('button', { name: 'Review and sign' });

    it('has an unknown recipient checked before it is approved', async () => {
      showTransfers([TO]);
      expect(await screen.findByText('You have never sent GNOT to this address.')).toBeInTheDocument();
      expect(screen.getByText('New address')).toBeInTheDocument();
      expect(screen.getByText(TO)).toBeInTheDocument();
      expect(await button()).toBeDisabled();
      fireEvent.click(screen.getByRole('checkbox'));
      expect(await button()).toBeEnabled();
    });

    it('keeps asking after a token call to it that succeeded', async () => {
      showTransfers([TO], [sentTo(TO)]);
      expect(await screen.findByText('New address')).toBeInTheDocument();
      expect(screen.queryByText('Sent before')).toBeNull();
      expect(await button()).toBeDisabled();
    });

    it('tags a known recipient', async () => {
      showTransfers([TO], [], [{
        hash: 'cd'.repeat(32),
        logo: '',
        type: 'TRANSFER',
        typeName: 'Send',
        title: 'Send',
        status: 'SUCCESS',
        amount: { value: '1', denom: 'ugnot' },
        valueType: 'DEFAULT',
        date: '',
        originFrom: OWNER,
        originTo: TO,
      }]);
      expect(await screen.findByText('Sent before')).toBeInTheDocument();
      expect(screen.queryByText('New address')).toBeNull();
      expect(await button()).toBeEnabled();
    });

    it('warns of a recipient that looks like one of an earlier token call', async () => {
      showTransfers([ALIKE], [sentTo(TO)]);
      expect(await screen.findByText(/It starts and ends like an address from a previous transaction/)).toBeInTheDocument();
      expect(await button()).toBeDisabled();
    });

    it('has every unknown recipient of several messages checked', async () => {
      showTransfers([TO, `g1${'r'.repeat(38)}`]);
      expect(await screen.findByText('You have never sent GNOT to some of these addresses.')).toBeInTheDocument();
      expect(await button()).toBeDisabled();
    });

    it('is not made known by a transfer event in the history', async () => {
      showTransfers([TO], [], [{
        hash: 'cd'.repeat(32),
        logo: '',
        type: 'TRANSFER',
        typeName: 'Send',
        title: 'Send',
        status: 'SUCCESS',
        amount: { value: '1', denom: `${FOO}.FOO` },
        valueType: 'DEFAULT',
        date: '',
        originFrom: OWNER,
        originTo: TO,
      }]);
      expect(await screen.findByText('New address')).toBeInTheDocument();
      expect(await button()).toBeDisabled();
    });
  });

  it('drops the key when it is cancelled, refused or left', async () => {
    const review = async (): Promise<void> => {
      fireEvent.click(await screen.findByRole('button', { name: 'Review and sign' }));
      await screen.findByText('60.12 GNOT');
    };
    const { unmount } = showCard();
    await review();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mocks.discard).toHaveBeenCalledTimes(1);

    mocks.approve.mockRejectedValue(new Error('no'));
    await review();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(mocks.discard).toHaveBeenCalledTimes(2));

    await review();
    unmount();
    expect(mocks.discard).toHaveBeenCalledTimes(3);
  });

  it('drops a key that was made after the review was closed', async () => {
    let finish: (quote: unknown) => void = () => undefined;
    mocks.quote.mockReturnValue(new Promise((resolve) => {
      finish = resolve;
    }));
    showCard();
    fireEvent.click(await screen.findByRole('button', { name: 'Review and sign' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    finish({ schedule: schedule(), messages: [], fee: { gasWanted: 1, gasFee: 1 }, storageDeposit: 0, removed: 0 });
    await waitFor(() => expect(mocks.discard).toHaveBeenCalledOnce());
    expect(screen.getByRole('button', { name: 'Review and sign' })).toBeInTheDocument();
  });

  it.each<[string, Partial<ScheduleCard>, RegExp]>([
    ['expired', { expiresAt: Date.now() - 1 }, /out of date/],
    ['more often than once a minute', { intervalSeconds: 10 }, /once a minute at most/],
    ['over 100 GNOT', { checks: 101, maxRuns: 101 }, /100 GNOT at most/],
  ])('offers no approval for one that is %s', async (_, change, text) => {
    showCard(change);
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  describe('once the deadline of the quoted one passes', () => {
    const quoteUntil = (approveBy: number): void => {
      mocks.quote.mockResolvedValue({
        schedule: schedule({ state: 'preparing', approveBy }), messages: [], fee: { gasWanted: 1, gasFee: 3000 }, storageDeposit: 0, removed: 0,
      });
    };
    const review = async (change?: Partial<ScheduleCard>): Promise<void> => {
      showCard(change);
      fireEvent.click(await screen.findByRole('button', { name: 'Review and sign' }));
    };

    /** Once the review is up, so that no machine is too slow for the deadline. */
    const passDeadline = (deadline: number): void => {
      vi.spyOn(Date, 'now').mockReturnValue(deadline);
    };

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('shows it as expired and drops what was quoted', async () => {
      const expiresAt = Date.now() + 600_000;
      quoteUntil(expiresAt);
      await review({ expiresAt });
      const approve = await screen.findByRole('button', { name: 'Approve' });
      passDeadline(expiresAt);
      expect(await screen.findByText(/out of date/, {}, { timeout: 4_000 })).toBeInTheDocument();
      expect(approve).not.toBeInTheDocument();
      expect(mocks.discard).toHaveBeenCalledOnce();
      expect(mocks.approve).not.toHaveBeenCalled();
    });

    it('says that only the review expired while the proposal is still valid', async () => {
      const approveBy = Date.now() + 60_000;
      quoteUntil(approveBy);
      await review();
      await screen.findByRole('button', { name: 'Approve' });
      passDeadline(approveBy);
      expect(await screen.findByText(/review expired/, {}, { timeout: 4_000 })).toBeInTheDocument();
      expect(screen.queryByText(/out of date/)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
      expect(mocks.discard).toHaveBeenCalledOnce();

      quoteUntil(Date.now() + 600_000);
      fireEvent.click(screen.getByRole('button', { name: 'Review and sign' }));
      expect(screen.queryByText(/review expired/)).toBeNull();
    });

    it('keeps the review of one that is being sent', async () => {
      const approveBy = Date.now() + 60_000;
      quoteUntil(approveBy);
      mocks.approve.mockReturnValue(new Promise(() => undefined));
      await review();
      fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
      passDeadline(approveBy + 1);
      await act(() => new Promise(resolve => setTimeout(resolve, 2_200)));
      expect(screen.queryByText(/out of date/)).toBeNull();
      expect(mocks.discard).not.toHaveBeenCalled();
    });
  });

  it('shows its progress and stops, also from the home', async () => {
    areas.local.set(AI_SCHEDULE_STORAGE_KEY, [schedule()]);
    showCard();
    expect(await screen.findByText('3 of 60 runs made, 2 skipped')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    cleanup();
    show(<AiRunningSchedules />);
    fireEvent.click(await screen.findByRole('button', { name: 'Stop' }));
    expect(mocks.stop).toHaveBeenCalledTimes(2);
  });

  it('says that nothing was started when the approval was never sent', async () => {
    areas.local.set(AI_SCHEDULE_STORAGE_KEY, [schedule({ state: 'stopped', completed: 0, nextSlot: 0, createCost: 0 })]);
    showCard();
    expect(await screen.findByText('Nothing was started. Ask the AI for a new one.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Review and sign' })).toBeNull();
  });

  it('cannot be approved again once it is over', async () => {
    mocks.present = true;
    areas.local.set(AI_SCHEDULE_STORAGE_KEY, [schedule({ state: 'failed', reason: 'insufficient_funds' })]);
    showCard();
    expect(await screen.findByText(/not enough GNOT for the next run/)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Remove permission' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Review and sign' })).toBeNull();
  });

  it('says so when the token keeps the allowance', async () => {
    mocks.present = true;
    const over = schedule({ ...watch, state: 'done' } as Partial<AiSchedule>);
    areas.local.set(AI_SCHEDULE_STORAGE_KEY, [over]);
    mocks.revoke.mockResolvedValue({ schedule: over, messages: [], fee: { gasWanted: 1, gasFee: 1 }, storageDeposit: 0, removed: 1, keepsAllowance: true });
    showCard(watch);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove permission' }));
    expect(await screen.findByText(/only the permission is removed/)).toBeInTheDocument();
  });

  describe('a card that changes under the same id', () => {
    const value = { caller: OWNER, pkg_path: 'gno.land/r/demo/x', func: 'Tick', args: null, send: '', max_deposit: '' };
    const first = card();
    const other: ScheduleCard = {
      ...first,
      action: {
        kind: 'messages',
        messages: [
          { type: '/bank.MsgSend', value: { from_address: OWNER, to_address: TO, amount: '1500000ugnot' } },
          { type: '/vm.m_call', value },
        ],
      },
    };
    const element = (shown: ScheduleCard): React.ReactElement =>
      <AiScheduleCard card={shown} chainId='onyx-1' latest canAsk onAsk={vi.fn()} onOpenLink={vi.fn()} />;
    /** As the chat shows it, where the message keeps its id. */
    const inChat = (shown: ScheduleCard): React.ReactElement => (
      <AiTurn
        messages={[{ kind: 'card', id: 'm1', card: shown } satisfies ChatMessage]}
        renderProposal={() => null}
        renderCard={held => element(held as ScheduleCard)}
      />
    );
    const showSwappable = (shown: React.ReactElement): ((next: React.ReactElement) => void) => {
      const client = new QueryClient();
      const wrap = (child: React.ReactElement): React.ReactElement => (
        <QueryClientProvider client={client}><ThemeProvider theme={theme}>{child}</ThemeProvider></QueryClientProvider>
      );
      const { rerender } = render(wrap(shown));
      return next => rerender(wrap(next));
    };
    const quoteOf = (terms: Partial<AiSchedule> = {}): unknown => ({
      schedule: schedule({ ...first, id: aiScheduleId(identity, 'd1'), state: 'preparing', ...terms } as Partial<AiSchedule>),
      messages: [],
      fee: { gasWanted: 1, gasFee: 3000 },
      storageDeposit: 0,
      removed: 0,
    });
    const holdQuote = (): ((quote: unknown) => Promise<void>) => {
      let finish: (quote: unknown) => void = () => undefined;
      mocks.quote.mockReturnValue(new Promise((resolve) => {
        finish = resolve;
      }));
      return async quote => act(async () => finish(quote));
    };
    const check = async (): Promise<void> => {
      fireEvent.click(await screen.findByRole('checkbox'));
      fireEvent.click(screen.getByRole('button', { name: 'Review and sign' }));
    };
    const expectStartedAnew = async (): Promise<void> => {
      expect(await screen.findByText('1.5 GNOT')).toBeInTheDocument();
      expect(screen.getByRole('checkbox')).not.toBeChecked();
      expect(screen.getByRole('button', { name: 'Review and sign' })).toBeDisabled();
      expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
      expect(screen.queryByLabelText('Limits')).toBeNull();
    };

    beforeEach(() => {
      mocks.sentBefore = 0;
      mocks.quote.mockResolvedValue(quoteOf());
    });

    it('starts anew before the quote arrived, and drops it when it does', async () => {
      const finish = holdQuote();
      const swap = showSwappable(inChat(first));
      await check();
      swap(inChat(other));
      await expectStartedAnew();
      await finish(quoteOf());
      expect(mocks.discard).toHaveBeenCalledOnce();
      expect(screen.queryByLabelText('Limits')).toBeNull();
    });

    it('starts anew after the quote arrived, and drops it', async () => {
      const swap = showSwappable(inChat(first));
      await check();
      await screen.findByText('60.12 GNOT');
      swap(inChat(other));
      await expectStartedAnew();
      expect(mocks.discard).toHaveBeenCalledOnce();
    });

    it('keeps the review of an equal card', async () => {
      const swap = showSwappable(inChat(first));
      await check();
      await screen.findByText('60.12 GNOT');
      swap(inChat(JSON.parse(JSON.stringify(first))));
      expect(screen.getByRole('checkbox')).toBeChecked();
      expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled();
      expect(screen.getByText('60.12 GNOT')).toBeInTheDocument();
      expect(mocks.quote).toHaveBeenCalledOnce();
      expect(mocks.discard).not.toHaveBeenCalled();
    });

    it('shows the terms that are quoted, also before the quote arrived', async () => {
      const finish = holdQuote();
      const swap = showSwappable(element(first));
      await check();
      swap(element(other));
      const expectFirst = (): void => {
        expect(screen.getByText('1 GNOT')).toBeInTheDocument();
        expect(screen.queryByText('1.5 GNOT')).toBeNull();
        expect(screen.queryByText(/may call any function/)).toBeNull();
      };
      expectFirst();
      await finish(quoteOf());
      expectFirst();
    });

    it('draws the terms of the quote, not of a card that cannot run', async () => {
      mocks.quote.mockResolvedValue(quoteOf({ intervalSeconds: 120 }));
      const swap = showSwappable(element(first));
      await check();
      expect(await screen.findByText('Every 2 minutes')).toBeInTheDocument();
      swap(element({ ...other, intervalSeconds: 10 }));
      expect(screen.getByText('Every 2 minutes')).toBeInTheDocument();
      expect(screen.getByText('1 GNOT')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
    });

    const approveFirst = async (): Promise<(next: React.ReactElement) => void> => {
      const swap = showSwappable(inChat(first));
      await check();
      await screen.findByText('60.12 GNOT');
      fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
      return swap;
    };

    it('stops an approval that is not sent yet, and drops its key', async () => {
      // Like `approveSchedule`, which throws once aborted and before anything is sent.
      mocks.approve.mockImplementation((_: unknown, __: unknown, signal: AbortSignal) =>
        new Promise<void>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('cancelled')));
        }));
      const swap = await approveFirst();
      await act(async () => swap(inChat(other)));
      await expectStartedAnew();
      expect(mocks.discard).toHaveBeenCalledOnce();
    });

    it('shows the schedule of an approval that was sent before the card changed', async () => {
      mocks.approve.mockImplementation(async () => {
        await chrome.storage.local.set({ [AI_SCHEDULE_STORAGE_KEY]: [schedule({ state: 'starting' })] });
        await new Promise<void>(() => undefined);
      });
      const swap = await approveFirst();
      swap(inChat(other));
      expect(await screen.findByText(/Waiting for the permission/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Review and sign' })).toBeNull();
    });
  });
});
