import type { ScheduleDraft } from '@adena-wallet/ai-sdk';
import { SimulationRefusedError } from '@common/provider/gno/gno-provider';
import { TM2Error } from '@gnolang/tm2-js-client';

import { AiSchedule, totalUgnot } from './ai-schedule';
import { AI_SCHEDULE_STORAGE_KEY } from './ai-schedule-store';
import {
  AiScheduleWallet,
  approveSchedule,
  quoteRevoke,
  quoteSchedule,
  revokeSession,
  stopSchedule,
} from './start-ai-schedule';
import { installFakeChrome, removeFakeChrome } from './testing/fake-chrome';

const mocks = vi.hoisted(() => ({ sign: vi.fn(), broadcast: vi.fn(), release: vi.fn() }));
vi.mock('./sign-ai-transaction', () => ({ signAiTransaction: mocks.sign }));
vi.mock('./ai-login', () => ({ findSigningAccount: async () => ({ publicKey: new Uint8Array(33) }) }));
vi.mock('adena-module', async importOriginal => ({
  ...(await importOriginal<object>()),
  documentToDefaultTx: (document: unknown): unknown => document,
}));

const OWNER = `g1${'q'.repeat(38)}`;
const GNS = 'gno.land/r/gnoswap/gns.GNS';
const WUGNOT = 'gno.land/r/gnoland/wugnot.wugnot';
const ROUTER = 'g1vc883gshu5z7ytk5cdynhc8c2dh67pdp4cszkp';
const draft: ScheduleDraft = {
  id: 'd1',
  expiresAt: Date.now() + 600_000,
  intervalSeconds: 60,
  checks: 3,
  maxRuns: 3,
  trigger: { kind: 'interval' },
  action: {
    kind: 'messages',
    messages: [{ type: '/bank.MsgSend', value: { from_address: OWNER, to_address: `g1${'p'.repeat(38)}`, amount: '1000000ugnot' } }],
  },
};
const watch: ScheduleDraft = {
  ...draft,
  checks: 10,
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
const schedule = {
  id: 's1',
  chainId: 'onyx-1',
  owner: OWNER,
  sessionAddress: 'session',
  sessionPublicKey: `02${'11'.repeat(32)}`,
  sessionExpiresAt: 1_900_000_000,
  accountId: 'a1',
  rpcUrl: 'https://rpc',
  createdAt: Date.now(),
  approveBy: Date.now() + 600_000,
  state: 'preparing',
  completed: 0,
  nextSlot: 0,
  gasFee: 1000,
  maxDeposit: 0,
} as unknown as AiSchedule;

describe('starting a schedule', () => {
  let areas: ReturnType<typeof installFakeChrome>;
  let posted: { type: string }[];
  let accepted: unknown;
  let balance: number;
  let gas: () => number;
  let present: string[];
  let balanceOf: string;
  let accountSequence: number;
  let selected: { accountId: string; chainId: string; rpcUrl: string };
  let readingNetwork: (() => unknown) | null;
  const signing = {
    currentAccount: { id: 'a1' },
    rpcUrl: 'https://rpc',
    accountService: { getCurrentAccountId: async () => selected.accountId },
    chainService: {
      getCurrentNetwork: async () => {
        await readingNetwork?.();
        return selected;
      },
    },
    transactionService: { createDocument: async (_: unknown, chainId: string, msgs: unknown[]) => ({ chainId, msgs }) },
    transactionGasService: { simulateTx: async () => ({ gas_used: gas() }) },
    gnoProvider: {
      getGasPriceRatio: async () => 0.001,
      getBalance: async () => balance,
      getAccountSequence: async () => accountSequence,
      evaluateFunction: async (_: string, name: string, args: string[]) =>
        name === 'BalanceOf' ? { value: balanceOf, rest: '' } : { value: args[2], rest: '("2400" string)\n(undefined)' },
      getSession: async (_: string, address: string) => (present.includes(address) ? {} : null),
    },
    signer: OWNER,
  } as unknown as AiScheduleWallet;
  const quote = (input = draft) => quoteSchedule(signing, input, { chainId: 'onyx-1', owner: OWNER });
  const types = (): string[] => posted.map(({ type }) => type.replace('ADENA_AI_SCHEDULE_', ''));

  const store = async (state: AiSchedule['state'], record: object): Promise<void> => {
    const others = (areas.local.get(AI_SCHEDULE_STORAGE_KEY) as AiSchedule[] ?? []).filter(({ id }) => id !== 's1');
    await chrome.storage.local.set({ [AI_SCHEDULE_STORAGE_KEY]: [...others, { ...record, state }] });
  };
  /** A broadcast that was let through to a node, and what came of it. */
  const sentThen = (result: () => Promise<unknown>) => async (maySend: () => Promise<boolean>): Promise<unknown> => {
    if (!(await maySend())) throw new Error('held back');
    return result();
  };

  beforeEach(() => {
    areas = installFakeChrome();
    areas.local.set('ADENA_AI_CONSENTS', [OWNER]);
    posted = [];
    accepted = true;
    balance = 10_000_000;
    gas = (): number => 1_000_000;
    present = [];
    balanceOf = '9000';
    accountSequence = 7;
    selected = { accountId: 'a1', chainId: 'onyx-1', rpcUrl: 'https://rpc' };
    readingNetwork = null;
    areas.local.set('ADENA_AI_CONSENTS', [OWNER]);
    areas.session.set('ENCRYPTED_PASSWORD', 'sealed');
    let prepared: object = schedule;
    chrome.runtime.sendMessage = (async (message: { type: string }) => {
      posted.push(message);
      if (message.type.endsWith('PREPARE')) {
        const { draft: terms, limits } = message as unknown as { draft: object; limits: object };
        prepared = { ...schedule, ...terms, ...limits, id: 's1' };
        return { ok: true, schedule: prepared };
      }
      if (message.type.endsWith('APPROVE') && accepted === true) {
        const { hash: createHash } = message as unknown as { hash: string };
        await store('starting', { ...prepared, createHash });
      }
      return message.type.endsWith('APPROVE') ? { accepted } : undefined;
    }) as typeof chrome.runtime.sendMessage;
    mocks.sign.mockReset().mockResolvedValue({ hash: 'h', sequence: 7, broadcast: mocks.broadcast, release: mocks.release });
    mocks.broadcast.mockReset().mockImplementation(sentThen(async () => ({})));
    mocks.release.mockReset();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    removeFakeChrome();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const callOf = (message: unknown): Record<string, unknown> => (message as { value: Record<string, unknown> }).value;

  it('asks for a session that can only do its commands, within what all runs cost', async () => {
    const { messages } = await quote();
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      type: '/auth.m_create_session',
      value: { allow_paths: ['bank/send'], spend_limit: '3005943ugnot', spend_period: '0', expires_at: '1900000000' },
    });
  });

  it('names every realm it calls, and gives each call a deposit limit of its own', async () => {
    const call = (path: string) => ({
      type: '/vm.m_call' as const,
      value: { caller: OWNER, pkg_path: path, func: 'Tick', args: null, send: '', max_deposit: '' },
    });
    const made = await quote({ ...draft, action: { kind: 'messages', messages: [call('gno.land/r/a/x'), call('gno.land/r/a/y'), call('gno.land/r/a/x')] } });
    expect(callOf(made.messages[0]).allow_paths).toEqual(['vm/exec:gno.land/r/a/x', 'vm/exec:gno.land/r/a/y']);
    expect(made.schedule.maxDeposit).toBe(50_000);
    // Three runs of three calls, and the network fee of each run.
    expect(callOf(made.messages[0]).spend_limit).toBe(`${3 * (3 * 50_000 + made.schedule.gasFee)}ugnot`);
  });

  it('gives a swap an allowance for exactly its tokens, and its session only the router', async () => {
    const { messages, schedule: made, swap } = await quote(watch);
    expect(callOf(messages[0])).toMatchObject({ pkg_path: 'gno.land/r/gnoswap/gns', func: 'Approve', args: [ROUTER, '9000'] });
    expect(callOf(messages[1]).allow_paths).toEqual(['vm/exec:gno.land/r/gnoswap/router']);
    expect(made.tokenCap).toBe('9000');
    expect(swap).toEqual({ amount: '9000', output: '2400' });
  });

  it('keeps what other running swaps still need, and takes back what finished ones do not', async () => {
    const swap = { ...schedule, ...watch, tokenCap: '500' } as unknown as AiSchedule;
    const other = { kind: 'swap', inputToken: 'gno.land/r/a/t.T' };
    areas.local.set(AI_SCHEDULE_STORAGE_KEY, [
      { ...swap, id: 'run', state: 'active', sessionAddress: 'run' },
      { ...swap, id: 'over', state: 'done', sessionAddress: 'over', action: { ...watch.action, ...other } },
    ]);
    present = ['over', 'run'];
    balanceOf = '9500';
    const { messages, removed } = await quote({ ...watch, action: { ...watch.action, amount: '9000' } as ScheduleDraft['action'] });
    expect(removed).toBe(1);
    expect(messages.slice(1, 3).map(message => [callOf(message).pkg_path, callOf(message).args])).toEqual([
      ['gno.land/r/a/t', [ROUTER, '0']],
      ['gno.land/r/gnoswap/gns', [ROUTER, '9500']],
    ]);
  });

  it('asks for no approval of a swap far below the market', async () => {
    const item = (assetId: string, provider: string) => ({
      assetId, provider, price: '1', quoteCurrency: 'USD', status: 'fresh', priceAt: new Date().toISOString(),
    });
    vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ data: { items: [item('gno-land', 'CMC'), item(GNS, 'gnoswap')] } }) }));
    await expect(quoteSchedule(signing, watch, { chainId: 'gnoland-1', owner: OWNER })).rejects.toMatchObject({ reason: 'swap_rate' });
    vi.unstubAllGlobals();
    expect(posted).toEqual([]);
  });

  it('starts without the cleanup when a token refuses it', async () => {
    const over = { ...schedule, ...watch, id: 'over', state: 'done', sessionAddress: 'over', tokenCap: '5' } as unknown as AiSchedule;
    areas.local.set(AI_SCHEDULE_STORAGE_KEY, [over]);
    present = ['over'];
    let calls = 0;
    gas = (): number => {
      calls += 1;
      // The second estimate is the one with the cleanup.
      if (calls === 2) throw new SimulationRefusedError('paused');
      return 1_000_000;
    };
    const { messages, removed } = await quote();
    expect(removed).toBe(0);
    expect(messages.map(message => (message as { type: string }).type)).toEqual(['/auth.m_create_session']);
  });

  it.each<[string, Error, boolean]>([
    ['the token refuses it', new SimulationRefusedError('paused'), true],
    ['the connection is lost', new Error('offline'), false],
  ])('removes a permission without its allowance only when %s', async (_, error, removes) => {
    const over = { ...schedule, ...watch, id: 'over', state: 'done', tokenCap: '5' } as unknown as AiSchedule;
    let calls = 0;
    gas = (): number => {
      calls += 1;
      if (calls === 1) throw error;
      return 1_000_000;
    };
    if (removes) {
      expect(await quoteRevoke(signing, over)).toMatchObject({ keepsAllowance: true, messages: [{ type: '/auth.m_revoke_session' }] });
    }
    else {
      await expect(quoteRevoke(signing, over)).rejects.toMatchObject({ reason: 'fee' });
      expect(calls).toBe(1);
    }
  });

  it.each([['3000', 3], ['3001', 3]])('holds the tokens of all runs of a transfer (%s of 9000, %i times)', async (amount, maxRuns) => {
    const value = { caller: OWNER, pkg_path: 'gno.land/r/a/t', func: 'Transfer', args: [ROUTER, amount], send: '', max_deposit: '' };
    const made = quote({ ...draft, maxRuns, action: { kind: 'messages', messages: [{ type: '/vm.m_call', value }] } });
    if (amount === '3000') {
      await expect(made).resolves.toMatchObject({ allowances: [] });
    }
    else {
      await expect(made).rejects.toMatchObject({ reason: 'token_balance' });
      expect(posted).toEqual([]);
    }
  });

  it('adds up the transfers of one run, and starts nothing when the balance is unknown', async () => {
    const value = { caller: OWNER, pkg_path: 'gno.land/r/a/t', func: 'Transfer', args: [ROUTER, '1501'], send: '', max_deposit: '' };
    const twice = { type: '/vm.m_call' as const, value };
    const input: ScheduleDraft = { ...draft, action: { kind: 'messages', messages: [twice, twice] } };
    await expect(quote(input)).rejects.toMatchObject({ reason: 'token_balance' });
    balanceOf = 'unknown';
    await expect(quote(input)).rejects.toThrow();
    expect(posted).toEqual([]);
  });

  it('tells the background about every allowance it sets, also of a cleanup', async () => {
    const over = { ...schedule, ...watch, id: 'over', state: 'done', sessionAddress: 'over', tokenCap: '5' } as unknown as AiSchedule;
    areas.local.set(AI_SCHEDULE_STORAGE_KEY, [over]);
    present = ['over'];
    await approveSchedule(signing, await quote(), new AbortController().signal);
    expect(posted.find(({ type }) => type.endsWith('APPROVE'))).toMatchObject({ allowances: [GNS] });
  });

  it('tells the background what the approval itself costs', async () => {
    const made = await quote();
    await approveSchedule(signing, made, new AbortController().signal);
    expect(posted.find(({ type }) => type.endsWith('APPROVE'))).toMatchObject({ createCost: made.fee.gasFee + made.storageDeposit, createSequence: 7 });
  });

  it('does not lower the allowance of a swap approved after a cleanup was worked out', async () => {
    const over = { ...schedule, ...watch, id: 'over', state: 'done', tokenCap: '5' } as unknown as AiSchedule;
    const made = await quoteRevoke(signing, over);
    const swap = { ...over, id: 'new', state: 'starting', approvedAt: Date.now() };
    areas.local.set(AI_SCHEDULE_STORAGE_KEY, [over, swap]);
    await expect(revokeSession(signing, made, new AbortController().signal)).rejects.toMatchObject({ reason: 'refused' });
    expect(mocks.broadcast).not.toHaveBeenCalled();
    expect(mocks.release).toHaveBeenCalledOnce();

    areas.local.set(AI_SCHEDULE_STORAGE_KEY, [over, { ...swap, approvedAt: made.quotedAt - 1 }]);
    await revokeSession(signing, made, new AbortController().signal);
    expect(mocks.broadcast).toHaveBeenCalledOnce();
  });

  it('drops the key when it was made for another account', async () => {
    await expect(quoteSchedule(signing, draft, { chainId: 'other-1', owner: OWNER })).rejects.toMatchObject({ reason: 'refused' });
    expect(types()).toEqual(['PREPARE', 'DISCARD']);
  });

  it('makes no key for a swap of nothing', async () => {
    balanceOf = '0';
    await expect(quote(watch)).rejects.toMatchObject({ reason: 'token_balance' });
    expect(posted).toEqual([]);
  });

  it('says which limit the costs break', async () => {
    gas = (): number => 50_000_000_000;
    await expect(quote()).rejects.toMatchObject({ reason: 'limit', limit: 'total' });
    expect(posted).toEqual([]);
  });

  it('removes the sessions of finished schedules in the same transaction', async () => {
    const over = { ...schedule, ...draft, id: 's0', sessionAddress: 'old', state: 'done' } as AiSchedule;
    areas.local.set(AI_SCHEDULE_STORAGE_KEY, [
      over,
      { ...over, id: 'gone', sessionAddress: 'gone' },
      { ...over, id: 'other', owner: 'g1other', sessionAddress: 'old' },
      { ...over, id: 'run', state: 'active', sessionAddress: 'old' },
    ]);
    present = ['old'];
    const { messages } = await quote();
    expect(messages.map(message => (message as { type: string }).type))
      .toEqual(['/auth.m_revoke_session', '/auth.m_create_session']);
  });

  it('drops the key again when the balance does not cover everything', async () => {
    balance = 3_005_943;
    await expect(quote()).rejects.toMatchObject({ reason: 'balance' });
    expect(types()).toEqual(['PREPARE', 'DISCARD']);
  });

  it('makes no key when the fee is unknown', async () => {
    gas = (): number => 0;
    await expect(quote()).rejects.toMatchObject({ reason: 'fee' });
    expect(posted).toEqual([]);
  });

  it('tells that it is being sent only when nothing can refuse it any more', async () => {
    const made = await quote();
    const onSending = vi.fn(() => expect(mocks.broadcast).not.toHaveBeenCalled());
    mocks.sign.mockRejectedValueOnce(new Error('refused to sign'));
    await expect(approveSchedule(signing, made, new AbortController().signal, onSending)).rejects.toThrow();
    const controller = new AbortController();
    controller.abort();
    await expect(approveSchedule(signing, made, controller.signal, onSending)).rejects.toThrow();
    expect(onSending).not.toHaveBeenCalled();
    await approveSchedule(signing, made, new AbortController().signal, onSending);
    expect(onSending).toHaveBeenCalledOnce();
    expect(mocks.broadcast).toHaveBeenCalledOnce();
  });

  it('broadcasts only after the yes of the background', async () => {
    const made = await quote();
    accepted = false;
    await expect(approveSchedule(signing, made, new AbortController().signal)).rejects.toMatchObject({ reason: 'refused' });
    expect(mocks.broadcast).not.toHaveBeenCalled();
    // Nothing was saved, and the same transaction may be another approval's.
    expect(types()).not.toContain('UNSENT');
    expect(mocks.release).toHaveBeenCalledOnce();

    accepted = true;
    await approveSchedule(signing, made, new AbortController().signal);
    expect(mocks.broadcast).toHaveBeenCalledOnce();
    expect(types().slice(-2)).toEqual(['APPROVE', 'TICK']);
  });

  it('asks for no approval once it was cancelled', async () => {
    const made = await quote();
    const controller = new AbortController();
    controller.abort();
    await expect(approveSchedule(signing, made, controller.signal)).rejects.toMatchObject({ reason: 'cancelled' });
    expect(types()).not.toContain('APPROVE');
    expect(mocks.broadcast).not.toHaveBeenCalled();
  });

  it('stops it again when it was cancelled while the background said yes', async () => {
    const made = await quote();
    const controller = new AbortController();
    const send = chrome.runtime.sendMessage as unknown as (message: { type: string }) => Promise<unknown>;
    chrome.runtime.sendMessage = (async (message: { type: string }) => {
      if (message.type.endsWith('APPROVE')) controller.abort();
      return send(message);
    }) as unknown as typeof chrome.runtime.sendMessage;
    await expect(approveSchedule(signing, made, controller.signal)).rejects.toMatchObject({ reason: 'cancelled' });
    expect(types().slice(-3)).toEqual(['APPROVE', 'UNSENT', 'STOP']);
    expect(posted[posted.length - 2]).toMatchObject({ id: 's1', hash: 'h' });
    expect(mocks.broadcast).not.toHaveBeenCalled();
  });

  const stubPermissions = (getAll: () => Promise<unknown>): void => {
    vi.stubGlobal('browser', { permissions: { getAll } });
  };

  it.each<[string, () => void]>([
    ['the consent of the owner is removed', () => areas.local.set('ADENA_AI_CONSENTS', [])],
    ['Firefox takes its data consent back', () => stubPermissions(async () => ({ data_collection: [] }))],
    ['the permissions cannot be read', () => stubPermissions(() => Promise.reject(new Error('no')))],
  ])('sends nothing when %s before the yes of the background arrives', async (_, change) => {
    const made = await quote();
    const reached = vi.fn(async () => ({}));
    mocks.broadcast.mockImplementation(sentThen(reached));
    const send = chrome.runtime.sendMessage as unknown as (message: { type: string }) => Promise<unknown>;
    chrome.runtime.sendMessage = (async (message: { type: string }) => {
      if (message.type.endsWith('APPROVE')) change();
      return send(message);
    }) as unknown as typeof chrome.runtime.sendMessage;
    const onSending = vi.fn();
    await expect(approveSchedule(signing, made, new AbortController().signal, onSending))
      .rejects.toMatchObject({ reason: 'refused' });
    expect(types().slice(-2)).toEqual(['APPROVE', 'UNSENT']);
    expect(onSending).not.toHaveBeenCalled();
    expect(reached).not.toHaveBeenCalled();
    expect(mocks.release).toHaveBeenCalledOnce();
  });

  it('tells that nothing was sent when the APPROVE gets no answer', async () => {
    const made = await quote();
    const send = chrome.runtime.sendMessage as unknown as (message: { type: string }) => Promise<unknown>;
    chrome.runtime.sendMessage = (async (message: { type: string }) => {
      const reply = await send(message);
      if (message.type.endsWith('APPROVE')) throw new Error('port closed');
      return reply;
    }) as unknown as typeof chrome.runtime.sendMessage;
    await expect(approveSchedule(signing, made, new AbortController().signal)).rejects.toThrow('port closed');
    expect(posted).toContainEqual({ type: 'ADENA_AI_SCHEDULE_UNSENT', id: 's1', hash: 'h' });
    expect(mocks.broadcast).not.toHaveBeenCalled();
  });

  it.each<[string, () => Promise<unknown>]>([
    ['the background says no', async () => ({ stopped: false })],
    ['there is no answer', async () => undefined],
    ['the message is rejected', () => Promise.reject(new Error('closed'))],
    ['sending throws', () => {
      throw new Error('Extension context invalidated.');
    }],
  ])('takes the stored state for the truth about a stop when %s', async (_, answer) => {
    chrome.runtime.sendMessage = answer as unknown as typeof chrome.runtime.sendMessage;
    const stored = async (...states: AiSchedule['state'][]): Promise<boolean> => {
      areas.local.set(AI_SCHEDULE_STORAGE_KEY, states.map(state => ({ ...schedule, state })));
      return stopSchedule(schedule);
    };
    for (const state of ['done', 'stopped', 'failed'] as const) expect(await stored(state)).toBe(true);
    expect(await stored()).toBe(true);
    for (const state of ['starting', 'active'] as const) expect(await stored(state)).toBe(false);
    chrome.storage.local.get = (() => Promise.reject(new Error('no storage'))) as typeof chrome.storage.local.get;
    expect(await stopSchedule(schedule)).toBe(false);
  });

  it('sends nothing and waits for the stop when it was cancelled too late', async () => {
    const made = await quote();
    const controller = new AbortController();
    const send = chrome.runtime.sendMessage as unknown as (message: { type: string }) => Promise<unknown>;
    chrome.runtime.sendMessage = (async (message: { type: string }) => {
      if (message.type.endsWith('APPROVE')) controller.abort();
      return send(message);
    }) as unknown as typeof chrome.runtime.sendMessage;
    const onSending = vi.fn();
    const stop = vi.fn(async () => undefined);
    await expect(approveSchedule(signing, made, controller.signal, onSending, stop))
      .rejects.toMatchObject({ reason: 'cancelled' });
    expect(stop).toHaveBeenCalledWith(made.schedule);
    expect(onSending).not.toHaveBeenCalled();
    expect(mocks.broadcast).not.toHaveBeenCalled();
    expect(mocks.release).toHaveBeenCalledOnce();
  });

  it('leaves a broadcast that never answers to the background', async () => {
    const made = await quote();
    mocks.broadcast.mockImplementation(sentThen(() => new Promise(() => undefined)));
    vi.useFakeTimers();
    const approved = approveSchedule(signing, made, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(60_000);
    vi.useRealTimers();
    await approved;
    expect(types().slice(-2)).toEqual(['APPROVE', 'TICK']);
  }, 1_000);

  /** Settles the call with nothing but the time limits to end its waits. */
  const afterAMinute = async (task: () => Promise<unknown>): Promise<unknown> => {
    vi.useFakeTimers();
    const settled = task();
    settled.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(60_000);
    vi.useRealTimers();
    return settled;
  };

  it('does not wait for good for the background to look for a sent one', async () => {
    const made = await quote();
    const send = chrome.runtime.sendMessage as unknown as (message: { type: string }) => Promise<unknown>;
    chrome.runtime.sendMessage = (async (message: { type: string }) =>
      message.type.endsWith('TICK') ? new Promise(() => undefined) : send(message)
    ) as unknown as typeof chrome.runtime.sendMessage;
    await afterAMinute(() => approveSchedule(signing, made, new AbortController().signal));
    expect(mocks.release).toHaveBeenCalledOnce();
  }, 1_000);

  it('does not wait for good for a removal, and still tells why one was refused', async () => {
    const over = { ...schedule, ...draft, state: 'done' } as AiSchedule;
    areas.local.set(AI_SCHEDULE_STORAGE_KEY, [over]);
    const made = await quoteRevoke(signing, over);
    const revoke = (): Promise<unknown> => revokeSession(signing, made, new AbortController().signal);
    mocks.broadcast.mockImplementation(sentThen(() => new Promise(() => undefined)));
    await afterAMinute(revoke);
    mocks.broadcast.mockImplementation(sentThen(() => Promise.reject(new TM2Error('insufficient fee error'))));
    await expect(revoke()).rejects.toMatchObject({ reason: 'removal_rejected' });
  }, 1_000);

  it('leaves a broadcast without an answer to the background', async () => {
    mocks.broadcast.mockImplementation(sentThen(() => Promise.reject(new Error('timeout'))));
    await approveSchedule(signing, await quote(), new AbortController().signal);
    expect(types().slice(-2)).toEqual(['APPROVE', 'TICK']);
    expect(types()).not.toContain('UNSENT');
  });

  it('signs it for no longer than it can be approved', async () => {
    const made = await quote();
    await approveSchedule(signing, made, new AbortController().signal);
    expect(mocks.sign.mock.calls[0][1]).toMatchObject({ expiresAt: schedule.approveBy });
  });

  describe('the last check before each request', () => {
    let requests: number;
    /** Two nodes, of which the first does not answer. `change` comes before the request to `node`. */
    const changingBefore = (node: number, change: () => unknown): void => {
      mocks.broadcast.mockImplementation(async (maySend: () => Promise<boolean>) => {
        for (let at = 0; at < 2; at += 1) {
          if (at === node) await change();
          if (!(await maySend())) throw new Error('held back');
          requests += 1;
        }
        return {};
      });
    };
    const lock = (): Promise<void> => chrome.storage.session.remove('ENCRYPTED_PASSWORD');
    const stop = (): Promise<void> => store('stopped', schedule);
    const turnOff = (): Promise<void> => chrome.storage.local.set({ ADENA_AI_CONSENTS: [] });
    const account = (): void => {
      selected.accountId = 'a2';
    };
    const node = (): void => {
      selected.rpcUrl = 'https://other';
    };
    const chain = (): void => {
      selected.chainId = 'other-1';
    };
    const expire = (): void => {
      vi.spyOn(Date, 'now').mockReturnValue(schedule.approveBy ?? 0);
    };
    const walletChanges: [string, () => unknown][] = [
      ['the wallet is locked', lock],
      ['another account is selected', account],
      ['another node is selected', node],
      ['another network is selected', chain],
    ];
    const startChanges: [string, () => unknown][] = [
      ...walletChanges,
      ['it is stopped', stop],
      ['the AI is turned off', turnOff],
      ['the deadline passes', expire],
    ];

    beforeEach(() => {
      requests = 0;
    });

    it.each(startChanges)('creates nothing when %s after the yes', async (_, change) => {
      const made = await quote();
      const onSending = vi.fn();
      changingBefore(0, change);
      await expect(approveSchedule(signing, made, new AbortController().signal, onSending))
        .rejects.toMatchObject({ reason: 'refused' });
      expect(requests).toBe(0);
      expect(onSending).not.toHaveBeenCalled();
      expect(posted).toContainEqual({ type: 'ADENA_AI_SCHEDULE_UNSENT', id: 's1', hash: 'h' });
      expect(mocks.release).toHaveBeenCalledOnce();
    });

    it.each(startChanges)('does not try the second node when %s, and leaves the first to the background', async (_, change) => {
      const made = await quote();
      changingBefore(1, change);
      await approveSchedule(signing, made, new AbortController().signal);
      expect(requests).toBe(1);
      expect(types()).not.toContain('UNSENT');
      expect(types().slice(-1)).toEqual(['TICK']);
    });

    it('creates nothing when it is cancelled during the last check', async () => {
      const made = await quote();
      const controller = new AbortController();
      const cancel = vi.fn(async () => undefined);
      changingBefore(0, () => controller.abort());
      await expect(approveSchedule(signing, made, controller.signal, undefined, cancel))
        .rejects.toMatchObject({ reason: 'cancelled' });
      expect(requests).toBe(0);
      expect(cancel).toHaveBeenCalledOnce();
      expect(types()).toContain('UNSENT');
    });

    it('reads again what changed while the wallet was read', async () => {
      const made = await quote();
      changingBefore(0, () => {
        readingNetwork = () => {
          readingNetwork = null;
          return stop();
        };
      });
      await expect(approveSchedule(signing, made, new AbortController().signal)).rejects.toMatchObject({ reason: 'refused' });
      expect(requests).toBe(0);
    });

    const revokeDataConsent = (): void => {
      vi.stubGlobal('browser', { permissions: { getAll: async () => ({ data_collection: [] }) } });
    };

    it('creates nothing when Firefox took a consent back, also while the setting still says yes', async () => {
      const made = await quote();
      const reached = vi.fn(async () => ({}));
      mocks.broadcast.mockImplementation(sentThen(reached));
      revokeDataConsent();
      await expect(approveSchedule(signing, made, new AbortController().signal)).rejects.toMatchObject({ reason: 'refused' });
      expect(reached).not.toHaveBeenCalled();
      expect(areas.local.get('ADENA_AI_CONSENTS')).toEqual([OWNER]);
      vi.unstubAllGlobals();
    });

    it('reads again when Firefox takes a consent back during the reads', async () => {
      type Removed = (removed: { data_collection: string[] }) => void;
      const listeners = new Set<Removed>();
      vi.stubGlobal('browser', {
        permissions: {
          getAll: async () => ({}),
          onRemoved: {
            addListener: (listener: Removed) => listeners.add(listener),
            removeListener: (listener: Removed) => listeners.delete(listener),
          },
        },
      });
      const made = await quote();
      let reads = 0;
      readingNetwork = () => {
        reads += 1;
        if (reads === 1) listeners.forEach(listener => listener({ data_collection: ['locationInfo'] }));
      };
      await approveSchedule(signing, made, new AbortController().signal);
      expect(reads).toBe(2);
      expect(listeners.size).toBe(0);
      vi.unstubAllGlobals();
    });

    /** Made on another node, by an account that was added again since. */
    const removal = async (): Promise<() => Promise<unknown>> => {
      const over = { ...schedule, ...draft, state: 'done', rpcUrl: 'https://old', accountId: 'gone' } as AiSchedule;
      areas.local.set(AI_SCHEDULE_STORAGE_KEY, [over]);
      const made = await quoteRevoke(signing, over);
      return () => revokeSession(signing, made, new AbortController().signal);
    };

    it.each(walletChanges)('removes nothing when %s before it is sent', async (_, change) => {
      const revoke = await removal();
      changingBefore(0, change);
      await expect(revoke()).rejects.toMatchObject({ reason: 'refused' });
      expect(requests).toBe(0);
    });

    it.each(walletChanges)('does not try the second node for a removal when %s', async (_, change) => {
      const revoke = await removal();
      changingBefore(1, change);
      await revoke();
      expect(requests).toBe(1);
    });

    /** One node for each answer. A lost one leads on to the next, as the provider does. */
    const answering = (...answers: (() => Promise<unknown>)[]): void => {
      mocks.broadcast.mockImplementation(async (maySend: () => Promise<boolean>) => {
        let lostAnswer: unknown;
        for (const answer of answers) {
          if (!(await maySend())) throw new Error('held back');
          requests += 1;
          try {
            return await answer();
          }
          catch (error) {
            if ((error as Error).message !== 'Failed to fetch') throw error;
            lostAnswer = error;
          }
        }
        throw lostAnswer;
      });
    };
    const accepts = (): Promise<unknown> => Promise.resolve({});
    const loses = (): Promise<never> => Promise.reject(new Error('Failed to fetch'));
    const refuses = (): Promise<never> => Promise.reject(new TM2Error('invalid sequence error'));
    /** Such as a full or repeating mempool, or a wait for the block that took too long. */
    const fails = (): Promise<never> => Promise.reject(new Error('Tx already exists in cache'));

    it('confirms a removal that the node took', async () => {
      const revoke = await removal();
      answering(accepts);
      await expect(revoke()).resolves.toBeUndefined();
    });

    it.each<[string, (() => Promise<unknown>)[]]>([
      ['the answer is lost', [loses]],
      ['the first node lost the answer and the second one refuses', [loses, refuses]],
      ['the node answers with an error that is no verdict', [fails]],
    ])('leaves a removal unconfirmed when %s', async (_, answers) => {
      const revoke = await removal();
      answering(...answers);
      await expect(revoke()).resolves.toBeUndefined();
      expect(requests).toBe(answers.length);
    });

    it('reports a removal that the only node asked refused', async () => {
      const revoke = await removal();
      answering(refuses);
      await expect(revoke()).rejects.toMatchObject({ reason: 'removal_rejected', byChain: true });
    });

    it('leaves a creation to the background when the second node refuses what the first lost', async () => {
      const made = await quote();
      answering(loses, refuses);
      await approveSchedule(signing, made, new AbortController().signal);
      expect(types().slice(-1)).toEqual(['TICK']);
      expect(types()).not.toContain('UNSENT');
    });

    /** The sequences of the removals that are still open, in the order they were made. */
    const stored = (): number[] =>
      ((areas.local.get(AI_SCHEDULE_STORAGE_KEY) as AiSchedule[])[0].openRemovals ?? []).map(({ sequence }) => sequence);
    const open = (...sequences: number[]): Partial<AiSchedule> =>
      ({ openRemovals: sequences.map((sequence, index) => ({ id: `earlier-${index}`, sequence })) });
    /** A removal of an ended schedule whose record is kept, signed with sequence 7. */
    const kept = async (change: Partial<AiSchedule> = {}): Promise<() => Promise<unknown>> => {
      const over = { ...schedule, ...draft, state: 'done', ...change } as AiSchedule;
      areas.local.set(AI_SCHEDULE_STORAGE_KEY, [over]);
      const made = await quoteRevoke(signing, over);
      return () => revokeSession(signing, made, new AbortController().signal);
    };

    it('records the removal before its request', async () => {
      const revoke = await kept();
      let during: number[] = [];
      answering(async () => {
        during = stored();
      });
      await revoke();
      expect(during).toEqual([7]);
    });

    it.each<[string, (() => Promise<unknown>)[], number[], number[]]>([
      ['the node took it', [accepts], [], []],
      ['the node took a retry of an open one', [accepts], [7], [7]],
      ['the only node refused it', [refuses], [], []],
      ['a retry of an open one is refused', [refuses], [7], [7]],
      ['its answer is lost', [loses], [], [7]],
      ['the answer of a retry is lost', [loses], [9], [9, 7]],
    ])('keeps what is still open after %s', async (_, answers, before, after) => {
      const revoke = await kept(open(...before));
      answering(...answers);
      await revoke().catch(() => undefined);
      expect(stored()).toEqual(after);
    });

    it.each<[string, number[]]>([['a first removal', []], ['a retry of an open one', [7]]])(
      'keeps only what was open when %s is never sent', async (_, before) => {
        const revoke = await kept(open(...before));
        changingBefore(0, lock);
        await expect(revoke()).rejects.toMatchObject({ reason: 'refused' });
        expect(stored()).toEqual(before);
      });

    it('sends nothing when the record was dropped while the removal was signed', async () => {
      const revoke = await kept();
      const signed = await mocks.sign.getMockImplementation()?.();
      mocks.sign.mockImplementationOnce(async () => {
        areas.local.set(AI_SCHEDULE_STORAGE_KEY, []);
        return signed;
      });
      answering(accepts);
      await expect(revoke()).rejects.toMatchObject({ reason: 'refused' });
      expect(requests).toBe(0);
    });

    it('keeps a later removal without an answer when an earlier one with the same sequence is refused', async () => {
      const revoke = await kept();
      let refuse = (): void => undefined;
      const refusal = new Promise<void>((resolve) => {
        refuse = resolve;
      });
      let onAsked = (): void => undefined;
      const asked = new Promise<void>((resolve) => {
        onAsked = resolve;
      });
      mocks.broadcast
        .mockImplementationOnce(async (maySend: () => Promise<boolean>) => {
          if (!(await maySend())) throw new Error('held back');
          onAsked();
          await refusal;
          throw new TM2Error('invalid sequence error');
        })
        .mockImplementationOnce(sentThen(() => Promise.reject(new Error('Failed to fetch'))));
      const first = revoke().catch(error => error);
      await asked;
      await revoke();
      expect(stored()).toEqual([7, 7]);
      refuse();
      expect(await first).toMatchObject({ reason: 'removal_rejected' });
      expect(stored()).toEqual([7]);
    });

    /** The time is up while the wallet is still read for the first request, and that read says yes later. */
    const answeredTooLate = async (task: () => Promise<unknown>): Promise<void> => {
      let answer = (): void => undefined;
      let asked: Promise<boolean> | undefined;
      mocks.broadcast.mockImplementation(async (maySend: () => Promise<boolean>) => {
        await new Promise(resolve => setTimeout(resolve, 59_999));
        readingNetwork = () => new Promise<void>(resolve => (answer = resolve));
        asked = maySend();
        if (await asked) requests += 1;
        return {};
      });
      vi.useFakeTimers();
      const settled = expect(task()).rejects.toMatchObject({ reason: 'refused' });
      while (mocks.broadcast.mock.calls.length === 0) await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(60_000);
      vi.useRealTimers();
      await settled;
      // The change of the record makes the check read once more.
      readingNetwork = null;
      answer();
      await expect(asked).resolves.toBe(false);
      expect(requests).toBe(0);
    };

    it('creates nothing once it was told as not sent', async () => {
      const made = await quote();
      await answeredTooLate(() => approveSchedule(signing, made, new AbortController().signal));
      expect(types().slice(-1)).toEqual(['UNSENT']);
    }, 1_000);

    it('sends no removal once its record was dropped', async () => {
      await answeredTooLate(await kept());
      expect(stored()).toEqual([]);
    }, 1_000);

    it.each([0, 1])('removes a permission with the AI turned off before request %i', async (at) => {
      const revoke = await removal();
      changingBefore(at, turnOff);
      await revoke();
      expect(requests).toBe(2);
    });
  });

  describe('beside other schedules', () => {
    const REALM = 'gno.land/r/a/foo';
    const FOO = `${REALM}.FOO`;
    const swapOf = (amount: string, token = FOO): ScheduleDraft => ({
      ...draft,
      checks: 5,
      maxRuns: 5,
      action: { ...watch.action, inputToken: token, route: `${token}:${GNS}:3000`, outputToken: GNS, amount } as ScheduleDraft['action'],
    });
    const allOf: ScheduleDraft = { ...watch, action: swapOf('all').action };
    const transferOf = (amount: string, pkg_path = REALM): ScheduleDraft => ({
      ...draft,
      checks: 5,
      maxRuns: 5,
      action: {
        kind: 'messages',
        messages: [{ type: '/vm.m_call', value: { caller: OWNER, pkg_path, func: 'Transfer', args: [ROUTER, amount], send: '', max_deposit: '' } }],
      },
    });
    const stored = (input: ScheduleDraft, change: Partial<AiSchedule> = {}): AiSchedule =>
      ({ ...schedule, ...input, id: 'a', sessionAddress: 'a', state: 'active', ...change });
    const store = (...items: AiSchedule[]): void => {
      areas.local.set(AI_SCHEDULE_STORAGE_KEY, items);
    };
    /** Whether the token balance is just enough for the new schedule, with `held` kept for others. */
    const holdsBack = async (input: ScheduleDraft, need: number, held: number): Promise<void> => {
      balanceOf = String(need + held - 1);
      posted = [];
      await expect(quote(input)).rejects.toMatchObject({ reason: held ? 'token_reserved' : 'token_balance' });
      expect(posted).toEqual([]);
      balanceOf = String(need + held);
      await expect(quote(input)).resolves.toBeDefined();
    };

    it('keeps the tokens of a running swap for it', async () => {
      store(stored(swapOf('10'), { tokenCap: '50' }));
      balanceOf = '60';
      await expect(quote(swapOf('10'))).rejects.toMatchObject({ reason: 'token_reserved' });
      expect(posted).toEqual([]);
      await holdsBack(swapOf('10'), 50, 50);
    });

    it.each<[string, Partial<AiSchedule>, number]>([
      ['the runs left', { completed: 2, nextSlot: 2 }, 30],
      ['a run on its way too', { completed: 2, nextSlot: 3, pending: {} as AiSchedule['pending'] }, 30],
      ['no skipped interval', { completed: 1, nextSlot: 4 }, 10],
      ['no more than the runs it has', { checks: 10, completed: 3, nextSlot: 3 }, 20],
      ['all runs of one that is starting', { state: 'starting' }, 50],
      ['the run on its way of a stopped one', { state: 'stopped', completed: 1, pending: {} as AiSchedule['pending'] }, 10],
      ['nothing of a finished one', { state: 'done', completed: 3 }, 0],
      ['nothing of a failed one', { state: 'failed' }, 0],
      ['nothing of another owner', { owner: 'g1other' }, 0],
      ['nothing of another chain', { chainId: 'other-1' }, 0],
    ])('counts %s', async (_, change, held) => {
      store(stored(swapOf('10'), { tokenCap: '50', ...change }));
      await holdsBack(swapOf('10'), 50, held);
    });

    it('checks the tokens again for one approved while this was quoted', async () => {
      const send = chrome.runtime.sendMessage as unknown as (message: { type: string }) => Promise<unknown>;
      chrome.runtime.sendMessage = (async (message: { type: string }) => {
        if (message.type.endsWith('PREPARE')) store(stored(transferOf('10')));
        return send(message);
      }) as unknown as typeof chrome.runtime.sendMessage;
      balanceOf = '60';
      await expect(quote(swapOf('10'))).rejects.toMatchObject({ reason: 'token_reserved' });
      expect(types()).toEqual(['PREPARE', 'DISCARD']);
    });

    it('counts running transfers against a new swap', async () => {
      store(stored(transferOf('10'), { completed: 1, nextSlot: 1 }));
      await holdsBack(swapOf('10'), 50, 40);
    });

    it('counts running swaps against a new transfer', async () => {
      store(stored(swapOf('10'), { tokenCap: '50' }));
      await holdsBack(transferOf('10'), 50, 50);
    });

    it('counts running transfers against a new transfer, and only of the same token', async () => {
      store(stored(transferOf('10')), stored(transferOf('10', 'gno.land/r/a/bar'), { id: 'b' }));
      await holdsBack(transferOf('10'), 50, 50);
    });

    it('lets no transfer into what the router may spend', async () => {
      store(stored(transferOf('10')), stored(swapOf('3'), { id: 'b', tokenCap: '15' }));
      balanceOf = '1000';
      const { messages } = await quote(swapOf('10'));
      expect(callOf(messages[0])).toMatchObject({ func: 'Approve', args: [ROUTER, '65'] });
    });

    it('swaps everything only when no other schedule needs the token', async () => {
      store(stored(swapOf('10'), { tokenCap: '50' }));
      balanceOf = '1000';
      await expect(quote(allOf)).rejects.toMatchObject({ reason: 'token_reserved' });
      expect(posted).toEqual([]);
      balanceOf = '0';
      await expect(quote(allOf)).rejects.toMatchObject({ reason: 'token_balance' });
      store(stored(swapOf('10'), { tokenCap: '50', state: 'done' }));
      balanceOf = '1000';
      await expect(quote(allOf)).resolves.toMatchObject({ swap: { amount: '1000' } });
    });

    it('keeps what a running swap of everything may take', async () => {
      store(stored(allOf, { tokenCap: '60' }));
      await holdsBack(swapOf('10'), 50, 60);
    });

    it('keeps the GNOT of the runs left, also for their fees', async () => {
      const made = await quote();
      const need = totalUgnot(made.schedule) + BigInt(made.fee.gasFee) + BigInt(made.storageDeposit);
      // Two of three runs are left, each with 1 GNOT sent and a fee of 1000ugnot.
      store(stored(draft, { completed: 1, nextSlot: 1 }));
      balance = Number(need) + 2_002_000 - 1;
      await expect(quote()).rejects.toMatchObject({ reason: 'balance_reserved' });
      expect(types().slice(-2)).toEqual(['PREPARE', 'DISCARD']);
      balance += 1;
      await expect(quote()).resolves.toBeDefined();
      store(stored(draft, { state: 'done', completed: 3, nextSlot: 3 }));
      balance = Number(need);
      await expect(quote()).resolves.toBeDefined();
    });

    it.each<[AiSchedule['state'], number]>([['starting', 3_003_000], ['stopped', 0], ['failed', 0]])(
      'keeps the GNOT that creates a %s schedule while its place in the account is free',
      async (state, runs) => {
        const made = await quote();
        const need = Number(totalUgnot(made.schedule) + BigInt(made.fee.gasFee) + BigInt(made.storageDeposit));
        // Approved long ago, and still not in a block.
        store(stored(draft, { state, createCost: 5000, createSequence: 7, approvedAt: Date.now() - 86_400_000 }));
        balance = need + runs + 5000 - 1;
        await expect(quote()).rejects.toMatchObject({ reason: 'balance_reserved' });
        balance += 1;
        await expect(quote()).resolves.toBeDefined();
        // It is in a block, or another transaction took its place: the balance shows what it cost.
        accountSequence = 8;
        balance = need + runs;
        await expect(quote()).resolves.toBeDefined();
      },
    );

    it('keeps nothing for the creation of a schedule whose session was seen', async () => {
      const made = await quote();
      store(stored(draft, { state: 'stopped', createCost: 5000, createSequence: 7, startAt: Date.now() }));
      balance = Number(totalUgnot(made.schedule) + BigInt(made.fee.gasFee) + BigInt(made.storageDeposit));
      await expect(quote()).resolves.toBeDefined();
    });

    it('does not take wugnot for GNOT', async () => {
      const made = await quote();
      balance = Number(totalUgnot(made.schedule) + BigInt(made.fee.gasFee) + BigInt(made.storageDeposit)) + 5000;
      // Its 5 fees are all the GNOT it needs.
      store(stored(transferOf('1000000000', 'gno.land/r/gnoland/wugnot')));
      await expect(quote()).resolves.toBeDefined();
      // Sending GNOT takes no wugnot.
      store(stored(draft));
      balance = 10_000_000;
      await holdsBack(swapOf('10', WUGNOT), 50, 0);
    });
  });
});
