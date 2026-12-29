import { AiServiceError } from '@adena-wallet/ai-sdk';
import { installFakeChrome, removeFakeChrome } from '@common/ai/testing/fake-chrome';
import { deleteThread } from '@common/ai/thread-results';
import { threadSyncStore } from '@common/ai/thread-sync-store';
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
  const remove = vi.fn();
  const account = { ai: { threads: { get, addOutcome, delete: remove } }, identity, key: 'k' } as unknown as AiAccount;
  let areas: ReturnType<typeof installFakeChrome>;
  const wait = (ms: number): Promise<void> => act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    areas = installFakeChrome();
    areas.local.set('ADENA_AI_ACTIVITY', [{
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

  describe('a chat deletion noted while the screen stays', () => {
    const gone = new AiServiceError('not_found', 'gone', { status: 404 });
    const lost = new AiServiceError('network', 'offline');
    let sendMessage: ReturnType<typeof vi.spyOn>;
    const notes = (): string[] => [...areas.local.keys()].filter(name => name.startsWith('ADENA_AI_DELETING:'));
    /** The hook with nothing left to write, and what the service says of the deleted chat. */
    const mount = async (chat: 'gone' | 'there'): Promise<() => void> => {
      get.mockImplementation(async (_: unknown, threadId: string) => {
        if (threadId === 't9' && chat === 'gone') throw gone;
        return {};
      });
      const view = renderHook(() => useAiThreadResults(account, true), { wrapper });
      await wait(0);
      return view.unmount;
    };
    const ask = (): Promise<void> => act(() => deleteThread(account, 't9').catch(() => undefined));

    beforeEach(() => {
      remove.mockReset().mockRejectedValue(lost);
      sendMessage = vi.spyOn(chrome.runtime, 'sendMessage').mockImplementation(async () => ({ unlinked: true }));
    });

    it('unlinks a chat whose deletion lost its answer', async () => {
      const unmount = await mount('gone');
      await ask();
      await wait(10 * 60 * 1000);
      expect(sendMessage).toHaveBeenCalledTimes(1);
      expect(notes()).toEqual([]);
      unmount();
    });

    it('drops the note without unlinking when the chat stayed', async () => {
      const unmount = await mount('there');
      await ask();
      await wait(10 * 60 * 1000);
      expect(sendMessage).not.toHaveBeenCalled();
      expect(notes()).toEqual([]);
      unmount();
    });

    it('does not ask while a refusal can still arrive', async () => {
      const unmount = await mount('gone');
      remove.mockImplementation(async () => {
        await new Promise(resolve => setTimeout(resolve, 1_000));
        throw gone;
      });
      const asked = ask();
      await wait(10 * 60 * 1000);
      await asked;
      expect(sendMessage).not.toHaveBeenCalled();
      expect(notes()).toEqual([]);
      unmount();
    });

    it('looks again for a try noted while an older one was being settled', async () => {
      areas.local.set('ADENA_AI_DELETING:k:t9:older', 0);
      let answer: (() => void) | undefined;
      get.mockImplementation(async (_: unknown, threadId: string) => {
        if (threadId !== 't9') return {};
        if (answer) throw gone;
        await new Promise<void>((resolve) => {
          answer = resolve;
        });
        return {};
      });
      const view = renderHook(() => useAiThreadResults(account, true), { wrapper });
      await wait(0);
      await act(() => threadSyncStore.markDeleting('k', 't9'));
      // The older try ends with the chat still there, and the sync with nothing left of its own.
      await act(async () => answer?.());
      await wait(10 * 60 * 1000);
      expect(sendMessage).toHaveBeenCalledTimes(1);
      expect(notes()).toEqual([]);
      view.unmount();
    });

    it('settles a note another window wrote', async () => {
      const unmount = await mount('gone');
      await act(() => threadSyncStore.markDeleting('k', 't9'));
      await wait(10 * 60 * 1000);
      expect(sendMessage).toHaveBeenCalledTimes(1);
      expect(notes()).toEqual([]);
      unmount();
    });
  });
});
