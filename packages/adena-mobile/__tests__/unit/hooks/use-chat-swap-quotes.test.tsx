import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import React, { PropsWithChildren } from 'react';

import { ChatMessageView } from '../../../src/components/view-models';
import { ContainerProvider } from '../../../src/di/container-provider';
import { useChatSwapQuotes } from '../../../src/hooks/use-chat-swap-quotes';
import { SWAP_QUOTE_TTL_MS } from '../../../src/services/swap.service';
import { GnoswapFakeOptions, GNS, installGnoswapFakes } from '../../helpers/gnoswap-fakes';
import { createQueryClient } from '../../helpers/render-screen';
import { createTestContainer } from '../../helpers/test-container';

const LOOKUP = { timeout: 3000 };

const swapMessage = (id: string, swap: Partial<NonNullable<ChatMessageView['swap']>> = {}): ChatMessageView => ({
  id,
  role: 'assistant',
  text: '',
  swap: { title: 'Swap GNOT → GNS', inputTokenId: 'ugnot', outputTokenId: GNS, amount: '1', ...swap },
});

const setup = (messages: ChatMessageView[], options: GnoswapFakeOptions = {}) => {
  const env = createTestContainer();

  installGnoswapFakes(env, options);
  const network = env.container.networkService.getCurrentNetwork();
  const wrapper = ({ children }: PropsWithChildren): React.JSX.Element => (
    <ContainerProvider container={env.container}>
      <QueryClientProvider client={createQueryClient()}>{children}</QueryClientProvider>
    </ContainerProvider>
  );

  return renderHook(() => useChatSwapQuotes(network, messages), { wrapper });
};

describe('useChatSwapQuotes', () => {
  it('estimates what the amount sold receives, with the rate and price impact', async () => {
    const { result } = await setup([swapMessage('m1')]);

    expect(result.current.m1.status).toBe('loading');
    await waitFor(() => expect(result.current.m1.status).toBe('ready'), LOOKUP);
    expect(result.current.m1.rows.map(row => row.label)).toEqual(['You receive', 'Rate', 'Price impact']);
    expect(result.current.m1.rows[0].value).toBe('≈ 4.15136 GNS');
    expect(result.current.m1.rows[1].value).toMatch(/^1 GNOT = 4\.15136 GNS/);
  });

  it('has nothing to estimate for a swap without an amount or unresolved tokens', async () => {
    const { result } = await setup([swapMessage('no-amount', { amount: undefined }), swapMessage('no-token', { outputTokenId: undefined })]);

    expect(result.current).toEqual({});
  });

  it.each([
    ['an amount below the smallest unit', { amount: '0.0000001' }, {}],
    ['a token the swap screen does not list', { outputTokenId: 'gno.land/r/unknown.XYZ' }, {}],
    ['no route between the tokens', {}, { route: { estimatedRoutes: [] }, pools: [] }],
  ])('marks %s as unavailable instead of estimating', async (_name, swap, options) => {
    const { result } = await setup([swapMessage('m1', swap)], options);

    await waitFor(() => expect(result.current.m1).toEqual({ status: 'unavailable', rows: [] }), LOOKUP);
  });

  it('stops showing an estimate once it is older than the swap screen accepts', async () => {
    jest.useFakeTimers({ advanceTimers: true });

    try {
      const { result } = await setup([swapMessage('m1')]);

      await waitFor(() => expect(result.current.m1.status).toBe('ready'), LOOKUP);
      await act(async () => {
        jest.advanceTimersByTime(SWAP_QUOTE_TTL_MS + 1000);
      });
      expect(result.current.m1).toEqual({ status: 'expired', rows: [] });
    }
    finally {
      jest.useRealTimers();
    }
  });
});
