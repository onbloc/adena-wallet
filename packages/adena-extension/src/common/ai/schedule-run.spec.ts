import type { ScheduleAction } from '@adena-wallet/ai-sdk';

import { buildRun, checkTrigger } from './schedule-run';
import { ROUTER_ADDRESS } from './schedule-swap';

const OWNER = `g1${'q'.repeat(38)}`;
const GNS = 'gno.land/r/gnoswap/gns.GNS';
const WUGNOT = 'gno.land/r/gnoland/wugnot.wugnot';
const NOW = Date.parse('2026-12-24T03:40:00Z');

const item = (assetId: string, provider: string, price: string, change: object = {}): object => ({
  assetId, provider, price, quoteCurrency: 'USD', status: 'fresh', priceAt: '2026-12-24T03:37:04.997Z', ...change,
});
let items: object[];
let chain: Record<string, { value: string; rest: string } | null>;
const evaluateFunction = vi.fn(async (_: string, name: string) => chain[name]);
const swap = (change: object = {}): ScheduleAction => ({
  kind: 'swap',
  inputToken: GNS,
  outputToken: WUGNOT,
  amount: 'all',
  route: `${GNS}:${WUGNOT}:3000`,
  shares: '100',
  slippageBps: 50,
  ...change,
} as ScheduleAction);
const build = (action: ScheduleAction, change: object = {}): ReturnType<typeof buildRun> =>
  buildRun({ evaluateFunction }, { chainId: 'gnoland-1', owner: OWNER, action, maxDeposit: 70_000, tokenCap: '100000000', ...change }, NOW);

beforeEach(() => {
  items = [
    item('gno-land', 'CMC', '0.03121257839825328'),
    item(GNS, 'gnoswap', '0.007666861741'),
  ];
  // As mainnet answered for 100 GNS.
  chain = {
    BalanceOf: { value: '100000000', rest: '' },
    Allowance: { value: '100000000', rest: '' },
    Decimals: { value: '6', rest: '' },
    DrySwapRoute: { value: '100000000', rest: '("24359237" string)\n(undefined)' },
  };
  vi.clearAllMocks();
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ data: { items } }) })));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('checkTrigger', () => {
  const trigger = { kind: 'price', asset: 'gno-land', provider: 'CMC', direction: 'at_or_above', usd: '2' } as const;
  const priced = (price: string, change?: object): void => {
    items = [item('gno-land', 'other', '9'), item('gno-land', 'CMC', price, change)];
  };

  it('needs no price for a plain interval', async () => {
    expect(await checkTrigger({ kind: 'interval' }, NOW)).toEqual({ met: true });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['1.999999999999999999', 'at_or_above', false],
    ['2.000', 'at_or_above', true],
    ['2.000', 'at_or_below', true],
    ['2.000000000000000001', 'at_or_below', false],
  ] as const)('compares %s %s exactly', async (price, direction, met) => {
    priced(price);
    expect(await checkTrigger({ ...trigger, direction }, NOW)).toEqual({ met, price });
  });

  it.each<[string, object]>([
    ['a stale price', { status: 'stale' }],
    ['an old price', { priceAt: '2026-12-24T03:20:00Z' }],
    ['a price without a time', { priceAt: null }],
    ['another currency', { quoteCurrency: 'KRW' }],
    ['no price', { price: null }],
    ['a zero', { price: '0' }],
  ])('does not act on %s', async (_, change) => {
    priced('3', change);
    expect(await checkTrigger(trigger, NOW)).toEqual({ met: false });
  });
});

describe('buildRun', () => {
  it('keeps approved messages as they are, but for the deposit limit', async () => {
    const call = { caller: OWNER, pkg_path: 'gno.land/r/demo/x', func: 'Tick', args: ['1'], send: '5ugnot' };
    const send = { type: '/bank.MsgSend', value: { from_address: OWNER, to_address: OWNER, amount: '1ugnot' } } as const;
    const messages = [
      send,
      { type: '/vm.m_call', value: { ...call, max_deposit: '' } },
      { type: '/vm.m_call', value: { ...call, max_deposit: '60ugnot' } },
    ] as const;
    expect(await build({ kind: 'messages', messages: [...messages] })).toEqual([
      send,
      { type: '/vm.m_call', value: { ...call, max_deposit: '70000ugnot' } },
      { type: '/vm.m_call', value: { ...call, max_deposit: '60ugnot' } },
    ]);
  });

  it('swaps what the account holds, for no less than the slippage allows', async () => {
    const [{ value }] = await build(swap());
    expect(value).toMatchObject({
      pkg_path: 'gno.land/r/gnoswap/router',
      func: 'ExactInSwapRoute',
      args: [GNS, WUGNOT, '100000000', `${GNS}:${WUGNOT}:3000`, '100', '24237441', String(NOW / 1000 + 300), ''],
      max_deposit: '70000ugnot',
    });
    expect(evaluateFunction).toHaveBeenCalledWith('gno.land/r/gnoswap/gns', 'Allowance', [OWNER, ROUTER_ADDRESS]);
  });

  it('never swaps more than was approved', async () => {
    chain.BalanceOf = { value: '900000000', rest: '' };
    chain.Allowance = { value: '500000000', rest: '' };
    const [{ value }] = await build(swap());
    expect((value as { args: string[] }).args[2]).toBe('100000000');
  });

  it.each<[string, () => void, object]>([
    ['an empty account', () => { chain.BalanceOf = { value: '0', rest: '' }; }, { reason: 'no_balance' }],
    ['no allowance', () => { chain.Allowance = { value: '0', rest: '' }; }, { reason: 'allowance_changed' }],
    ['a pool without a quote', () => {
      chain.DrySwapRoute = { value: '0', rest: '("0" string)\n(&(struct{("x" string)} e.E) *e.E)' };
    }, { wait: 'no_quote' }],
    ['a quote with an error', () => {
      chain.DrySwapRoute = { value: '100000000', rest: '("24359237" string)\n(&(struct{("x" string)} e.E) *e.E)' };
    }, { wait: 'no_quote' }],
    ['a quote far below the market', () => {
      chain.DrySwapRoute = { value: '100000000', rest: '("23000000" string)\n(undefined)' };
    }, { wait: 'bad_rate' }],
    ['no market price to compare with', () => { items = items.slice(0, 1); }, { wait: 'bad_rate' }],
  ])('makes no swap with %s', async (_, arrange, error) => {
    arrange();
    await expect(build(swap())).rejects.toMatchObject(error);
  });

  it('does not take an unanswered balance for an empty one', async () => {
    chain.BalanceOf = null;
    await expect(build(swap())).rejects.not.toHaveProperty('reason');
  });

  it('takes no less than the market floor, however much slippage was approved', async () => {
    const [{ value }] = await build(swap({ slippageBps: 1000 }));
    expect((value as { args: string[] }).args[5]).toBe('23335204');
  });

  it('does not take an unanswered quote for a pool without one', async () => {
    chain.DrySwapRoute = null;
    await expect(build(swap())).rejects.not.toHaveProperty('wait');
  });

  it('does not swap a part of a fixed amount', async () => {
    await expect(build(swap({ amount: '100000001' }))).rejects.toMatchObject({ reason: 'no_balance' });
  });

  it('compares with the market on mainnet only', async () => {
    chain.DrySwapRoute = { value: '100000000', rest: '("1" string)\n(undefined)' };
    expect(await build(swap(), { chainId: 'dev.gnoswap' })).toHaveLength(1);
    expect(fetch).not.toHaveBeenCalled();
  });
});
