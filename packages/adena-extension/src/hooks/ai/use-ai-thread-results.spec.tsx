import { installFakeChrome, removeFakeChrome } from '@common/ai/testing/fake-chrome';
import type { AiAccount } from '@common/provider/ai/ai-context';
import { act, renderHook } from '@testing-library/react';
import React, { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';

import { useAiThreadResults } from './use-ai-thread-results';

const identity = { chainId: 'onyx-1', owner: 'g1owner', signer: 'g1owner' };
const wrapper = ({ children }: { children: ReactNode }): React.ReactElement => <MemoryRouter>{children}</MemoryRouter>;

describe('writing results on threads', () => {
  const get = vi.fn();
  const addOutcome = vi.fn(async () => undefined);
  const account = { ai: { threads: { get, addOutcome } }, identity, key: 'k' } as unknown as AiAccount;
  const wait = (ms: number): Promise<void> => act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    installFakeChrome().local.set('ADENA_AI_ACTIVITY', [{
      id: 'p1',
      proposalId: 'p1',
      chainId: 'onyx-1',
      owner: 'g1owner',
      state: 'confirmed',
      threadId: 't1',
      items: [{ kind: 'send', to: 'g1to', amount: '1ugnot' }],
      expiresAt: 0,
      createdAt: 1,
      updatedAt: 1,
    }]);
    get.mockReset().mockRejectedValue(new Error('offline'));
    addOutcome.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    removeFakeChrome();
  });

  it('tries a failed write again by itself, a few times', async () => {
    const view = renderHook(() => useAiThreadResults(account, true), { wrapper });
    await wait(10 * 60 * 1000);
    expect(get).toHaveBeenCalledTimes(4);
    view.unmount();
  });

  it('writes as soon as the service answers again, and then stops', async () => {
    const view = renderHook(() => useAiThreadResults(account, true), { wrapper });
    await wait(0);
    get.mockResolvedValue({ result: { state: 'viewed' } });
    await wait(5_000);
    expect(addOutcome).toHaveBeenCalledOnce();
    await wait(10 * 60 * 1000);
    expect(get).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  it('writes when the network is back, also after the retries ran out', async () => {
    const view = renderHook(() => useAiThreadResults(account, true), { wrapper });
    await wait(10 * 60 * 1000);
    get.mockResolvedValue({ result: { state: 'viewed' } });
    window.dispatchEvent(new Event('online'));
    await wait(0);
    expect(addOutcome).toHaveBeenCalledOnce();
    view.unmount();
  });
});
