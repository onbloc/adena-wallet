import { act, renderHook, waitFor } from '@testing-library/react-native';

import { ChainFamily } from '../../../src/domain/network';
import { Token, TokenType } from '../../../src/domain/token';
import { queryKeys } from '../../../src/queries/query-keys';
import { useRegistrySearchCoverage, useTokenBalancesQuery, useTokenListQuery, useTokenPricesQuery, useTokenRegistryQuery } from '../../../src/queries/token.queries';
import { ACCOUNT, createWrapper, NETWORK } from '../../helpers/query-wrapper';

const token = (id: string): Token => ({ id, networkId: NETWORK.id, family: ChainFamily.GNO, type: TokenType.GRC20, name: id, symbol: id.toUpperCase(), decimals: 6, isNative: false });
const TOKENS = [token('a'), token('b')];

describe('useTokenListQuery', () => {
  it('loads the managed token list', async () => {
    const tokenService = { getTokenList: jest.fn().mockResolvedValue(TOKENS) };
    const { Wrapper } = createWrapper({ tokenService });
    const { result } = await renderHook(() => useTokenListQuery(ACCOUNT, NETWORK), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.data).toBe(TOKENS));
    expect(tokenService.getTokenList).toHaveBeenCalledWith(ACCOUNT, NETWORK);
  });

  it('stays idle without an account', async () => {
    const tokenService = { getTokenList: jest.fn() };
    const { Wrapper, client } = createWrapper({ tokenService });

    await renderHook(() => useTokenListQuery(null, NETWORK), { wrapper: Wrapper });
    expect(tokenService.getTokenList).not.toHaveBeenCalled();
    expect(client.getQueryCache().find({ queryKey: queryKeys.tokenList(NETWORK.id, 'none') })).toBeDefined();
  });
});

describe('useTokenBalancesQuery', () => {
  it('loads balances keyed by the token ids', async () => {
    const tokenService = { getBalances: jest.fn().mockResolvedValue({ a: '1' }) };
    const { Wrapper, client } = createWrapper({ tokenService });
    const { result } = await renderHook(() => useTokenBalancesQuery(ACCOUNT, NETWORK, TOKENS), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.data).toEqual({ a: '1' }));
    expect(tokenService.getBalances).toHaveBeenCalledWith(ACCOUNT, NETWORK, TOKENS);
    expect(client.getQueryData(queryKeys.tokenBalances(NETWORK.id, ACCOUNT.id, ['a', 'b']))).toEqual({ a: '1' });
  });

  it('stays idle without an account or tokens', async () => {
    const tokenService = { getBalances: jest.fn() };
    const { Wrapper } = createWrapper({ tokenService });

    await renderHook(() => useTokenBalancesQuery(null, NETWORK, TOKENS), { wrapper: Wrapper });
    await renderHook(() => useTokenBalancesQuery(ACCOUNT, NETWORK, []), { wrapper: Wrapper });
    expect(tokenService.getBalances).not.toHaveBeenCalled();
  });
});

describe('useTokenPricesQuery', () => {
  it('loads prices on supported networks', async () => {
    const priceService = { isSupported: jest.fn().mockReturnValue(true), getPrices: jest.fn().mockResolvedValue({ 'a:gno-test': { usd: 1 } }) };
    const { Wrapper } = createWrapper({ priceService });
    const { result } = await renderHook(() => useTokenPricesQuery(NETWORK, TOKENS), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.data).toEqual({ 'a:gno-test': { usd: 1 } }));
    expect(priceService.getPrices).toHaveBeenCalledWith(TOKENS, NETWORK);
  });

  it('stays idle on unsupported networks or without tokens', async () => {
    const unsupported = { isSupported: jest.fn().mockReturnValue(false), getPrices: jest.fn() };
    const supported = { isSupported: jest.fn().mockReturnValue(true), getPrices: jest.fn() };

    await renderHook(() => useTokenPricesQuery(NETWORK, TOKENS), { wrapper: createWrapper({ priceService: unsupported }).Wrapper });
    await renderHook(() => useTokenPricesQuery(NETWORK, []), { wrapper: createWrapper({ priceService: supported }).Wrapper });
    expect(unsupported.getPrices).not.toHaveBeenCalled();
    expect(supported.getPrices).not.toHaveBeenCalled();
  });
});

describe('useTokenRegistryQuery', () => {
  it('pages by offset until the total is loaded', async () => {
    const page = (count: number) => Array.from({ length: count }, (_, index) => token(`t${index}`));
    const tokenService = {
      searchRegistry: jest.fn()
        .mockResolvedValueOnce({ tokens: page(50), total: 70 })
        .mockResolvedValueOnce({ tokens: page(20), total: 70 }),
    };
    const { Wrapper } = createWrapper({ tokenService });
    const { result } = await renderHook(() => useTokenRegistryQuery(NETWORK), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.hasNextPage).toBe(true));
    expect(tokenService.searchRegistry).toHaveBeenLastCalledWith(NETWORK, 0, 50);

    await act(async () => {
      await result.current.fetchNextPage();
    });

    expect(tokenService.searchRegistry).toHaveBeenLastCalledWith(NETWORK, 50, 50);
    await waitFor(() => expect(result.current.hasNextPage).toBe(false));
  });

  it('has no next page for an empty registry', async () => {
    const tokenService = { searchRegistry: jest.fn().mockResolvedValue({ tokens: [], total: 0 }) };
    const { Wrapper } = createWrapper({ tokenService });
    const { result } = await renderHook(() => useTokenRegistryQuery(NETWORK), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.hasNextPage).toBe(false);
  });
});

describe('useRegistrySearchCoverage', () => {
  const PAGE = 50;
  const fillers = (offset: number) => Array.from({ length: PAGE }, (_, index) => token(`t${offset + index}`));
  const flush = () => act(() => new Promise<void>((done) => {
    setTimeout(done, 20);
  }));
  const render = (searchRegistry: jest.Mock, active: boolean) => {
    const { Wrapper } = createWrapper({ tokenService: { searchRegistry } });

    return renderHook(({ on }: { on: boolean }) => {
      const registry = useTokenRegistryQuery(NETWORK);

      return { registry, loading: useRegistrySearchCoverage(registry, on) };
    }, { wrapper: Wrapper, initialProps: { on: active } });
  };

  it('loads the remaining pages one at a time while active, then stops', async () => {
    let inFlight = 0;
    let peak = 0;
    const searchRegistry = jest.fn(async (_network, offset: number) => {
      peak = Math.max(peak, ++inFlight);
      await new Promise(done => setTimeout(done, 5));
      inFlight--;

      return { tokens: fillers(offset), total: PAGE * 3 };
    });
    const { result } = await render(searchRegistry, true);

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(searchRegistry.mock.calls.map(call => call[1])).toEqual([0, PAGE, PAGE * 2]);
    expect(peak).toBe(1);
    expect(result.current.registry.hasNextPage).toBe(false);
  });

  it('loads nothing beyond the first page while inactive', async () => {
    const searchRegistry = jest.fn(async (_network, offset: number) => ({ tokens: fillers(offset), total: PAGE * 3 }));
    const { result } = await render(searchRegistry, false);

    await waitFor(() => expect(result.current.registry.isSuccess).toBe(true));
    await flush();
    expect(searchRegistry).toHaveBeenCalledTimes(1);
    expect(result.current.loading).toBe(false);
  });

  it('stops at the page cap', async () => {
    const searchRegistry = jest.fn(async (_network, offset: number) => ({ tokens: fillers(offset), total: PAGE * 1000 }));
    const { result } = await render(searchRegistry, true);

    await waitFor(() => expect(result.current.loading).toBe(false), { timeout: 3000 });
    await flush();
    expect(searchRegistry).toHaveBeenCalledTimes(20);
    expect(result.current.registry.hasNextPage).toBe(true);
  });

  it('does not retry a failed page during the search, but once when a new search starts', async () => {
    let failing = true;
    const searchRegistry = jest.fn(async (_network, offset: number) => {
      if (offset === PAGE && failing) {
        throw new Error('rpc down');
      }

      return { tokens: fillers(offset), total: PAGE * 3 };
    });
    const { result, rerender } = await render(searchRegistry, true);

    await waitFor(() => expect(result.current.registry.isError).toBe(true));
    await flush();
    expect(searchRegistry.mock.calls.map(call => call[1])).toEqual([0, PAGE]);
    expect(result.current.loading).toBe(false);

    // Retyped while still failing: one retry, no loop.
    await rerender({ on: false });
    await rerender({ on: true });
    await flush();
    expect(searchRegistry.mock.calls.map(call => call[1])).toEqual([0, PAGE, PAGE]);

    failing = false;
    await rerender({ on: false });
    await rerender({ on: true });
    await waitFor(() => expect(result.current.registry.hasNextPage).toBe(false));
    expect(searchRegistry.mock.calls.map(call => call[1])).toEqual([0, PAGE, PAGE, PAGE, PAGE * 2]);
    expect(result.current.registry.isError).toBe(false);
    expect(result.current.loading).toBe(false);
  });

  it('waits for a running fetch instead of starting another', async () => {
    let release!: () => void;
    const searchRegistry = jest.fn(async (_network, offset: number) => {
      if (offset === 0) {
        await new Promise<void>((done) => {
          release = done;
        });
      }

      return { tokens: fillers(offset), total: PAGE * 2 };
    });
    const { result } = await render(searchRegistry, true);

    await flush();
    expect(searchRegistry).toHaveBeenCalledTimes(1);
    expect(result.current.loading).toBe(true);

    await act(async () => release());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(searchRegistry.mock.calls.map(call => call[1])).toEqual([0, PAGE]);
  });
  it('lets a background refetch finish before loading more', async () => {
    let gate: Promise<void> | null = null;
    let release!: () => void;
    const searchRegistry = jest.fn(async (_network, offset: number) => {
      if (gate) {
        await gate;
      }

      return { tokens: fillers(offset), total: PAGE * 3 };
    });
    const { result, rerender } = await render(searchRegistry, false);

    await waitFor(() => expect(result.current.registry.isSuccess).toBe(true));
    gate = new Promise<void>((done) => {
      release = done;
    });

    let refetched: Promise<unknown> | undefined;

    await act(async () => {
      refetched = result.current.registry.refetch();
    });
    await rerender({ on: true });
    await flush();
    expect(searchRegistry.mock.calls.map(call => call[1])).toEqual([0, 0]);

    gate = null;
    await act(async () => release());
    await act(async () => {
      await refetched;
    });
    await waitFor(() => expect(result.current.registry.hasNextPage).toBe(false));
    expect(searchRegistry.mock.calls.map(call => call[1])).toEqual([0, 0, PAGE, PAGE * 2]);
    expect(result.current.registry.data?.pages).toHaveLength(3);
  });
});
