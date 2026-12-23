import { fromBase64 } from '@cosmjs/encoding';
import { MsgCall } from '@gnolang/gno-js-client';
import { Tx } from '@gnolang/tm2-js-client';

import { FEATURES } from '../../../src/config/features';
import { AppErrorCode, isAppError } from '../../../src/core/errors';
import { SWAP_MAX_ROUTES, SwapToken } from '../../../src/domain/swap';
import { MAX_POOL_PAGES } from '../../../src/repositories/chain/gno/gno-swap.repository';
import { GNOMIC, GNS, installGnoswapFakes, poolsDev, qeval, routeMainnet, WUGNOT } from '../../helpers/gnoswap-fakes';
import { setupWallet } from '../../helpers/render-screen';
import { createTestContainer } from '../../helpers/test-container';

const expectCode = async (promise: Promise<unknown>, code: AppErrorCode): Promise<void> => {
  const error = await promise.then(() => null, (caught: unknown) => caught);

  expect(isAppError(error, code)).toBe(true);
};

// The feature is off on iOS, the Jest default.
beforeEach(() => {
  jest.replaceProperty(FEATURES, 'swap', true);
});

describe('SwapService route search when the suggested route does not fill on chain', () => {
  const setup = async (options: Parameters<typeof installGnoswapFakes>[1] = {}) => {
    const env = createTestContainer({ now: () => Date.parse('2026-11-24T10:00:00Z') });
    const fakes = installGnoswapFakes(env, options);
    const wallet = await setupWallet(env);
    const service = env.container.swapService;
    const tokens = await service.getTokens(wallet.network);
    const token = (id: string): SwapToken => tokens.find(item => item.id === id)!;

    env.gno.state.balances[wallet.address] = '100000000ugnot';
    return { ...wallet, ...fakes, env, service, gnot: token('ugnot'), gns: token(GNS) };
  };

  // The route API's 50/50 split (route-mainnet.json) and the direct WUGNOT/GNS pools of pools.gnoswap.json.
  const SUGGESTED = `${WUGNOT}:${GNOMIC}:3000*POOL*${GNOMIC}:${GNS}:10000,${WUGNOT}:${GNS}:3000`;
  const direct = (fee: number): string => `${WUGNOT}:${GNS}:${fee}`;
  const routeArrOf = (expression: string): string => /^DrySwapRoute\("[^"]*", "[^"]*", "\d+", "\w+", "([^"]*)"/.exec(expression)![1];
  const filled = (amountIn: string, amountOut: string): string => `("${amountIn}" string)\n("${amountOut}" string)\n(undefined)`;
  // Router answers per route; any route not listed (the suggested one included) gets `others`.
  const router = (answers: Record<string, string | Error>, others: string | Error = qeval.drySwapMissingPool) => (expression: string): string => {
    const answer = answers[routeArrOf(expression)] ?? others;

    if (answer instanceof Error) {
      throw answer;
    }

    return answer;
  };
  const poolRequests = (env: { http: { calls: string[] } }): string[] => env.http.calls.filter(url => url.includes('/pools?'));

  it('quotes, reviews and signs the best pool route the router fills when it refuses the suggested one', async () => {
    const { service, network, account, gnot, gns, env, dryExpressions } = await setup({
      drySwap: router({ [direct(3000)]: filled('1000000', '4100000'), [direct(100)]: filled('1000000', '4000000') }),
    });
    const quote = await service.getQuote({ network, input: gnot, output: gns, exactType: 'EXACT_IN', amount: '1000000' });

    expect(routeArrOf(dryExpressions[0])).toBe(SUGGESTED);
    expect(dryExpressions.slice(1).map(routeArrOf).sort()).toEqual([direct(100), direct(10000), direct(3000)].sort());
    expect(quote).toMatchObject({ source: 'pools', amountIn: '1000000', amountOut: '4100000', routeArr: direct(3000), quoteArr: '100' });
    expect(quote.routes).toEqual([{ hops: [expect.objectContaining({ tokenIn: WUGNOT, tokenOut: GNS, fee: 3000 })], percent: 100 }]);

    const prepared = await service.prepare({ account, network, input: gnot, output: gns, quote, settings: { slippage: 1, deadlineMinutes: 20 } });

    expect(prepared.minAmountOut).toBe('4059000');
    await service.submit(prepared, { gasWanted: '5000000', gasFee: '5000ugnot' });
    // The confirm re-checks and signs the confirmed pool route, not the refused suggestion.
    expect(routeArrOf(dryExpressions[dryExpressions.length - 1])).toBe(direct(3000));
    const calls = Tx.decode(fromBase64(env.gno.state.broadcasts[0])).messages.map(message => MsgCall.decode(message.value));

    expect(calls.find(call => call.func === 'ExactInSwapRoute')!.args.slice(0, 6)).toEqual([WUGNOT, GNS, '1000000', direct(3000), '100', '4059000']);
  });

  it('falls back when the suggested route only partly fills or returns nothing', async () => {
    for (const partial of ['("999" string)\n("5" string)\n(undefined)', filled('0', '0')]) {
      const { service, network, gnot, gns } = await setup({ drySwap: router({ [direct(100)]: filled('1000000', '4000000') }, partial) });

      expect(await service.getQuote({ network, input: gnot, output: gns, exactType: 'EXACT_IN', amount: '1000000' })).toMatchObject({ source: 'pools', routeArr: direct(100), amountOut: '4000000' });
    }
  });

  it('keeps the cheapest pool route for an exact output the suggested route cannot deliver', async () => {
    const { service, network, gnot, gns } = await setup({
      drySwap: router({ [direct(3000)]: filled('980000', '4000000'), [direct(100)]: filled('970000', '4000001') }, filled('962929', '3999000')),
    });

    expect(await service.getQuote({ network, input: gnot, output: gns, exactType: 'EXACT_OUT', amount: '4000000' }))
      .toMatchObject({ source: 'pools', routeArr: direct(100), amountIn: '970000', amountOut: '4000001' });
  });

  it('reports insufficient liquidity only once every pool route is refused too', async () => {
    const { service, network, gnot, gns, env, dryExpressions } = await setup({ drySwap: router({}) });

    await expectCode(service.getQuote({ network, input: gnot, output: gns, exactType: 'EXACT_IN', amount: '1000000' }), AppErrorCode.SWAP_NO_ROUTE);
    expect(poolRequests(env).length).toBeGreaterThan(0);
    expect(dryExpressions).toHaveLength(4);
  });

  it('offers a retry, not insufficient liquidity, when the pools cannot be searched after the refusal', async () => {
    for (const pools of [null, { pools: [] }]) {
      const { service, network, gnot, gns } = await setup({ drySwap: router({}), pools });

      await expectCode(service.getQuote({ network, input: gnot, output: gns, exactType: 'EXACT_IN', amount: '1000000' }), AppErrorCode.SWAP_QUOTE_FAILED);
    }

    // Pages up to the bound without reaching the end: a partial search.
    const unrelated = poolsDev.data.filter(pool => ![pool.tokenA.path, pool.tokenB.path].includes(GNS));
    const bounded = await setup({ drySwap: router({}), poolPages: Array.from({ length: MAX_POOL_PAGES }, () => unrelated) });

    await expectCode(bounded.service.getQuote({ network: bounded.network, input: bounded.gnot, output: bounded.gns, exactType: 'EXACT_IN', amount: '1000000' }), AppErrorCode.SWAP_QUOTE_FAILED);
  });

  it('offers a retry when the suggested route is refused and a pool route check times out', async () => {
    const { service, network, gnot, gns } = await setup({ drySwap: router({ [direct(3000)]: new Error('timeout') }) });

    await expectCode(service.getQuote({ network, input: gnot, output: gns, exactType: 'EXACT_IN', amount: '1000000' }), AppErrorCode.SWAP_QUOTE_FAILED);
  });

  it('still quotes a pool route that fills while another pool check times out', async () => {
    const { service, network, gnot, gns } = await setup({ drySwap: router({ [direct(3000)]: new Error('timeout'), [direct(100)]: filled('1000000', '4000000') }) });

    expect((await service.getQuote({ network, input: gnot, output: gns, exactType: 'EXACT_IN', amount: '1000000' })).routeArr).toBe(direct(100));
  });

  it('checks nothing else when the suggested route fills', async () => {
    const { service, network, gnot, gns, env, dryExpressions } = await setup();

    expect((await service.getQuote({ network, input: gnot, output: gns, exactType: 'EXACT_IN', amount: '1000000' })).source).toBe('router-api');
    expect(dryExpressions).toHaveLength(1);
    expect(poolRequests(env)).toEqual([]);
  });

  it('does not trade the suggested route for a pool route when its own check fails in transport', async () => {
    const { service, network, gnot, gns, env, dryExpressions } = await setup({ drySwap: router({ [direct(3000)]: filled('1000000', '4100000') }, new Error('socket hang up')) });

    await expectCode(service.getQuote({ network, input: gnot, output: gns, exactType: 'EXACT_IN', amount: '1000000' }), AppErrorCode.SWAP_QUOTE_FAILED);
    expect(dryExpressions).toHaveLength(1);
    expect(poolRequests(env)).toEqual([]);
  });

  it('does not re-check a pool route the API already suggested', async () => {
    const single = { ...routeMainnet, estimatedRoutes: [{ ...routeMainnet.estimatedRoutes[1], quote: 100 }] };
    const { service, network, gnot, gns, dryExpressions } = await setup({ route: single, drySwap: router({ [direct(100)]: filled('1000000', '4000000') }) });

    expect((await service.getQuote({ network, input: gnot, output: gns, exactType: 'EXACT_IN', amount: '1000000' })).routeArr).toBe(direct(100));
    expect(routeArrOf(dryExpressions[0])).toBe(direct(3000));
    expect(dryExpressions.slice(1).map(routeArrOf).sort()).toEqual([direct(100), direct(10000)].sort());
  });

  it('does not let the already-tried suggested route take one of the pool checks', async () => {
    const single = { ...routeMainnet, estimatedRoutes: [{ ...routeMainnet.estimatedRoutes[1], quote: 100 }] };
    const [wugnotGns] = poolsDev.data;
    const middles = Array.from({ length: SWAP_MAX_ROUTES }, (_, index) => `gno.land/r/demo/m${index}.M`);
    const pools = [
      { ...wugnotGns, fee: 3000, tvl: '1000000000', tokenA: { path: WUGNOT }, tokenB: { path: GNS } },
      ...middles.flatMap((middle, index) => [
        { ...wugnotGns, fee: 3000, tvl: String(1000 + index), tokenA: { path: WUGNOT }, tokenB: { path: middle } },
        { ...wugnotGns, fee: 3000, tvl: String(1000 + index), tokenA: { path: middle }, tokenB: { path: GNS } },
      ]),
    ];
    // The shallowest route sits right past the cap when the refused suggestion takes a slot.
    const lastRoute = `${WUGNOT}:${middles[0]}:3000*POOL*${middles[0]}:${GNS}:3000`;
    const { service, network, gnot, gns, dryExpressions } = await setup({ route: single, pools, drySwap: router({ [lastRoute]: filled('1000000', '4000000') }) });

    expect((await service.getQuote({ network, input: gnot, output: gns, exactType: 'EXACT_IN', amount: '1000000' })).routeArr).toBe(lastRoute);
    expect(dryExpressions).toHaveLength(1 + SWAP_MAX_ROUTES);
  });

  describe('when the check budget is smaller than the pool candidates', () => {
    const throughMiddles = (count: number) => {
      const [wugnotGns] = poolsDev.data;
      const middles = Array.from({ length: count }, (_, index) => `gno.land/r/demo/m${index}.M`);
      const pools = middles.flatMap((middle, index) => [
        { ...wugnotGns, fee: 3000, tvl: String(1000 + index), tokenA: { path: WUGNOT }, tokenB: { path: middle } },
        { ...wugnotGns, fee: 3000, tvl: String(1000 + index), tokenA: { path: middle }, tokenB: { path: GNS } },
      ]);

      return { pools, shallowest: `${WUGNOT}:${middles[0]}:3000*POOL*${middles[0]}:${GNS}:3000` };
    };

    it('offers a retry, not insufficient liquidity, when unchecked candidates remain and every checked route is refused', async () => {
      const { pools } = throughMiddles(SWAP_MAX_ROUTES + 5);
      const { service, network, gnot, gns, dryExpressions } = await setup({ drySwap: router({}), pools });

      await expectCode(service.getQuote({ network, input: gnot, output: gns, exactType: 'EXACT_IN', amount: '1000000' }), AppErrorCode.SWAP_QUOTE_FAILED);
      expect(dryExpressions).toHaveLength(1 + SWAP_MAX_ROUTES);
    });

    it('offers a retry when the only fillable route is the one past the budget', async () => {
      const { pools, shallowest } = throughMiddles(SWAP_MAX_ROUTES + 1);
      const { service, network, gnot, gns } = await setup({ drySwap: router({ [shallowest]: filled('1000000', '4000000') }), pools });

      await expectCode(service.getQuote({ network, input: gnot, output: gns, exactType: 'EXACT_IN', amount: '1000000' }), AppErrorCode.SWAP_QUOTE_FAILED);
    });

    it('still reports insufficient liquidity when the budget covers every candidate', async () => {
      const { pools } = throughMiddles(SWAP_MAX_ROUTES);
      const { service, network, gnot, gns, dryExpressions } = await setup({ drySwap: router({}), pools });

      await expectCode(service.getQuote({ network, input: gnot, output: gns, exactType: 'EXACT_IN', amount: '1000000' }), AppErrorCode.SWAP_NO_ROUTE);
      expect(dryExpressions).toHaveLength(1 + SWAP_MAX_ROUTES);
    });

    it('quotes a filling route within the budget even when candidates remain unchecked', async () => {
      const { pools } = throughMiddles(SWAP_MAX_ROUTES + 5);
      const best = `${WUGNOT}:gno.land/r/demo/m${SWAP_MAX_ROUTES + 4}.M:3000*POOL*gno.land/r/demo/m${SWAP_MAX_ROUTES + 4}.M:${GNS}:3000`;
      const { service, network, gnot, gns } = await setup({ drySwap: router({ [best]: filled('1000000', '4000000') }), pools });

      expect((await service.getQuote({ network, input: gnot, output: gns, exactType: 'EXACT_IN', amount: '1000000' })).routeArr).toBe(best);
    });
  });
});
