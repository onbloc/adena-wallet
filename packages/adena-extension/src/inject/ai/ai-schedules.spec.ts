// @vitest-environment node
import type { ScheduleDraft } from '@adena-wallet/ai-sdk';
import type { AiSchedule } from '@common/ai/ai-schedule';
import {
  AI_SCHEDULE_SECRETS_STORAGE_KEY,
  AI_SCHEDULE_STORAGE_KEY,
  readSchedules,
  reencryptSchedules,
} from '@common/ai/ai-schedule-store';
import { ScheduleRunError, ScheduleWaitError, TriggerCheck } from '@common/ai/schedule-run';
import { installFakeChrome, removeFakeChrome } from '@common/ai/testing/fake-chrome';

import { AiSchedules } from './ai-schedules';
import type { AiWalletContext } from './ai-transactions';

vi.mock('adena-module', async (importOriginal) => {
  const { withFastAead } = await import('@inject/agent-host/agent-host-test-aead');
  return withFastAead(await importOriginal<typeof import('adena-module')>());
});

const OWNER = `g1${'q'.repeat(38)}`;
const TO = `g1${'p'.repeat(38)}`;
const LIMITS = { gasWanted: 1_000_000, gasFee: 1_000, maxDeposit: 0 };
const GNS = 'gno.land/r/gnoswap/gns.GNS';
const WUGNOT = 'gno.land/r/gnoland/wugnot.wugnot';
const CREATE_HASH = 'cd'.repeat(32);
const START = 1_800_000_000_000;
const MINUTE = 60_000;

describe('AiSchedules', () => {
  let areas: ReturnType<typeof installFakeChrome>;
  let now: number;
  let locked: boolean;
  let rpcUrl: string;
  let allowed: boolean;
  let enabled: boolean;
  let unreadable: boolean;
  let accounts: string[];
  /** Runs while a check waits for its last read, whose answer is already fixed. */
  let whileChecking: (() => unknown) | null;
  let vault: { password: string; salt: Uint8Array };
  let onChain: Map<string, 'confirmed' | 'failed'>;
  /** The sequence of each session on chain. */
  let sessions: Map<string, number>;
  let check: TriggerCheck;
  let keys: number;
  const notify = vi.fn();
  const chain = {
    createKey: vi.fn(async () => {
      keys += 1;
      return { privateKey: `secret-${keys}`, publicKey: `public-${keys}`, address: `session-${keys}` };
    }),
    sequence: vi.fn(async ({ sessionAddress }: AiSchedule) => sessions.get(sessionAddress) ?? null),
    check: vi.fn(async () => check),
    sign: vi.fn(),
    broadcast: vi.fn(),
    lookup: vi.fn(async (_: AiSchedule, hash: string) => onChain.get(hash) ?? 'not_found' as const),
    accountSequence: vi.fn(),
    sessions: vi.fn(),
  };

  const send = (amount: string, to = TO): ScheduleDraft['action'] => ({
    kind: 'messages',
    messages: [{ type: '/bank.MsgSend', value: { from_address: OWNER, to_address: to, amount } }],
  });
  const call = (func: string, args: string[]): ScheduleDraft['action'] => ({
    kind: 'messages',
    messages: [{ type: '/vm.m_call', value: { caller: OWNER, pkg_path: 'gno.land/r/demo/x', func, args, send: '', max_deposit: '' } }],
  });
  /** Every minute, `runs` times. */
  const draft = ({ runs = 3, ...change }: Partial<ScheduleDraft> & { runs?: number } = {}): ScheduleDraft => ({
    id: 'd1',
    expiresAt: START + 10 * MINUTE,
    intervalSeconds: 60,
    checks: runs,
    maxRuns: runs,
    trigger: { kind: 'interval' },
    action: send('1000000ugnot'),
    ...change,
  });
  const watch: Partial<ScheduleDraft> = {
    intervalSeconds: 300,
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
  /** Gets a broadcast transaction into a block. */
  const land = (hash: string, result: 'confirmed' | 'failed' = 'confirmed', session = 'session-1'): void => {
    onChain.set(hash, result);
    sessions.set(session, (sessions.get(session) ?? 0) + 1);
  };
  // A worker keeps nothing in memory from the one before it.
  const worker = (): AiSchedules => new AiSchedules({
    getContext: async () => locked
      ? null
      : { accountId: 'a1', chainId: 'onyx-1', owner: OWNER, signer: OWNER, rpcUrl: 'https://rpc' } as AiWalletContext,
    getSelection: async () => ({ locked, accountId: 'a1', chainId: 'onyx-1', rpcUrl }),
    getVaultKey: async () => {
      const key = locked ? null : vault;
      await whileChecking?.();
      return key;
    },
    getUnlockCheck: async () => (locked ? null : () => !locked),
    hasAccount: async id => !locked && accounts.includes(id),
    isAllowed: async () => {
      if (unreadable) throw new Error('no');
      return allowed;
    },
    isEnabled: async () => enabled,
    chain,
    notify,
    now: () => now,
  });
  const read = async (index = 0): Promise<AiSchedule> => (await readSchedules())[index];
  const secrets = (): string[] => Object.keys(areas.local.get(AI_SCHEDULE_SECRETS_STORAGE_KEY) as object ?? {});
  const sentHashes = (): string[] => chain.broadcast.mock.calls.map(([, tx]) => tx as string);

  const prepare = async (schedules: AiSchedules, change?: Parameters<typeof draft>[0]): Promise<AiSchedule> => {
    const reply = await schedules.prepare(draft(change), change?.action?.kind === 'swap' ? { ...LIMITS, tokenCap: '100' } : LIMITS);
    if (!reply.ok) throw new Error(reply.reason);
    return reply.schedule;
  };
  const start = async (schedules: AiSchedules, change?: Parameters<typeof draft>[0]): Promise<AiSchedule> => {
    const schedule = await prepare(schedules, change);
    expect(await schedules.approve(schedule.id, schedule.sessionAddress, CREATE_HASH, [])).toBe(true);
    sessions.set(schedule.sessionAddress, 0);
    return schedule;
  };

  beforeEach(() => {
    // Of the account that signs what creates a session.
    chain.accountSequence.mockReset().mockResolvedValue(7);
    chain.sequence.mockReset().mockImplementation(async ({ sessionAddress }) => sessions.get(sessionAddress) ?? null);
    chain.lookup.mockReset().mockImplementation(async (_, hash) => onChain.get(hash) ?? 'not_found');
    chain.sessions.mockReset().mockImplementation(async () => [...sessions.keys()]);
    areas = installFakeChrome();
    now = START;
    locked = false;
    rpcUrl = 'https://rpc';
    allowed = true;
    enabled = true;
    unreadable = false;
    accounts = ['a1'];
    whileChecking = null;
    vault = { password: 'pw', salt: new Uint8Array(16) };
    onChain = new Map();
    sessions = new Map();
    check = { met: true };
    keys = 0;
    vi.clearAllMocks();
    let signed = 0;
    chain.sign.mockReset().mockImplementation(async () => {
      signed += 1;
      return { hash: `h${signed}`, tx: `h${signed}` };
    });
    chain.broadcast.mockReset().mockImplementation(async ({ sessionAddress }: AiSchedule, tx: string) => {
      land(tx, 'confirmed', sessionAddress);
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    removeFakeChrome();
    vi.restoreAllMocks();
  });

  it('sends once in every interval, as often as approved, and deletes the key', async () => {
    const schedules = worker();
    await start(schedules);
    for (let second = 0; second <= 200; second += 15) {
      now = START + second * 1000;
      await schedules.tick();
    }
    expect(sentHashes()).toEqual(['h1', 'h2', 'h3']);
    expect(await read()).toMatchObject({ state: 'done', completed: 3 });
    expect(secrets()).toEqual([]);
    expect(notify).toHaveBeenCalledOnce();
  });

  it('only skips the send while its permission cannot be read, and still follows what was sent', async () => {
    const schedules = worker();
    await start(schedules);
    await schedules.tick();
    unreadable = true;
    now = START + MINUTE;
    await schedules.tick();
    expect(sentHashes()).toHaveLength(1);
    expect(await read()).toMatchObject({ state: 'active', completed: 1 });
    expect(secrets()).toHaveLength(1);
    expect(notify).not.toHaveBeenCalled();

    unreadable = false;
    await schedules.tick();
    expect(sentHashes()).toHaveLength(2);
  });

  it('lets no signed run reach a node once it may not be sent', async () => {
    const schedules = worker();
    await start(schedules);
    const answers: boolean[] = [];
    chain.sign.mockImplementation(async (_, __, { maySimulate = async (): Promise<boolean> => true }) => {
      answers.push(await maySimulate());
      // Taken back while the node was asked, with and without a notice of it.
      whileChecking = () => schedules.withdraw();
      answers.push(await maySimulate());
      whileChecking = null;
      allowed = false;
      answers.push(await maySimulate());
      throw new Error('held back');
    });
    await schedules.tick();
    expect(answers).toEqual([true, false, false]);
    expect(chain.broadcast).not.toHaveBeenCalled();
  });

  it('keeps no key in plain text', async () => {
    await start(worker());
    expect(secrets()).toHaveLength(1);
    expect(JSON.stringify([...areas.local.values()])).not.toContain('secret-1');
  });

  it('sends nothing before the approval and its session', async () => {
    const schedules = worker();
    const schedule = await prepare(schedules);
    sessions.set(schedule.sessionAddress, 0);
    await schedules.tick();
    expect(chain.sign).not.toHaveBeenCalled();

    sessions.clear();
    await schedules.approve(schedule.id, schedule.sessionAddress, CREATE_HASH, []);
    await schedules.tick();
    expect(chain.sign).not.toHaveBeenCalled();
  });

  it.each<[string, () => void, string]>([
    ['a locked wallet', () => { locked = true; }, 'wallet_locked'],
    ['AI mode turned off', () => { allowed = false; }, 'disabled'],
    ['an expired draft', () => { now = START + 10 * MINUTE; }, 'expired'],
  ])('refuses %s', async (_, arrange, reason) => {
    arrange();
    expect(await worker().prepare(draft(), LIMITS)).toEqual({ ok: false, reason });
    expect(chain.createKey).not.toHaveBeenCalled();
  });

  it.each<[string, Partial<ScheduleDraft>]>([
    ['too often', { intervalSeconds: 59 }],
    ['one run', { checks: 1, maxRuns: 1 }],
    ['more than a day', { intervalSeconds: 3600, checks: 26, maxRuns: 26 }],
    ['a condition for more than 30 days', { ...watch, intervalSeconds: 86_400, checks: 31 }],
    ['too much in total', { action: send('34000000ugnot') }],
    ['another coin', { action: send('1foo') }],
    ['a negative amount', { action: send('-1ugnot') }],
    ['a token approval', { action: call('Approve', [TO, '1']) }],
    ['a transfer of the tokens of others', { action: call('TransferFrom', [OWNER, TO, '1']) }],
    ['a token transfer without a plain amount', { action: call('Transfer', [TO, '-1']) }],
    ['a token transfer of another form', { action: call('Transfer', ['A', TO, '1']) }],
    ['a bad address', { action: send('1ugnot', 'g1x') }],
    ['a swap that accepts any rate', { ...watch, action: { ...watch.action, slippageBps: 10_000 } as ScheduleDraft['action'] }],
    ['a condition of a later version', { trigger: { kind: 'later' } as unknown as ScheduleDraft['trigger'] }],
  ])('refuses %s', async (_, change) => {
    const limits = change.action?.kind === 'swap' ? { ...LIMITS, tokenCap: '1' } : LIMITS;
    expect(await worker().prepare(draft(change), limits)).toEqual({ ok: false, reason: 'limit' });
  });

  it('counts the network fees and storage deposits against the total', async () => {
    const value = { caller: OWNER, pkg_path: 'gno.land/r/demo/x', func: 'Tick', args: [], send: '33333331ugnot', max_deposit: '' };
    const call: ScheduleDraft['action'] = { kind: 'messages', messages: [{ type: '/vm.m_call', value }] };
    const prepareWith = async (gasFee: number, maxDeposit: number): Promise<boolean> =>
      (await worker().prepare(draft({ action: call }), { ...LIMITS, gasFee, maxDeposit })).ok;
    expect(await prepareWith(2, 1)).toBe(false);
    expect(await prepareWith(1, 2)).toBe(false);
    expect(await prepareWith(1, 1)).toBe(true);
  });

  it('takes a swap only with a cap of its token', async () => {
    expect(await worker().prepare(draft(watch), LIMITS)).toEqual({ ok: false, reason: 'limit' });
    expect(await worker().prepare(draft(), { ...LIMITS, tokenCap: '1' })).toEqual({ ok: false, reason: 'limit' });
  });

  it('swaps everything only once', async () => {
    const limits = { ...LIMITS, tokenCap: '100' };
    expect(await worker().prepare(draft({ ...watch, maxRuns: 2 }), limits)).toEqual({ ok: false, reason: 'limit' });
    const fixed = { ...watch.action, amount: '50' } as ScheduleDraft['action'];
    expect(await worker().prepare(draft({ ...watch, maxRuns: 2, action: fixed }), limits)).toMatchObject({ ok: true });
  });

  it('approves no swap whose allowance was worked out before another one of the same token', async () => {
    const schedules = worker();
    const [first, second] = [await prepare(schedules, watch), await prepare(schedules, { ...watch, id: 'd2' })];
    now += 1;
    expect(await schedules.approve(first.id, first.sessionAddress, CREATE_HASH, [])).toBe(true);
    expect(await schedules.approve(second.id, second.sessionAddress, CREATE_HASH, [])).toBe(false);
    now += 1;
    const again = await prepare(schedules, { ...watch, id: 'd2' });
    expect(await schedules.approve(again.id, again.sessionAddress, CREATE_HASH, [])).toBe(true);
  });

  it('approves nothing that would lower the allowance of a swap approved after it was prepared', async () => {
    const schedules = worker();
    // It takes back what an earlier swap of the token was allowed, in the same transaction.
    const cleaning = await prepare(schedules, { id: 'd2' });
    now += 1;
    const swap = await prepare(schedules, watch);
    expect(await schedules.approve(swap.id, swap.sessionAddress, CREATE_HASH, [GNS])).toBe(true);
    expect(await schedules.approve(cleaning.id, cleaning.sessionAddress, CREATE_HASH, [GNS])).toBe(false);
    // Nor anything else: its balance checks did not count that swap.
    expect(await schedules.approve(cleaning.id, cleaning.sessionAddress, CREATE_HASH, [WUGNOT])).toBe(false);
  });

  describe('when another schedule was approved since one was worked out', () => {
    const transfer = call('Transfer', [TO, '1']);
    const approve = (schedules: AiSchedules, { id, sessionAddress }: AiSchedule): Promise<boolean> =>
      schedules.approve(id, sessionAddress, CREATE_HASH, []);

    it.each<[string, Parameters<typeof draft>[0], Parameters<typeof draft>[0]]>([
      ['a transfer after a transfer', { action: transfer }, { action: transfer }],
      ['a transfer after a swap', watch, { action: transfer }],
      ['a swap after a transfer', { action: transfer }, watch],
    ])('refuses %s, and approves it when quoted again', async (_, first, second) => {
      const schedules = worker();
      const one = await prepare(schedules, first);
      const two = await prepare(schedules, { ...second, id: 'd2' });
      now += 1;
      expect(await approve(schedules, one)).toBe(true);
      expect(await approve(schedules, two)).toBe(false);
      await schedules.discard(two.id, two.sessionAddress);
      expect(await readSchedules()).toHaveLength(1);
      expect(secrets()).toEqual([one.id]);

      now += 1;
      expect(await approve(schedules, await prepare(schedules, { ...second, id: 'd2' }))).toBe(true);
    });

    it('refuses one approved in the same millisecond', async () => {
      const schedules = worker();
      const [one, two] = [await prepare(schedules), await prepare(schedules, { id: 'd2' })];
      expect(await approve(schedules, one)).toBe(true);
      expect(await approve(schedules, two)).toBe(false);
    });

    it('refuses one for a run of a schedule that was stopped since, before and after it is found', async () => {
      const schedules = worker();
      const [one, two] = [await prepare(schedules), await prepare(schedules, { id: 'd2' })];
      now += 1;
      expect(await approve(schedules, two)).toBe(true);
      sessions.set(two.sessionAddress, 0);
      chain.broadcast.mockReset().mockResolvedValue(undefined);
      await schedules.tick();
      await schedules.stop(two.id);
      expect(await approve(schedules, one)).toBe(false);

      land('h1', 'confirmed', two.sessionAddress);
      await schedules.tick();
      expect((await readSchedules()).find(({ id }) => id === two.id)).toMatchObject({ state: 'stopped', completed: 1 });
      expect(await approve(schedules, one)).toBe(false);
    });

    it('refuses one for a schedule that has made its only run since', async () => {
      const schedules = worker();
      const one = await prepare(schedules);
      const two = await prepare(schedules, { ...watch, id: 'd2', action: send('1000000ugnot') });
      now += 1;
      expect(await approve(schedules, two)).toBe(true);
      sessions.set(two.sessionAddress, 0);
      await schedules.tick();
      await schedules.tick();
      expect((await readSchedules()).find(({ id }) => id === two.id)).toMatchObject({ state: 'done', completed: 1 });
      expect(await approve(schedules, one)).toBe(false);
    });

    it.each<[string, (schedules: AiSchedules, two: AiSchedule) => Promise<unknown>, Partial<AiSchedule>]>([
      ['got its session and was stopped before a run', async (schedules, two) => {
        check = { met: false };
        sessions.set(two.sessionAddress, 0);
        await schedules.tick();
        await schedules.stop(two.id);
      }, { state: 'stopped', startAt: START + 1, completed: 0 }],
      ['was stopped while its creation was on the way', (schedules, two) => schedules.stop(two.id), { state: 'stopped' }],
      ['was not created, which cost its fee', async (schedules) => {
        onChain.set(CREATE_HASH, 'failed');
        await schedules.tick();
      }, { state: 'failed', reason: 'not_created' }],
    ])('refuses one for a schedule that %s', async (_, happen, ended) => {
      const schedules = worker();
      const one = await prepare(schedules);
      const two = await prepare(schedules, { ...watch, id: 'd2', action: send('1000000ugnot') });
      now += 1;
      expect(await approve(schedules, two)).toBe(true);
      await happen(schedules, two);
      expect((await readSchedules()).find(({ id }) => id === two.id)).toMatchObject(ended);
      expect(chain.broadcast).not.toHaveBeenCalled();
      expect(await approve(schedules, one)).toBe(false);
    });

    it('does not refuse for one that was never sent', async () => {
      const schedules = worker();
      const one = await prepare(schedules);
      await prepare(schedules, { id: 'd2' });
      const dropped = await prepare(schedules, { id: 'd3' });
      await schedules.discard(dropped.id, dropped.sessionAddress);
      now += 1;
      expect(await approve(schedules, one)).toBe(true);
    });

    it.each<[string, (two: AiSchedule) => Partial<AiSchedule>]>([
      ['approved before', two => ({ approvedAt: two.createdAt - 1 })],
      ['approved before that has ended', two => ({ approvedAt: two.createdAt - 1, state: 'done', lastHash: 'h1' })],
      ['of another account', () => ({ owner: TO })],
      ['of another chain', () => ({ chainId: 'other-1' })],
    ])('does not refuse for one %s', async (_, change) => {
      const schedules = worker();
      const one = await prepare(schedules);
      const two = await prepare(schedules, { id: 'd2' });
      now += 1;
      expect(await approve(schedules, one)).toBe(true);
      const stored = areas.local.get(AI_SCHEDULE_STORAGE_KEY) as AiSchedule[];
      areas.local.set(AI_SCHEDULE_STORAGE_KEY, stored.map(item => (item.id === one.id ? { ...item, ...change(two) } : item)));
      expect(await approve(schedules, two)).toBe(true);
    });
  });

  it.each([[2, 0], [0, 1]])('sends the last run only before its window ends (%i s of signing)', async (seconds, sent) => {
    const schedules = worker();
    await start(schedules, { ...watch, intervalSeconds: 60, checks: 3 });
    check = { met: false };
    await schedules.tick();
    check = { met: true };
    now = START + 179_000;
    chain.sign.mockImplementation(async () => {
      now += seconds * 1000;
      return { hash: 'h1', tx: 'h1' };
    });
    await schedules.tick();
    expect(chain.sign).toHaveBeenCalledOnce();
    expect(sentHashes()).toHaveLength(sent);
    now = START + 181_000;
    await schedules.tick();
    expect(await read()).toMatchObject({ state: 'done', completed: sent });
    expect(chain.sign).toHaveBeenCalledOnce();
  });

  it('sends a run again only before its window ends, and still finds it afterwards', async () => {
    const schedules = worker();
    await start(schedules, { ...watch, intervalSeconds: 60, checks: 3 });
    check = { met: false };
    await schedules.tick();
    check = { met: true };
    chain.broadcast.mockReset().mockResolvedValue(undefined);
    now = START + 170_000;
    await schedules.tick();
    now = START + 175_000;
    await schedules.tick();
    expect(sentHashes()).toEqual(['h1', 'h1']);
    now = START + 180_000;
    await schedules.tick();
    expect(sentHashes()).toHaveLength(2);
    land('h1');
    await schedules.tick();
    expect(await read()).toMatchObject({ state: 'done', completed: 1, lastHash: 'h1' });
    expect(chain.sign).toHaveBeenCalledOnce();
  });

  /** Does this right after the next write that stores a run. */
  const afterWrite = (action: () => void): void => {
    const { local } = chrome.storage;
    const set = local.set.bind(local) as (values: Record<string, unknown>) => Promise<void>;
    local.set = (async (values: Record<string, unknown>) => {
      await set(values);
      if (!(values[AI_SCHEDULE_STORAGE_KEY] as AiSchedule[]).some(({ pending }) => pending)) return;
      local.set = set as typeof local.set;
      action();
    }) as typeof local.set;
  };
  const delayWrite = (seconds: number): void => afterWrite(() => {
    now += seconds * 1000;
  });

  it('sends nothing when the window ends while the run is stored', async () => {
    const schedules = worker();
    await start(schedules, { ...watch, intervalSeconds: 60, checks: 3 });
    check = { met: false };
    await schedules.tick();
    check = { met: true };
    now = START + 179_000;
    delayWrite(2);
    await schedules.tick();
    expect(chain.sign).toHaveBeenCalledOnce();
    expect(sentHashes()).toEqual([]);
    await schedules.tick();
    const ended = await read();
    expect(ended).toMatchObject({ state: 'done', completed: 0 });
    // It is known that nothing was sent.
    expect([ended.pending, ended.unconfirmed]).toEqual([undefined, undefined]);
  });

  it('sends nothing again when the window ends while the retry is stored, and still finds the run', async () => {
    const schedules = worker();
    await start(schedules, { ...watch, intervalSeconds: 60, checks: 3 });
    check = { met: false };
    await schedules.tick();
    check = { met: true };
    chain.broadcast.mockReset().mockResolvedValue(undefined);
    now = START + 170_000;
    await schedules.tick();
    now = START + 179_000;
    delayWrite(2);
    await schedules.tick();
    expect(sentHashes()).toEqual(['h1']);
    land('h1');
    await schedules.tick();
    expect(await read()).toMatchObject({ state: 'done', completed: 1, lastHash: 'h1' });
  });

  it('lets neither a send nor its retry go on to another node after the window, and still finds the run', async () => {
    const schedules = worker();
    await start(schedules, { ...watch, intervalSeconds: 60, checks: 3 });
    check = { met: false };
    await schedules.tick();
    check = { met: true };
    const answers: boolean[] = [];
    chain.broadcast.mockReset().mockImplementation(async (_: AiSchedule, __: string, maySend: () => Promise<boolean>) => {
      const sentAt = now;
      answers.push(await maySend());
      now = START + 180_000;
      answers.push(await maySend());
      now = sentAt;
      throw new Error('Network Error');
    });
    now = START + 170_000;
    await schedules.tick();
    now = START + 175_000;
    await schedules.tick();
    expect(answers).toEqual([true, false, true, false]);
    now = START + 181_000;
    land('h1');
    await schedules.tick();
    expect(await read()).toMatchObject({ state: 'done', completed: 1, lastHash: 'h1' });
    expect(chain.broadcast).toHaveBeenCalledTimes(2);
  });

  describe('when the wallet gets locked', () => {
    it('sends nothing while the run is stored, and makes it anew once unlocked', async () => {
      const schedules = worker();
      await start(schedules);
      afterWrite(() => {
        locked = true;
      });
      await schedules.tick();
      expect(chain.sign).toHaveBeenCalledOnce();
      expect(sentHashes()).toEqual([]);
      expect(await read()).toMatchObject({ state: 'active', nextSlot: 0 });
      expect((await read()).pending).toBeUndefined();
      locked = false;
      await schedules.tick();
      expect(sentHashes()).toEqual(['h2']);
    });

    it('sends nothing again while the retry is stored, and still finds the run', async () => {
      const schedules = worker();
      await start(schedules);
      chain.broadcast.mockReset().mockResolvedValue(undefined);
      await schedules.tick();
      afterWrite(() => {
        locked = true;
      });
      now += 15_000;
      await schedules.tick();
      expect(sentHashes()).toEqual(['h1']);
      locked = false;
      land('h1');
      await schedules.tick();
      expect(await read()).toMatchObject({ completed: 1, lastHash: 'h1' });
    });
  });

  it.each<[string, (schedules: AiSchedules, id: string) => unknown]>([
    ['the wallet is locked', () => { locked = true; }],
    ['it is stopped', (schedules, id) => schedules.stop(id)],
    ['the AI is turned off', () => { allowed = false; }],
    ['its account is removed', () => { accounts = []; }],
  ])('goes on to no other node once %s, and still finds the run', async (_, change) => {
    const schedules = worker();
    const { id } = await start(schedules);
    const answers: boolean[] = [];
    chain.broadcast.mockReset().mockImplementation(async (__: AiSchedule, ___: string, maySend: () => Promise<boolean>) => {
      answers.push(await maySend());
      await change(schedules, id);
      answers.push(await maySend());
      throw new Error('Network Error');
    });
    await schedules.tick();
    expect(answers).toEqual([true, false]);
    // The first node may have got it.
    expect((await read()).pending).toMatchObject({ hash: 'h1' });
    [locked, allowed, accounts] = [false, true, ['a1']];
    land('h1');
    await schedules.tick();
    expect(await read()).toMatchObject({ completed: 1, lastHash: 'h1' });
  });

  it.each<[string, (schedules: AiSchedules, id: string) => unknown]>([
    ['locked', () => { locked = true; }],
    ['stopped', (schedules, id) => schedules.stop(id)],
    ['cleared', schedules => schedules.clear()],
    ['turned off', schedules => schedules.withdraw()],
  ])('does not send a run that is %s while the check before a request is under way', async (_, change) => {
    const schedules = worker();
    const { id } = await start(schedules);
    const answers: boolean[] = [];
    chain.broadcast.mockReset().mockImplementation(async (__: AiSchedule, ___: string, maySend: () => Promise<boolean>) => {
      answers.push(await maySend());
      whileChecking = () => change(schedules, id);
      answers.push(await maySend());
      whileChecking = null;
      throw new Error('Network Error');
    });
    await schedules.tick();
    expect(answers).toEqual([true, false]);
  });

  it('does not send a run when the check read the schedules right before they were stopped', async () => {
    const schedules = worker();
    const { id } = await start(schedules);
    const answers: boolean[] = [];
    chain.broadcast.mockReset().mockImplementation(async (_: AiSchedule, __: string, maySend: () => Promise<boolean>) => {
      const { local } = chrome.storage;
      const set = local.set.bind(local);
      let checked: Promise<boolean> | undefined;
      let finish: () => void = () => undefined;
      whileChecking = () => new Promise<void>((resolve) => {
        finish = resolve;
      });
      // The check starts after the stop was asked for and before it is stored.
      local.set = (async (values: Record<string, unknown>) => {
        local.set = set;
        checked = maySend();
        await new Promise(resolve => setTimeout(resolve, 5));
        await set(values);
      }) as typeof local.set;
      await schedules.stop(id);
      finish();
      answers.push(await checked!);
      whileChecking = null;
    });
    await schedules.tick();
    expect(answers).toEqual([false]);
    expect(await read()).toMatchObject({ state: 'stopped' });
  });

  it('makes a run anew when the computer slept while it was stored', async () => {
    const schedules = worker();
    await start(schedules, { ...watch, intervalSeconds: 300, checks: 3 });
    delayWrite(120);
    await schedules.tick();
    expect(sentHashes()).toEqual([]);
    await schedules.tick();
    expect(sentHashes()).toEqual(['h2']);
    await schedules.tick();
    expect(await read()).toMatchObject({ state: 'done', completed: 1, lastHash: 'h2' });
  });

  it('starts one draft once, and three schedules at most', async () => {
    const schedules = worker();
    const first = await start(schedules);
    expect(await schedules.prepare(draft(), LIMITS)).toEqual({ ok: false, reason: 'already_started' });
    await schedules.stop(first.id);
    expect(await schedules.prepare(draft(), LIMITS)).toEqual({ ok: false, reason: 'already_started' });

    const waiting = await prepare(schedules, { id: 'late' });
    for (const id of ['d2', 'd3', 'd4']) {
      // Each is worked out after the one before it was approved.
      now += 1;
      await start(schedules, { id });
    }
    expect(await schedules.prepare(draft({ id: 'd5' }), LIMITS)).toEqual({ ok: false, reason: 'too_many' });
    expect(await schedules.approve(waiting.id, waiting.sessionAddress, CREATE_HASH, [])).toBe(false);
  });

  it('approves only the key that the last window prepared', async () => {
    const schedules = worker();
    const first = await prepare(schedules);
    const second = await prepare(schedules);
    expect(await schedules.approve(first.id, first.sessionAddress, CREATE_HASH, [])).toBe(false);
    await schedules.discard(first.id, first.sessionAddress);
    expect(await schedules.approve(second.id, second.sessionAddress, CREATE_HASH, [])).toBe(true);
    expect(await schedules.approve(second.id, second.sessionAddress, CREATE_HASH, [])).toBe(false);
    await schedules.discard(second.id, second.sessionAddress);
    expect((await read()).state).toBe('starting');
  });

  it('keeps what the approval costs and its sequence, and takes no other numbers for them', async () => {
    const schedules = worker();
    const { id, sessionAddress } = await prepare(schedules);
    for (const amount of [-1, 1.5, Number.NaN]) {
      expect(await schedules.approve(id, sessionAddress, CREATE_HASH, [], amount)).toBe(false);
      expect(await schedules.approve(id, sessionAddress, CREATE_HASH, [], 0, amount)).toBe(false);
    }
    expect(await schedules.approve(id, sessionAddress, CREATE_HASH, [], 5000, 7)).toBe(true);
    expect(await read()).toMatchObject({ createCost: 5000, createSequence: 7 });
  });

  it('drops the creation cost of the approval that was never sent, also of a stopped one', async () => {
    const schedules = worker();
    const { id, sessionAddress } = await prepare(schedules);
    expect(await schedules.releaseUnsent(id, CREATE_HASH)).toBe(false);
    expect(await schedules.approve(id, sessionAddress, CREATE_HASH, [], 5000, 7)).toBe(true);
    expect(await schedules.releaseUnsent(id, 'f'.repeat(64))).toBe(false);
    await schedules.stop(id);
    expect(await read()).toMatchObject({ state: 'stopped', createCost: 5000 });
    expect(await schedules.releaseUnsent(id, CREATE_HASH)).toBe(true);
    expect(await read()).toMatchObject({ state: 'stopped', createCost: 0 });
  });

  it('stops a schedule whose creation was never sent, and deletes its key', async () => {
    const schedules = worker();
    const { id, sessionAddress } = await prepare(schedules);
    await schedules.approve(id, sessionAddress, CREATE_HASH, [], 5000, 7);
    await schedules.releaseUnsent(id, CREATE_HASH);
    expect(await read()).toMatchObject({ state: 'stopped', createCost: 0 });
    expect(secrets()).toEqual([]);
  });

  it('does not approve once another node is selected', async () => {
    const schedules = worker();
    const { id, sessionAddress } = await prepare(schedules);
    rpcUrl = 'https://other';
    expect(await schedules.approve(id, sessionAddress, CREATE_HASH, [])).toBe(false);
  });

  it('does not approve after ten minutes or for a wallet that got locked', async () => {
    const schedules = worker();
    const { id, sessionAddress } = await prepare(schedules);
    locked = true;
    expect(await schedules.approve(id, sessionAddress, CREATE_HASH, [])).toBe(false);
    locked = false;
    now += 10 * MINUTE;
    expect(await schedules.approve(id, sessionAddress, CREATE_HASH, [])).toBe(false);
    await schedules.tick();
    expect(await readSchedules()).toEqual([]);
    expect(secrets()).toEqual([]);
  });

  describe('the deadline of an approval', () => {
    it.each<[string, number, number]>([
      ['the draft expires first', 3 * MINUTE, 3 * MINUTE],
      ['the approval window ends first', 60 * MINUTE, 10 * MINUTE],
    ])('approves until the last moment when %s', async (_, expiresIn, deadline) => {
      const schedules = worker();
      const { id, sessionAddress, approveBy } = await prepare(schedules, { expiresAt: START + expiresIn });
      expect(approveBy).toBe(START + deadline);
      now = START + deadline - 1;
      await schedules.tick();
      expect(await schedules.approve(id, sessionAddress, CREATE_HASH, [])).toBe(true);
    });

    it.each<[string, number, number]>([
      ['the draft expires first', 3 * MINUTE, 3 * MINUTE],
      ['the approval window ends first', 60 * MINUTE, 10 * MINUTE],
    ])('refuses and drops the key from then on when %s', async (_, expiresIn, deadline) => {
      const schedules = worker();
      const { id, sessionAddress } = await prepare(schedules, { expiresAt: START + expiresIn });
      now = START + deadline;
      expect(await schedules.approve(id, sessionAddress, CREATE_HASH, [])).toBe(false);
      await schedules.tick();
      expect(await readSchedules()).toEqual([]);
      expect(secrets()).toEqual([]);
    });

    it('takes a record without one, of an earlier version, for expired', async () => {
      const schedules = worker();
      const { id, sessionAddress } = await prepare(schedules);
      const { approveBy: _, ...earlier } = await read();
      areas.local.set(AI_SCHEDULE_STORAGE_KEY, [earlier]);
      expect(await schedules.approve(id, sessionAddress, CREATE_HASH, [])).toBe(false);
      await schedules.tick();
      expect(await readSchedules()).toEqual([]);
      expect(secrets()).toEqual([]);
    });
  });

  describe('when old records are dropped for a new one', () => {
    /** Prepares one behind 50 ended ones and `last`, and tells whether `last` is still there. */
    const keeps = async (last: Partial<AiSchedule>): Promise<boolean> => {
      const ended = { owner: OWNER, chainId: 'onyx-1', state: 'done' };
      const older = Array.from({ length: 50 }, (_, index) => ({ ...ended, id: `old-${index}` }));
      areas.local.set(AI_SCHEDULE_STORAGE_KEY, [...older, { ...ended, ...last, id: 'last' }]);
      await prepare(worker());
      return (await readSchedules()).some(({ id }) => id === 'last');
    };
    const pending = { hash: 'h', tx: 'h', signedAt: START, attempts: 0, earlier: [] };

    it.each<[string, Partial<AiSchedule>]>([
      ['one whose last run is still looked for', { pending }],
      ['one whose creation may still be taken', { state: 'stopped', createCost: 5000, createSequence: 7 }],
      ['one approved within the approval window', { createCost: 0, approvedAt: START - 10 * MINUTE + 1 }],
    ])('keeps %s', async (_, last) => {
      expect(await keeps(last)).toBe(true);
    });

    const open = { state: 'stopped', createCost: 5000, createSequence: 7, createHash: CREATE_HASH } as const;

    it('drops one whose creation was confirmed to fail', async () => {
      onChain.set(CREATE_HASH, 'failed');
      expect(await keeps({ ...open, state: 'failed', reason: 'not_created' })).toBe(false);
    });

    it('drops one whose signed sequence the account has used', async () => {
      chain.accountSequence.mockResolvedValue(8);
      expect(await keeps(open)).toBe(false);
    });

    it('keeps one whose creation cannot be read', async () => {
      chain.accountSequence.mockRejectedValue(new Error('No node'));
      chain.lookup.mockRejectedValueOnce(new Error('No node'));
      expect(await keeps(open)).toBe(true);
    });

    describe('with a removal of its session that no node confirmed', () => {
      const removing: Partial<AiSchedule> = { state: 'stopped', sessionAddress: 'leftover', openRemovals: [{ id: 'a', sequence: 7 }] };
      beforeEach(() => {
        sessions.set('leftover', 0);
      });

      it('keeps it while the account has not passed its sequence', async () => {
        expect(await keeps(removing)).toBe(true);
      });

      it('keeps it while the chain cannot be read', async () => {
        chain.accountSequence.mockRejectedValue(new Error('No node'));
        expect(await keeps(removing)).toBe(true);
      });

      it('drops it once the account has passed its sequence', async () => {
        chain.accountSequence.mockResolvedValue(8);
        expect(await keeps(removing)).toBe(false);
      });

      it('keeps it when another window adds a removal while the chain is read', async () => {
        chain.accountSequence.mockImplementation(async () => {
          const records = areas.local.get(AI_SCHEDULE_STORAGE_KEY) as AiSchedule[];
          areas.local.set(AI_SCHEDULE_STORAGE_KEY, records.map(item => (item.id === 'last'
            ? { ...item, openRemovals: [...(item.openRemovals ?? []), { id: 'b', sequence: 8 }] }
            : item)));
          return 8;
        });
        expect(await keeps(removing)).toBe(true);
      });

      it('keeps it when its session is not found, which an error of the node also says', async () => {
        sessions.delete('leftover');
        expect(await keeps(removing)).toBe(true);
      });
    });

    describe('with a session that may be on chain', () => {
      const seen: Partial<AiSchedule> = { sessionAddress: 'leftover', createCost: 5000, createSequence: 7, startAt: START - 60 * MINUTE };
      beforeEach(() => {
        sessions.set('leftover', 0);
        chain.accountSequence.mockResolvedValue(8);
      });

      it.each<[string, Partial<AiSchedule>]>([
        ['one that was seen on chain', seen],
        ['one that was seen on chain, without a cost', { ...seen, createCost: undefined }],
        ['one that was stopped before it was seen', { ...open, sessionAddress: 'leftover' }],
        ['one with a removal the account has passed', { ...seen, openRemovals: [{ id: 'a', sequence: 7 }] }],
      ])('keeps %s until the account does not list it any more', async (_, last) => {
        expect(await keeps(last)).toBe(true);
        sessions.delete('leftover');
        expect(await keeps(last)).toBe(false);
      });

      it('keeps it while the sessions cannot be read', async () => {
        sessions.clear();
        chain.sessions.mockRejectedValue(new Error('No node'));
        expect(await keeps(seen)).toBe(true);
      });

      it('keeps it when it is created while the sequence is read', async () => {
        sessions.clear();
        chain.accountSequence.mockImplementation(async () => {
          await new Promise(resolve => setTimeout(resolve));
          sessions.set('leftover', 0);
          return 8;
        });
        expect(await keeps({ ...open, sessionAddress: 'leftover' })).toBe(true);
      });

      it('lists the sessions of an account once, for all its records', async () => {
        const record = { ...seen, owner: OWNER, chainId: 'onyx-1', rpcUrl: 'https://rpc', state: 'done' };
        areas.local.set(AI_SCHEDULE_STORAGE_KEY, [
          ...Array.from({ length: 50 }, (_, index) => ({ ...record, id: `old-${index}`, sessionAddress: `gone-${index}` })),
          { ...record, id: 'other', rpcUrl: 'https://other' },
        ]);
        await prepare(worker());
        expect(chain.accountSequence).toHaveBeenCalledTimes(2);
        expect(chain.sessions).toHaveBeenCalledTimes(2);
      });
    });

    it('asks no node while no record is about to be dropped', async () => {
      areas.local.set(AI_SCHEDULE_STORAGE_KEY, [{ ...open, id: 'last', owner: OWNER, chainId: 'onyx-1' }]);
      await prepare(worker());
      expect(chain.accountSequence).not.toHaveBeenCalled();
      expect(chain.lookup).not.toHaveBeenCalled();
      expect(chain.sessions).not.toHaveBeenCalled();
    });

    it.each<[string, Partial<AiSchedule>]>([
      ['one that only ended', {}],
      ['one that was seen on chain', { createCost: 5000, startAt: START - 60 * MINUTE, approvedAt: START - 60 * MINUTE }],
      ['one that was never sent', { state: 'stopped', createCost: 0, approvedAt: START - 10 * MINUTE }],
    ])('drops %s', async (_, last) => {
      expect(await keeps(last)).toBe(false);
    });
  });

  it('gives up when the session never comes', async () => {
    const schedules = worker();
    await start(schedules);
    sessions.clear();
    for (let tick = 0; tick < 12; tick += 1) await schedules.tick();
    expect(await read()).toMatchObject({ state: 'failed', reason: 'not_created' });
    expect(secrets()).toEqual([]);
  });

  describe('while locked', () => {
    it('does nothing at all, and does not make up for missed sends', async () => {
      const schedules = worker();
      await start(schedules, { runs: 10 });
      await schedules.tick();
      locked = true;
      vi.clearAllMocks();
      for (let minute = 1; minute <= 4; minute += 1) {
        now = START + minute * MINUTE;
        await schedules.tick();
      }
      expect(chain.lookup).not.toHaveBeenCalled();
      expect(chain.sign).not.toHaveBeenCalled();

      locked = false;
      now = START + 5 * MINUTE;
      await schedules.tick();
      await schedules.tick();
      expect(chain.broadcast).toHaveBeenCalledOnce();
      expect(await read()).toMatchObject({ completed: 2, nextSlot: 6 });
    });

    it('does not broadcast what was signed while the wallet got locked', async () => {
      const schedules = worker();
      await start(schedules);
      chain.sign.mockImplementationOnce(async () => {
        locked = true;
        return { hash: 'late', tx: 'late' };
      });
      await schedules.tick();
      expect(chain.broadcast).not.toHaveBeenCalled();
      expect((await read()).pending).toBeUndefined();
    });

    it('ends without a send when it was unlocked after the last slot', async () => {
      const schedules = worker();
      await start(schedules);
      await schedules.tick();
      now = START + 60 * MINUTE;
      await schedules.tick();
      expect(await read()).toMatchObject({ state: 'done', completed: 1 });
      expect(chain.broadcast).toHaveBeenCalledOnce();
    });
  });

  it('is stopped while it signs: nothing is broadcast', async () => {
    const schedules = worker();
    const { id } = await start(schedules);
    chain.sign.mockImplementationOnce(async () => {
      await schedules.stop(id);
      return { hash: 'late', tx: 'late' };
    });
    await schedules.tick();
    expect(chain.broadcast).not.toHaveBeenCalled();
    expect(await read()).toMatchObject({ state: 'stopped' });
    expect(secrets()).toEqual([]);
    now += MINUTE;
    await schedules.tick();
    expect(chain.sign).toHaveBeenCalledOnce();
  });

  it('does not send what was signed before the computer slept', async () => {
    const schedules = worker();
    await start(schedules, { runs: 200, action: send('1000ugnot') });
    chain.sign.mockImplementationOnce(async () => {
      now += 120 * MINUTE;
      return { hash: 'late', tx: 'late' };
    });
    await schedules.tick();
    expect(chain.broadcast).not.toHaveBeenCalled();
    await schedules.tick();
    expect(await read()).toMatchObject({ nextSlot: 121 });
  });

  it('gives up some ticks after the end of the session when no node answers, and not before', async () => {
    const schedules = worker();
    const { sessionExpiresAt } = await start(schedules);
    chain.sequence.mockRejectedValue(new Error('offline'));
    chain.lookup.mockRejectedValue(new Error('offline'));
    now = sessionExpiresAt * 1000 - 1;
    for (let tick = 0; tick < 20; tick += 1) await schedules.tick();
    expect(await read()).toMatchObject({ state: 'starting', attempts: 0 });

    now += 1;
    for (let tick = 0; tick < 11; tick += 1) await worker().tick();
    expect(await read()).toMatchObject({ state: 'starting' });
    await schedules.tick();
    expect(await read()).toMatchObject({ state: 'failed', reason: 'not_created' });
    expect(secrets()).toEqual([]);
  });

  it.each<[string, boolean, object]>([
    ['is there', true, { state: 'done', startAt: expect.any(Number) }],
    ['is not there', false, { state: 'failed', reason: 'not_created' }],
  ])('looks again after a failed read at the end of the session, which then %s', async (_, isThere, expected) => {
    const schedules = worker();
    const { sessionExpiresAt } = await start(schedules);
    if (!isThere) sessions.clear();
    now = sessionExpiresAt * 1000;
    chain.sequence.mockRejectedValueOnce(new Error('offline'));
    await schedules.tick();
    expect(await read()).toMatchObject({ state: 'starting' });
    await schedules.tick();
    expect(await read()).toMatchObject(expected);
    expect(chain.sign).not.toHaveBeenCalled();
  });

  it('still looks again after the end when it was looked for often before', async () => {
    const schedules = worker();
    const { sessionExpiresAt } = await start(schedules);
    sessions.clear();
    for (let tick = 0; tick < 11; tick += 1) await schedules.tick();
    now = sessionExpiresAt * 1000;
    chain.sequence.mockRejectedValue(new Error('offline'));
    for (let tick = 0; tick < 11; tick += 1) await schedules.tick();
    expect(await read()).toMatchObject({ state: 'starting' });
    await schedules.tick();
    expect(await read()).toMatchObject({ state: 'failed', reason: 'not_created' });
  });

  it('ends without a run when its session is only found at its end', async () => {
    const schedules = worker();
    now = (await start(schedules)).sessionExpiresAt * 1000;
    await schedules.tick();
    expect(await read()).toMatchObject({ state: 'done', startAt: expect.any(Number) });
    expect(chain.sign).not.toHaveBeenCalled();
  });

  it('still counts a send that was on its way when it was stopped', async () => {
    const schedules = worker();
    const { id } = await start(schedules);
    await schedules.tick();
    await schedules.stop(id);
    await schedules.tick();
    expect(await read()).toMatchObject({ state: 'stopped', completed: 1 });
    expect((await read()).pending).toBeUndefined();
  });

  describe('without an answer to the broadcast', () => {
    beforeEach(() => {
      chain.broadcast.mockRejectedValue(new Error('timeout'));
    });

    it('sends the same bytes again, and after a minute new ones in their place', async () => {
      await start(worker());
      await worker().tick();
      now += 30_000;
      await worker().tick();
      expect(sentHashes()).toEqual(['h1', 'h1']);
      now += 30_000;
      await worker().tick();
      expect(sentHashes()).toEqual(['h1', 'h1', 'h2']);
      // The same sequence, so at most one of the two gets on chain.
      expect(chain.sign.mock.calls.map(([, , { sequence }]) => sequence)).toEqual([0, 0]);
      expect((await read()).pending).toMatchObject({ hash: 'h2', earlier: ['h1'] });
    });

    it('counts the first one when that got on chain after all', async () => {
      const schedules = worker();
      await start(schedules);
      await schedules.tick();
      now += MINUTE;
      await schedules.tick();
      land('h1');
      now += 15_000;
      await schedules.tick();
      expect(await read()).toMatchObject({ completed: 1, lastHash: 'h1' });
      now += 45_000;
      await schedules.tick();
      expect(chain.sign.mock.calls[2][2].sequence).toBe(1);
    });

    it('makes no other run while one got on chain that the node does not find', async () => {
      const schedules = worker();
      await start(schedules);
      await schedules.tick();
      sessions.set('session-1', 1);
      for (let tick = 0; tick < 12; tick += 1) {
        now += MINUTE;
        await schedules.tick();
      }
      expect(chain.sign).toHaveBeenCalledOnce();
      expect(await read()).toMatchObject({ state: 'failed', reason: 'result_unknown', unconfirmed: true, lastHash: 'h1' });
    });

    it('waits while offline, and does not send old bytes afterwards', async () => {
      const schedules = worker();
      await start(schedules, { runs: 60 });
      await schedules.tick();
      chain.lookup.mockRejectedValue(new Error('offline'));
      for (let tick = 0; tick < 20; tick += 1) {
        now += MINUTE;
        await schedules.tick();
      }
      chain.lookup.mockImplementation(async (_, hash) => onChain.get(hash) ?? 'not_found');
      expect(await read()).toMatchObject({ state: 'active' });
      await schedules.tick();
      expect(sentHashes()).toEqual(['h1', 'h2']);
    });

    describe('when no node answers until its session is over', () => {
      let expiry: number;
      beforeEach(async () => {
        const schedules = worker();
        expiry = (await start(schedules)).sessionExpiresAt * 1000 + MINUTE;
        await schedules.tick();
        // Replaced once, so that there is an earlier one too.
        now += MINUTE;
        await schedules.tick();
        chain.lookup.mockRejectedValue(new Error('offline'));
        chain.sequence.mockRejectedValue(new Error('offline'));
      });

      it.each(['active', 'stopped'])('gives up some ticks later on the run of one that is %s, and not before', async (state) => {
        const schedules = worker();
        if (state === 'stopped') await schedules.stop((await read()).id);
        now = expiry - 1;
        for (let tick = 0; tick < 20; tick += 1) await schedules.tick();
        expect(await read()).toMatchObject({ state, pending: { hash: 'h2', attempts: 0, earlier: ['h1'] } });

        now = expiry;
        const sent = sentHashes();
        for (let tick = 0; tick < 11; tick += 1) await worker().tick();
        expect(await read()).toMatchObject({ state, pending: { hash: 'h2', earlier: ['h1'] } });
        await schedules.tick();
        expect(sentHashes()).toEqual(sent);
        expect(await read()).toMatchObject({
          ...(state === 'stopped' ? { state } : { state: 'failed', reason: 'result_unknown' }),
          unconfirmed: true,
          lastHash: 'h2',
        });
        expect((await read()).pending).toBeUndefined();
        expect(secrets()).toEqual([]);
      });

      it('counts the run that is found once a node answers again', async () => {
        now = expiry;
        await worker().tick();
        expect(await read()).toMatchObject({ state: 'active', pending: { hash: 'h2' } });
        chain.lookup.mockResolvedValue('confirmed');
        await worker().tick();
        const settled = await read();
        expect(settled).toMatchObject({ state: 'done', completed: 1, lastHash: 'h2' });
        expect(settled.unconfirmed).toBeUndefined();
        expect(chain.sign).toHaveBeenCalledTimes(2);
      });

      it('looks again when only an earlier run cannot be read', async () => {
        chain.lookup.mockImplementation(async (_, hash) => {
          if (hash === 'h1') throw new Error('offline');
          return 'not_found';
        });
        now = expiry;
        await worker().tick();
        expect(await read()).toMatchObject({ state: 'active', pending: { hash: 'h2' } });
        chain.lookup.mockResolvedValue('not_found');
        await worker().tick();
        expect(await read()).toMatchObject({ state: 'failed', reason: 'result_unknown', unconfirmed: true });
      });

      it('still looks again when a stopped one was looked for often before', async () => {
        const schedules = worker();
        await schedules.stop((await read()).id);
        chain.lookup.mockResolvedValue('not_found');
        chain.sequence.mockResolvedValue(0);
        for (let tick = 0; tick < 11; tick += 1) await schedules.tick();
        chain.lookup.mockRejectedValue(new Error('offline'));
        now = expiry;
        for (let tick = 0; tick < 11; tick += 1) await schedules.tick();
        expect((await read()).pending).toBeDefined();
        await schedules.tick();
        expect(await read()).toMatchObject({ state: 'stopped', unconfirmed: true });
      });

      it('gives up at once when no run is found, whatever the sequence', async () => {
        chain.lookup.mockResolvedValue('not_found');
        now = expiry;
        await worker().tick();
        expect(await read()).toMatchObject({ state: 'failed', reason: 'result_unknown' });
      });

      it.each([
        ['confirmed', { state: 'done', completed: 1 }],
        ['failed', { state: 'failed', reason: 'run_failed' }],
      ] as const)('still takes the answer that an earlier run is %s', async (result, expected) => {
        chain.lookup.mockImplementation(async (_, hash) => {
          if (hash !== 'h1') throw new Error('offline');
          return result;
        });
        now = expiry;
        await worker().tick();
        const settled = await read();
        expect(settled).toMatchObject({ ...expected, lastHash: 'h1' });
        expect(settled.unconfirmed).toBeUndefined();
      });
    });

    it.each<[string, (schedules: AiSchedules, id: string) => unknown]>([
      ['stopped', (schedules, id) => schedules.stop(id)],
      ['locked', () => { locked = true; }],
      ['turned off', () => { allowed = false; }],
    ])('sends nothing again when it is %s during the lookup', async (_, act) => {
      const schedules = worker();
      const { id } = await start(schedules);
      await schedules.tick();
      chain.lookup.mockImplementationOnce(async () => {
        await act(schedules, id);
        return 'not_found';
      });
      now += 15_000;
      await schedules.tick();
      expect(sentHashes()).toEqual(['h1']);
    });

    it('says so when it was stopped and the result is never found', async () => {
      const schedules = worker();
      const { id } = await start(schedules);
      await schedules.tick();
      await schedules.stop(id);
      for (let tick = 0; tick < 12; tick += 1) await schedules.tick();
      expect(await read()).toMatchObject({ state: 'stopped', unconfirmed: true, completed: 0 });
      expect((await read()).pending).toBeUndefined();
      expect(sentHashes()).toEqual(['h1']);
    });
  });

  describe('with a condition', () => {
    it('signs nothing until it is met, then runs once and is done', async () => {
      const schedules = worker();
      await start(schedules, watch);
      check = { met: false, price: '1.9' };
      for (let minute = 0; minute < 12; minute += 1) {
        now = START + minute * MINUTE;
        await schedules.tick();
      }
      expect(chain.check).toHaveBeenCalledTimes(3);
      expect(chain.sign).not.toHaveBeenCalled();
      expect(await read()).toMatchObject({ state: 'active', completed: 0, lastCheck: { wait: 'not_met', price: '1.9' } });

      check = { met: true, price: '2.1' };
      now = START + 15 * MINUTE;
      await schedules.tick();
      await schedules.tick();
      expect(await read()).toMatchObject({ state: 'done', completed: 1 });
      expect(sentHashes()).toEqual(['h1']);
      now += 60 * MINUTE;
      await schedules.tick();
      expect(chain.sign).toHaveBeenCalledOnce();
    });

    it('checks as soon as it is unlocked, however late in the interval', async () => {
      const schedules = worker();
      await start(schedules, { ...watch, intervalSeconds: 3600 });
      check = { met: false, price: '1' };
      await schedules.tick();
      check = { met: true, price: '2' };
      now = START + 119 * MINUTE;
      await schedules.tick();
      expect(sentHashes()).toEqual(['h1']);
    });

    it('looks again soon when there is no price', async () => {
      const schedules = worker();
      await start(schedules, watch);
      check = { met: false };
      await schedules.tick();
      expect(await read()).toMatchObject({ nextSlot: 0, lastCheck: { wait: 'no_price' } });
      check = { met: true, price: '2' };
      now += 15_000;
      await schedules.tick();
      expect(sentHashes()).toEqual(['h1']);
    });

    it.each<[string, Error, string]>([
      ['a bad rate', new ScheduleWaitError('bad_rate'), 'bad_rate'],
      ['a refusal of the network', new ScheduleRunError('rejected'), 'refused'],
    ])('waits for the next check after %s', async (_, error, wait) => {
      const schedules = worker();
      await start(schedules, watch);
      chain.sign.mockRejectedValueOnce(error);
      await schedules.tick();
      await schedules.tick();
      expect(chain.sign).toHaveBeenCalledOnce();
      expect(await read()).toMatchObject({ state: 'active', lastCheck: { wait } });
      now += 5 * MINUTE;
      await schedules.tick();
      expect(sentHashes()).toEqual(['h1']);
    });

    it('ends when there is nothing left to swap', async () => {
      const schedules = worker();
      await start(schedules, watch);
      chain.sign.mockRejectedValueOnce(new ScheduleRunError('no_balance'));
      await schedules.tick();
      expect(await read()).toMatchObject({ state: 'failed', reason: 'no_balance' });
    });

    it('ends without a run when the condition never came', async () => {
      const schedules = worker();
      await start(schedules, watch);
      check = { met: false, price: '1' };
      await schedules.tick();
      now = START + 50 * MINUTE;
      await schedules.tick();
      expect(await read()).toMatchObject({ state: 'done', completed: 0 });
      expect(notify).toHaveBeenCalledOnce();
    });
  });

  it('keeps every check inside the life of its session when it starts late', async () => {
    const schedules = worker();
    const { sessionExpiresAt } = await start(schedules);
    now = START + 60 * MINUTE;
    await schedules.tick();
    const { startAt = 0 } = await read();
    expect(startAt + 3 * MINUTE).toBe(sessionExpiresAt * 1000);
    expect(chain.sign).not.toHaveBeenCalled();
  });

  it('never runs two ticks at once', async () => {
    const schedules = worker();
    await start(schedules);
    await Promise.all([schedules.tick(), schedules.tick(), schedules.tick()]);
    expect(chain.sign).toHaveBeenCalledOnce();
  });

  const unreadableAccounts = {
    includes: (): boolean => {
      throw new Error('unreadable');
    },
  } as unknown as string[];

  // Removing an account takes its consent, and the wallet can be locked before the next tick.
  it('waits without a run while locked to tell why only the consent is gone', async () => {
    const schedules = worker();
    await start(schedules);
    accounts = [];
    allowed = false;
    locked = true;
    now += MINUTE;
    await schedules.tick();
    expect(await read()).not.toMatchObject({ state: 'failed' });
    expect(secrets()).toHaveLength(1);
    expect(chain.broadcast).not.toHaveBeenCalled();

    locked = false;
    await schedules.tick();
    expect(await read()).toMatchObject({ state: 'failed', reason: 'account_removed' });
    expect(chain.broadcast).not.toHaveBeenCalled();
  });

  it('waits without a run while the accounts cannot be read', async () => {
    const schedules = worker();
    await start(schedules);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    allowed = false;
    accounts = unreadableAccounts;
    await schedules.tick();
    expect(await read()).not.toMatchObject({ state: 'failed' });
    expect(chain.broadcast).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('looks again when AI is turned off during a tick', async () => {
    const schedules = worker();
    await start(schedules);
    chain.sign.mockImplementationOnce(async () => {
      allowed = false;
      void schedules.tick();
      throw new Error('offline');
    });
    await schedules.tick();
    expect(await read()).toMatchObject({ state: 'failed', reason: 'disabled' });
    expect(secrets()).toEqual([]);
  });

  it.each<[string, () => void, string]>([
    ['the chain refuses the run', () => chain.sign.mockRejectedValue(new ScheduleRunError('insufficient_funds')), 'insufficient_funds'],
    ['the run fails on chain', () => chain.broadcast.mockImplementation(async (_, tx) => land(tx, 'failed')), 'run_failed'],
    ['AI mode is turned off', () => { allowed = false; }, 'disabled'],
    ['the account was removed', () => { accounts = []; }, 'account_removed'],
    ['the account was removed with its agreement', () => {
      accounts = [];
      allowed = false;
    }, 'account_removed'],
  ])('ends and deletes the key when %s', async (_, arrange, reason) => {
    const schedules = worker();
    await start(schedules);
    arrange();
    await schedules.tick();
    await schedules.tick();
    expect(await read()).toMatchObject({ state: 'failed', reason });
    expect(secrets()).toEqual([]);
    now += MINUTE;
    await schedules.tick();
    expect(chain.sign.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it('ends at once when AI is turned off while locked', async () => {
    const schedules = worker();
    await start(schedules);
    locked = true;
    enabled = false;
    allowed = false;
    await schedules.tick();
    expect(await read()).toMatchObject({ state: 'failed', reason: 'disabled' });
    expect(secrets()).toEqual([]);
  });

  it('tries again after a connection error', async () => {
    const schedules = worker();
    await start(schedules);
    chain.sign.mockRejectedValueOnce(new Error('offline'));
    await schedules.tick();
    await schedules.tick();
    expect(await read()).toMatchObject({ state: 'active', nextSlot: 1 });
  });

  it('signs the approved terms even when the record was changed', async () => {
    const schedules = worker();
    await start(schedules);
    const stored = areas.local.get(AI_SCHEDULE_STORAGE_KEY) as AiSchedule[];
    areas.local.set(AI_SCHEDULE_STORAGE_KEY, stored.map(item => ({ ...item, action: send('9ugnot', OWNER) })));
    await schedules.tick();
    expect(chain.sign.mock.calls[0][1].terms).toMatchObject({ action: send('1000000ugnot'), owner: OWNER });
  });

  it('does not use the key of another schedule', async () => {
    const schedules = worker();
    const first = await start(schedules);
    now += 1;
    const second = await start(schedules, { id: 'd2' });
    const sealed = areas.local.get(AI_SCHEDULE_SECRETS_STORAGE_KEY) as Record<string, unknown>;
    areas.local.set(AI_SCHEDULE_SECRETS_STORAGE_KEY, { [first.id]: sealed[second.id] });
    for (let tick = 0; tick < 3; tick += 1) await schedules.tick();
    expect(chain.sign).not.toHaveBeenCalled();
    expect((await readSchedules()).map(({ reason }) => reason)).toEqual(['key_lost', 'key_lost']);
  });

  it('keeps a key that was made while the password changed', async () => {
    const schedules = worker();
    const previous = vault;
    vault = { password: 'new', salt: new Uint8Array(16).fill(1) };
    await start(schedules);
    await reencryptSchedules(previous, vault);
    await schedules.tick();
    expect(sentHashes()).toEqual(['h1']);
  });

  it('goes on after a password change, also when a tick comes in the middle of it', async () => {
    const schedules = worker();
    await start(schedules);
    const previous = vault;
    vault = { password: 'new', salt: new Uint8Array(16).fill(1) };
    await schedules.tick();
    expect(chain.sign).not.toHaveBeenCalled();
    await reencryptSchedules(previous, vault);
    await schedules.tick();
    expect(chain.sign.mock.calls[0][1].privateKey).toBe('secret-1');
  });
});
