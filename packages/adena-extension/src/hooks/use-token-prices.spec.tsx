import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { TokenPriceMap } from '@types';
import React from 'react';
import type { Mock } from 'vitest';

import { useAdenaContext } from './use-context';
import { useTokenPrices } from './use-token-prices';

vi.mock('./use-context', () => ({ useAdenaContext: vi.fn() }));

const REQUESTS = [{ tokenId: 'uatone', networkId: 'atomone-1' }];

const MAINNET_PRICES: TokenPriceMap = {
  'uatone:atomone-1': { tokenId: 'uatone', networkId: 'atomone-1', usd: 3.87, change24h: 1 },
};

function mockService(sourceId: string, prices: TokenPriceMap): Mock {
  const getTokenPrices = vi.fn().mockResolvedValue(prices);
  (useAdenaContext as Mock).mockReturnValue({
    tokenPriceService: { sourceId, getTokenPrices },
  });
  return getTokenPrices;
}

function makeWrapper(): React.FC<React.PropsWithChildren<unknown>> {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper: React.FC<React.PropsWithChildren<unknown>> = ({ children }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return Wrapper;
}

describe('useTokenPrices', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the quotes for the requested tokens', async () => {
    mockService('https://api.onbloc.xyz', MAINNET_PRICES);

    const { result } = renderHook(() => useTokenPrices(REQUESTS), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.tokenPrices).toEqual(MAINNET_PRICES));
  });

  it('drops the previous endpoint quotes when the API source changes', async () => {
    mockService('https://api.onbloc.xyz', MAINNET_PRICES);
    const wrapper = makeWrapper();

    // Same tokens on screen throughout: only the price endpoint changes, which
    // is exactly the case a token-identity-only key could not tell apart.
    const { result, rerender } = renderHook(() => useTokenPrices(REQUESTS), { wrapper });
    await waitFor(() => expect(result.current.tokenPrices).toEqual(MAINNET_PRICES));

    // A network with no price API: nothing to quote with.
    const getTokenPrices = mockService('', {});
    rerender();

    expect(result.current.tokenPrices).toEqual({});
    expect(result.current.isFetched).toBe(false);
    await waitFor(() => expect(getTokenPrices).toHaveBeenCalled());
    expect(result.current.tokenPrices).toEqual({});
  });

  it('asks the new source immediately rather than waiting for the next poll', async () => {
    mockService('https://api.onbloc.xyz', MAINNET_PRICES);
    const wrapper = makeWrapper();

    const { result, rerender } = renderHook(() => useTokenPrices(REQUESTS), { wrapper });
    await waitFor(() => expect(result.current.tokenPrices).toEqual(MAINNET_PRICES));

    const stagingPrices: TokenPriceMap = {
      'uatone:atomone-1': { tokenId: 'uatone', networkId: 'atomone-1', usd: 1.5, change24h: null },
    };
    mockService('https://staging.api.onbloc.xyz', stagingPrices);
    rerender();

    await waitFor(() => expect(result.current.tokenPrices).toEqual(stagingPrices));
  });

  it('does not call the service with nothing on screen', () => {
    const getTokenPrices = mockService('https://api.onbloc.xyz', MAINNET_PRICES);

    const { result } = renderHook(() => useTokenPrices([]), { wrapper: makeWrapper() });

    expect(result.current.tokenPrices).toEqual({});
    expect(getTokenPrices).not.toHaveBeenCalled();
  });

  describe('isAwaitingQuotes', () => {
    const OTHER_REQUESTS = [...REQUESTS, { tokenId: 'ugnot', networkId: 'gnoland-1' }];

    function mockHangingService(sourceId: string): void {
      (useAdenaContext as Mock).mockReturnValue({
        tokenPriceService: { sourceId, getTokenPrices: vi.fn().mockReturnValue(new Promise(() => {})) },
      });
    }

    afterEach(() => {
      vi.useRealTimers();
      onlineManager.setOnline(true);
    });

    it('does not wait with nothing on screen', () => {
      mockService('https://api.onbloc.xyz', MAINNET_PRICES);

      const { result } = renderHook(() => useTokenPrices([]), { wrapper: makeWrapper() });

      expect(result.current.isAwaitingQuotes).toBe(false);
    });

    it('does not wait again when the token set changes under the same source', async () => {
      mockService('https://api.onbloc.xyz', MAINNET_PRICES);
      let requests = REQUESTS;

      const { result, rerender } = renderHook(() => useTokenPrices(requests), {
        wrapper: makeWrapper(),
      });
      await waitFor(() => expect(result.current.isAwaitingQuotes).toBe(false));

      requests = OTHER_REQUESTS;
      rerender();

      expect(result.current.isAwaitingQuotes).toBe(false);
    });

    it('does not wait again after a failure when the token set changes', async () => {
      (useAdenaContext as Mock).mockReturnValue({
        tokenPriceService: {
          sourceId: 'https://api.onbloc.xyz',
          getTokenPrices: vi.fn().mockRejectedValue(new Error('down')),
        },
      });
      let requests = REQUESTS;

      const { result, rerender } = renderHook(() => useTokenPrices(requests), {
        wrapper: makeWrapper(),
      });
      await waitFor(() => expect(result.current.isError).toBe(true));

      requests = OTHER_REQUESTS;
      rerender();

      expect(result.current.isError).toBe(false);
      expect(result.current.isAwaitingQuotes).toBe(false);
    });

    it('does not wait while the query is paused offline', () => {
      onlineManager.setOnline(false);
      mockService('https://api.onbloc.xyz', MAINNET_PRICES);

      const { result } = renderHook(() => useTokenPrices(REQUESTS), { wrapper: makeWrapper() });

      expect(result.current.isAwaitingQuotes).toBe(false);
    });

    it('keeps the balance fallback when an offline fetch resumes', async () => {
      onlineManager.setOnline(false);
      let resolve: (prices: TokenPriceMap) => void = () => {};
      const getTokenPrices = vi.fn().mockReturnValue(
        new Promise<TokenPriceMap>((res) => {
          resolve = res;
        }),
      );
      (useAdenaContext as Mock).mockReturnValue({
        tokenPriceService: { sourceId: 'https://api.onbloc.xyz', getTokenPrices },
      });

      const { result } = renderHook(() => useTokenPrices(REQUESTS), { wrapper: makeWrapper() });
      expect(result.current.isAwaitingQuotes).toBe(false);
      expect(getTokenPrices).not.toHaveBeenCalled();

      // Let the resumed fetch publish its fetching state before checking.
      await act(async () => {
        onlineManager.setOnline(true);
        await new Promise(res => setTimeout(res, 20));
      });
      expect(getTokenPrices).toHaveBeenCalled();
      expect(result.current.isAwaitingQuotes).toBe(false);

      await act(async () => {
        resolve(MAINNET_PRICES);
      });
      await waitFor(() => expect(result.current.tokenPrices).toEqual(MAINNET_PRICES));
      expect(result.current.isAwaitingQuotes).toBe(false);
    });

    it('keeps the first-quote deadline across a remount', () => {
      vi.useFakeTimers();
      const getTokenPrices = vi.fn().mockReturnValue(new Promise(() => {}));
      (useAdenaContext as Mock).mockReturnValue({
        tokenPriceService: { sourceId: 'https://api.onbloc.xyz', getTokenPrices },
      });
      const wrapper = makeWrapper();

      const first = renderHook(() => useTokenPrices(REQUESTS), { wrapper });
      act(() => {
        vi.advanceTimersByTime(4_000);
      });
      first.unmount();

      const second = renderHook(() => useTokenPrices(REQUESTS), { wrapper });
      expect(second.result.current.isAwaitingQuotes).toBe(true);
      act(() => {
        vi.advanceTimersByTime(1_000);
      });
      expect(second.result.current.isAwaitingQuotes).toBe(false);
      expect(getTokenPrices).toHaveBeenCalledTimes(1);
    });

    it('does not wait on remount when the deadline passed while unmounted', () => {
      vi.useFakeTimers();
      mockHangingService('https://api.onbloc.xyz');
      const wrapper = makeWrapper();

      const first = renderHook(() => useTokenPrices(REQUESTS), { wrapper });
      act(() => {
        vi.advanceTimersByTime(4_000);
      });
      first.unmount();
      vi.advanceTimersByTime(2_000);

      const second = renderHook(() => useTokenPrices(REQUESTS), { wrapper });
      expect(second.result.current.isAwaitingQuotes).toBe(false);
    });

    it('does not wait again on remount once the limit has passed', () => {
      vi.useFakeTimers();
      mockHangingService('https://api.onbloc.xyz');
      const wrapper = makeWrapper();

      const first = renderHook(() => useTokenPrices(REQUESTS), { wrapper });
      act(() => {
        vi.advanceTimersByTime(5_000);
      });
      expect(first.result.current.isAwaitingQuotes).toBe(false);
      first.unmount();

      const second = renderHook(() => useTokenPrices(REQUESTS), { wrapper });
      expect(second.result.current.isAwaitingQuotes).toBe(false);
    });

    it('waits for a new source even after the previous one ran out the limit', () => {
      vi.useFakeTimers();
      mockHangingService('https://api.onbloc.xyz');

      const { result, rerender } = renderHook(() => useTokenPrices(REQUESTS), {
        wrapper: makeWrapper(),
      });
      act(() => {
        vi.advanceTimersByTime(5_000);
      });
      expect(result.current.isAwaitingQuotes).toBe(false);

      mockHangingService('https://staging.api.onbloc.xyz');
      rerender();

      expect(result.current.isAwaitingQuotes).toBe(true);
    });

    describe('remount after the source has answered', () => {
      const GNOT_REQUEST = { tokenId: 'ugnot', networkId: 'gnoland-1' };
      const GNOT_PRICE = { tokenId: 'ugnot', networkId: 'gnoland-1', usd: 2, change24h: null };
      const ALL_PRICES: TokenPriceMap = { ...MAINNET_PRICES, 'ugnot:gnoland-1': GNOT_PRICE };

      function mockDeferredService(sourceId: string): {
        getTokenPrices: Mock;
        resolveNext: (prices: TokenPriceMap) => void;
      } {
        const resolvers: ((prices: TokenPriceMap) => void)[] = [];
        const getTokenPrices = vi.fn().mockImplementation(
          () => new Promise<TokenPriceMap>(res => resolvers.push(res)),
        );
        (useAdenaContext as Mock).mockReturnValue({
          tokenPriceService: { sourceId, getTokenPrices },
        });
        return { getTokenPrices, resolveNext: prices => resolvers.shift()?.(prices) };
      }

      it('shows cached quotes from the same source for a new token set', async () => {
        mockService('https://api.onbloc.xyz', ALL_PRICES);
        const wrapper = makeWrapper();

        const first = renderHook(() => useTokenPrices([...REQUESTS, GNOT_REQUEST]), { wrapper });
        await waitFor(() => expect(first.result.current.tokenPrices).toEqual(ALL_PRICES));
        first.unmount();

        // Another account: a different token set, mounted fresh.
        mockDeferredService('https://api.onbloc.xyz');
        const second = renderHook(() => useTokenPrices([GNOT_REQUEST]), { wrapper });

        expect(second.result.current.isAwaitingQuotes).toBe(false);
        expect(second.result.current.tokenPrices['ugnot:gnoland-1']).toEqual(GNOT_PRICE);
      });

      it('waits again when nothing cached quotes the new token set', async () => {
        mockService('https://api.onbloc.xyz', MAINNET_PRICES);
        const wrapper = makeWrapper();

        const first = renderHook(() => useTokenPrices(REQUESTS), { wrapper });
        await waitFor(() => expect(first.result.current.tokenPrices).toEqual(MAINNET_PRICES));
        first.unmount();

        const { resolveNext } = mockDeferredService('https://api.onbloc.xyz');
        const second = renderHook(() => useTokenPrices([GNOT_REQUEST]), { wrapper });

        expect(second.result.current.isAwaitingQuotes).toBe(true);
        await act(async () => {
          resolveNext({ 'ugnot:gnoland-1': GNOT_PRICE });
        });
        await waitFor(() => expect(second.result.current.isAwaitingQuotes).toBe(false));
        expect(second.result.current.tokenPrices['ugnot:gnoland-1']).toEqual(GNOT_PRICE);
      });

      it('waits again after the first deadline has passed since an answer', async () => {
        vi.useFakeTimers();
        mockService('https://api.onbloc.xyz', MAINNET_PRICES);
        const wrapper = makeWrapper();

        const first = renderHook(() => useTokenPrices(REQUESTS), { wrapper });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(10);
        });
        expect(first.result.current.tokenPrices).toEqual(MAINNET_PRICES);
        first.unmount();
        // The deadline armed by the first wait fires after it was answered.
        await act(async () => {
          await vi.advanceTimersByTimeAsync(6_000);
        });

        mockDeferredService('https://api.onbloc.xyz');
        const second = renderHook(() => useTokenPrices([GNOT_REQUEST]), { wrapper });

        expect(second.result.current.isAwaitingQuotes).toBe(true);
      });

      it('still gives up on a remount wait that does not answer in time', () => {
        vi.useFakeTimers();
        mockHangingService('https://api.onbloc.xyz');
        const wrapper = makeWrapper();

        const { result } = renderHook(() => useTokenPrices([GNOT_REQUEST]), { wrapper });
        expect(result.current.isAwaitingQuotes).toBe(true);
        act(() => {
          vi.advanceTimersByTime(5_000);
        });
        expect(result.current.isAwaitingQuotes).toBe(false);
      });
    });

    it('holds until the first quotes arrive', async () => {
      mockService('https://api.onbloc.xyz', MAINNET_PRICES);

      const { result } = renderHook(() => useTokenPrices(REQUESTS), { wrapper: makeWrapper() });

      expect(result.current.isAwaitingQuotes).toBe(true);
      await waitFor(() => expect(result.current.tokenPrices).toEqual(MAINNET_PRICES));
      expect(result.current.isAwaitingQuotes).toBe(false);
    });

    it('stops waiting when the source answers without a quote', async () => {
      mockService('https://api.onbloc.xyz', {});

      const { result } = renderHook(() => useTokenPrices(REQUESTS), { wrapper: makeWrapper() });

      await waitFor(() => expect(result.current.isFetched).toBe(true));
      expect(result.current.isAwaitingQuotes).toBe(false);
    });

    it('does not wait on a network with no price API', () => {
      mockService('', {});

      const { result } = renderHook(() => useTokenPrices(REQUESTS), { wrapper: makeWrapper() });

      expect(result.current.isAwaitingQuotes).toBe(false);
    });

    it('does not wait for tokens on a network the wallet does not price', () => {
      mockService('https://api.onbloc.xyz', {});

      const { result } = renderHook(
        () => useTokenPrices([{ tokenId: 'ugnot', networkId: 'test13' }]),
        { wrapper: makeWrapper() },
      );

      expect(result.current.isAwaitingQuotes).toBe(false);
    });

    it('stops waiting when the first fetch fails', async () => {
      (useAdenaContext as Mock).mockReturnValue({
        tokenPriceService: {
          sourceId: 'https://api.onbloc.xyz',
          getTokenPrices: vi.fn().mockRejectedValue(new Error('down')),
        },
      });

      const { result } = renderHook(() => useTokenPrices(REQUESTS), { wrapper: makeWrapper() });

      expect(result.current.isAwaitingQuotes).toBe(true);
      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(result.current.isAwaitingQuotes).toBe(false);
    });

    it('gives up on a source that does not answer in time', () => {
      vi.useFakeTimers();
      mockHangingService('https://api.onbloc.xyz');

      const { result } = renderHook(() => useTokenPrices(REQUESTS), { wrapper: makeWrapper() });

      expect(result.current.isAwaitingQuotes).toBe(true);
      act(() => {
        vi.advanceTimersByTime(4_999);
      });
      expect(result.current.isAwaitingQuotes).toBe(true);
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(result.current.isAwaitingQuotes).toBe(false);
    });

    it('waits again for a new source after a network switch', async () => {
      mockService('https://api.onbloc.xyz', MAINNET_PRICES);
      const wrapper = makeWrapper();

      const { result, rerender } = renderHook(() => useTokenPrices(REQUESTS), { wrapper });
      await waitFor(() => expect(result.current.isAwaitingQuotes).toBe(false));

      let resolve: (prices: TokenPriceMap) => void = () => {};
      (useAdenaContext as Mock).mockReturnValue({
        tokenPriceService: {
          sourceId: 'https://staging.api.onbloc.xyz',
          getTokenPrices: vi.fn().mockReturnValue(
            new Promise<TokenPriceMap>((res) => {
              resolve = res;
            }),
          ),
        },
      });
      rerender();

      expect(result.current.isAwaitingQuotes).toBe(true);
      await act(async () => {
        resolve(MAINNET_PRICES);
      });
      await waitFor(() => expect(result.current.isAwaitingQuotes).toBe(false));
    });
  });
});
