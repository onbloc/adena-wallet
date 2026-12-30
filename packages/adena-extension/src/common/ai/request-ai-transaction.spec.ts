import type { TransactionRequest } from '@adena-wallet/ai-sdk';

import { BROADCAST_TIMEOUT_MS, requestAiTransaction, SignedAiTransaction } from './request-ai-transaction';
import { installFakeChrome, removeFakeChrome } from './testing/fake-chrome';

const HASH = 'ab'.repeat(32);
const request = { proposalId: 'p1', owner: 'g1a', expiresAt: 1_600_000 } as TransactionRequest;

describe('requestAiTransaction', () => {
  let posted: Record<string, unknown>[];
  let dropPort: () => void;
  const disconnect = vi.fn();
  const sendMessage = vi.fn();
  /** A request that reached a node. */
  const sent = vi.fn();
  const isStillSelected = vi.fn();
  const release = vi.fn(async () => undefined);
  let areas: ReturnType<typeof installFakeChrome>;
  /** Like the provider: asks before every request, and goes on to the next node only without an answer. */
  const broadcast = async (maySend?: () => Promise<boolean>): Promise<unknown> => {
    for (const node of ['first', 'fallback']) {
      if (maySend && !(await maySend())) throw new Error('The transaction may not be sent any more');
      try {
        return await sent(node);
      }
      catch (error) {
        if (node === 'fallback' || (error as Error).message !== 'Failed to fetch') throw error;
      }
    }
    return undefined;
  };
  const signed: SignedAiTransaction = { hash: HASH, sequence: 0, broadcast, release };

  const send = (sign = async (): Promise<SignedAiTransaction> => signed, signal = new AbortController().signal) =>
    requestAiTransaction(request, { signer: 'g1a', rpcUrl: 'https://rpc', sign, isStillSelected, signal });
  const answers = (): unknown[] => posted.filter(({ type }) => type === 'answer');

  beforeEach(async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    posted = [];
    disconnect.mockReset();
    release.mockClear();
    sent.mockReset().mockResolvedValue({});
    isStillSelected.mockReset().mockResolvedValue(true);
    sendMessage.mockReset().mockResolvedValue({ accepted: true });
    areas = installFakeChrome();
    await chrome.storage.local.set({ ADENA_AI_CONSENTS: ['g1a', 'g1b'] });
    Object.assign(chrome.runtime, {
      sendMessage,
      connect: () => {
        let reply = (_message: unknown): void => undefined;
        return {
          onMessage: { addListener: (listener: typeof reply) => (reply = listener) },
          onDisconnect: { addListener: (listener: () => void) => (dropPort = listener) },
          disconnect,
          postMessage: (message: Record<string, unknown>) => {
            posted.push(message);
            if (message.type === 'request') reply({ ok: true, status: 'started', requestKey: 'k' });
          },
        };
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    removeFakeChrome();
  });

  it('answers with the end of the broadcast and lets go of the device', async () => {
    await expect(send()).resolves.toEqual({ status: 'started' });
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith({ type: 'ADENA_AI_TRANSACTION_SUBMIT', requestKey: 'k', hash: HASH });
    expect(answers()).toEqual([{ type: 'answer', outcome: 'success' }]);
    expect(release).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('sends nothing when the background does not answer in time', async () => {
    sendMessage.mockReturnValue(new Promise(() => undefined));
    const result = expect(send()).rejects.toMatchObject({ reason: 'refused' });
    await vi.advanceTimersByTimeAsync(10_000);
    await result;
    expect(sent).not.toHaveBeenCalled();
    expect(answers()).toEqual([{ type: 'answer', outcome: 'failure', notSent: true }]);
  });

  it('sends nothing when it was cancelled during the last check', async () => {
    const controller = new AbortController();
    sendMessage.mockImplementation(async () => {
      controller.abort();
      return { accepted: true };
    });
    await expect(send(undefined, controller.signal)).rejects.toMatchObject({ reason: 'cancelled' });
    expect(sent).not.toHaveBeenCalled();
    expect(answers()).toEqual([{ type: 'answer', outcome: 'failure', notSent: true }]);
  });

  it.each([
    ['changed', async () => false],
    ['cannot be read', () => Promise.reject(new Error('no'))],
    ['is not read in time', () => new Promise(() => undefined)],
  ])('sends nothing when the wallet %s after the yes of the background', async (_name, check) => {
    isStillSelected.mockImplementation(check);
    const result = expect(send()).rejects.toMatchObject({ reason: 'refused' });
    await vi.advanceTimersByTimeAsync(5_000);
    await result;
    expect(sendMessage).toHaveBeenCalledOnce();
    expect(sent).not.toHaveBeenCalled();
    expect(answers()).toEqual([{ type: 'answer', outcome: 'failure', notSent: true }]);
  });

  it.each([
    ['the AI was turned off', () => chrome.storage.local.set({ ADENA_LABS_AI_ENABLED: false })],
    ['the consent of the owner was removed', () => chrome.storage.local.set({ ADENA_AI_CONSENTS: ['g1b'] })],
    ['the AI settings cannot be read', async () => {
      vi.spyOn(chrome.storage.local, 'get').mockRejectedValue(new Error('no'));
    }],
  ])('sends nothing when %s after the yes of the background', async (_name, change) => {
    sendMessage.mockImplementation(async () => {
      await change();
      return { accepted: true };
    });
    await expect(send()).rejects.toMatchObject({ reason: 'refused' });
    expect(sent).not.toHaveBeenCalled();
    expect(answers()).toEqual([{ type: 'answer', outcome: 'failure', notSent: true }]);
  });

  it('sends when another address loses its consent', async () => {
    sendMessage.mockImplementation(async () => {
      await chrome.storage.local.set({ ADENA_AI_CONSENTS: ['g1a'] });
      return { accepted: true };
    });
    await send();
    expect(sent).toHaveBeenCalledOnce();
  });

  it.each<[string, Record<string, unknown>]>([
    ['the AI is turned off', { ADENA_LABS_AI_ENABLED: false }],
    ['the consent of the owner is removed', { ADENA_AI_CONSENTS: ['g1b'] }],
  ])('sends nothing when %s while the wallet is still read', async (_name, change) => {
    isStillSelected.mockImplementationOnce(async () => {
      await chrome.storage.local.set(change);
      return true;
    });
    await expect(send()).rejects.toMatchObject({ reason: 'refused' });
    expect(sent).not.toHaveBeenCalled();
    expect(answers()).toEqual([{ type: 'answer', outcome: 'failure', notSent: true }]);
  });

  it('sends nothing when Firefox takes its data consent back while the wallet is read', async () => {
    let granted = ['financialAndPaymentInfo', 'personalCommunications', 'locationInfo'];
    const listeners = new Set<(removed: object) => void>();
    vi.stubGlobal('browser', {
      permissions: {
        getAll: async () => ({ data_collection: granted }),
        onRemoved: {
          addListener: (listener: (removed: object) => void) => listeners.add(listener),
          removeListener: (listener: (removed: object) => void) => listeners.delete(listener),
        },
      },
    });
    isStillSelected.mockImplementationOnce(async () => {
      granted = [];
      listeners.forEach(listener => listener({ data_collection: ['locationInfo'] }));
      return true;
    });
    await expect(send()).rejects.toMatchObject({ reason: 'refused' });
    expect(sent).not.toHaveBeenCalled();
    expect(answers()).toEqual([{ type: 'answer', outcome: 'failure', notSent: true }]);
    expect(listeners.size).toBe(0);
  });

  it.each([
    ['the wallet is locked', () => chrome.storage.session.remove('ENCRYPTED_PASSWORD')],
    ['another account is selected', () => chrome.storage.local.set({ ADENA_DATA: 'other account' })],
  ])('sends nothing when %s while the AI settings are still read', async (_name, change) => {
    await chrome.storage.session.set({ ENCRYPTED_PASSWORD: 'x' });
    let selected = true;
    isStillSelected.mockImplementation(async () => selected);
    const get = chrome.storage.local.get.bind(chrome.storage.local);
    vi.spyOn(chrome.storage.local, 'get').mockImplementationOnce((async (keys: string[]) => {
      const values = await get(keys);
      // The wallet answered yes before this.
      await new Promise(resolve => setTimeout(resolve, 100));
      selected = false;
      await change();
      return values;
    }) as never);
    const result = expect(send()).rejects.toMatchObject({ reason: 'refused' });
    await vi.advanceTimersByTimeAsync(100);
    await result;
    expect(sent).not.toHaveBeenCalled();
    expect(answers()).toEqual([{ type: 'answer', outcome: 'failure', notSent: true }]);
  });

  // The fake storage notifies at once, so these change it behind its back.
  it.each([
    ['the wallet is locked', () => areas.session.delete('ENCRYPTED_PASSWORD')],
    ['another account is selected', () => areas.local.set('ADENA_DATA', 'other account')],
  ])('sends nothing when %s while the AI settings are slow to read, before any notification', async (_name, change) => {
    areas.session.set('ENCRYPTED_PASSWORD', 'x');
    areas.local.set('ADENA_DATA', 'account');
    isStillSelected.mockImplementation(async () =>
      areas.session.has('ENCRYPTED_PASSWORD') && areas.local.get('ADENA_DATA') === 'account');
    const get = chrome.storage.local.get.bind(chrome.storage.local);
    vi.spyOn(chrome.storage.local, 'get').mockImplementationOnce((async (keys: string[]) => {
      await new Promise(resolve => setTimeout(resolve, 100));
      change();
      return get(keys);
    }) as never);
    const result = expect(send()).rejects.toMatchObject({ reason: 'refused' });
    await vi.advanceTimersByTimeAsync(100);
    await result;
    expect(sent).not.toHaveBeenCalled();
    expect(answers()).toEqual([{ type: 'answer', outcome: 'failure', notSent: true }]);
  });

  it('reads again and sends when something else changes during the last check', async () => {
    isStillSelected.mockImplementationOnce(async () => {
      await chrome.storage.local.set({ ADENA_AI_CONSENTS: ['g1a'] });
      return true;
    });
    await send();
    expect(isStillSelected).toHaveBeenCalledTimes(2);
    expect(sent).toHaveBeenCalledOnce();
  });

  it('sends nothing when the storage keeps changing during the last check', async () => {
    let writes = 0;
    isStillSelected.mockImplementation(async () => {
      await chrome.storage.local.set({ OTHER: ++writes });
      return true;
    });
    await expect(send()).rejects.toMatchObject({ reason: 'refused' });
    expect(isStillSelected).toHaveBeenCalledTimes(3);
    expect(sent).not.toHaveBeenCalled();
  });

  it('stops watching and reading once the last check timed out', async () => {
    const removeListener = vi.spyOn(chrome.storage.onChanged, 'removeListener');
    let answer = (_selected: boolean): void => undefined;
    isStillSelected.mockImplementation(async () => {
      await chrome.storage.local.set({ OTHER: 1 });
      return new Promise<boolean>(resolve => (answer = resolve));
    });
    const result = expect(send()).rejects.toMatchObject({ reason: 'refused' });
    await vi.advanceTimersByTimeAsync(5_000);
    await result;
    expect(removeListener).toHaveBeenCalledOnce();
    // A late answer to an overlapped read starts no other one.
    answer(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(isStillSelected).toHaveBeenCalledOnce();
  });

  it('sends nothing when it was cancelled while the wallet was read', async () => {
    const controller = new AbortController();
    isStillSelected.mockImplementation(async () => {
      controller.abort();
      return true;
    });
    await expect(send(undefined, controller.signal)).rejects.toMatchObject({ reason: 'cancelled' });
    expect(sent).not.toHaveBeenCalled();
    expect(answers()).toEqual([{ type: 'answer', outcome: 'failure', notSent: true }]);
  });

  it.each([
    ['sends just before the proposal expires', 1_599_999, 1],
    ['sends nothing when it expires while the wallet is read', 1_600_000, 0],
  ])('%s', async (_name, now, requests) => {
    isStillSelected.mockImplementation(async () => {
      vi.setSystemTime(now);
      return true;
    });
    const result = send();
    if (requests) await result;
    else await expect(result).rejects.toMatchObject({ reason: 'expired' });
    expect(sent).toHaveBeenCalledTimes(requests);
    expect(answers()).toEqual([requests
      ? { type: 'answer', outcome: 'success' }
      : { type: 'answer', outcome: 'failure', notSent: true }]);
  });

  it('does not wait forever for a node and never says it was not sent', async () => {
    sent.mockReturnValue(new Promise(() => undefined));
    const result = send();
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(result).resolves.toEqual({ status: 'started' });
    expect(answers()).toEqual([{ type: 'answer', outcome: 'failure' }]);
  });

  describe('the request to the fallback node', () => {
    const PLAIN_FAILURE = [{ type: 'answer', outcome: 'failure' }];
    /** The first node does not answer, and `change` comes before the next one is asked. */
    const losing = (change: () => unknown): void => {
      sent.mockImplementationOnce(async () => {
        await change();
        throw new Error('Failed to fetch');
      });
    };

    beforeEach(async () => {
      await chrome.storage.session.set({ ENCRYPTED_PASSWORD: 'x' });
      isStillSelected.mockImplementation(async () => areas.session.has('ENCRYPTED_PASSWORD'));
    });

    it('is made while nothing changed', async () => {
      losing(() => undefined);
      await expect(send()).resolves.toEqual({ status: 'started' });
      expect(sent.mock.calls).toEqual([['first'], ['fallback']]);
      expect(answers()).toEqual([{ type: 'answer', outcome: 'success' }]);
    });

    // Behind the back of the fake storage, so that only a new read can tell.
    it.each<[string, () => unknown]>([
      ['the wallet was locked', () => areas.session.delete('ENCRYPTED_PASSWORD')],
      ['the consent was removed', () => areas.local.set('ADENA_AI_CONSENTS', ['g1b'])],
      ['the AI was turned off', () => areas.local.set('ADENA_LABS_AI_ENABLED', false)],
      ['the proposal expired', () => vi.setSystemTime(1_600_000)],
    ])('is not made once %s, and the first one is left to the background', async (_name, change) => {
      losing(change);
      await expect(send()).resolves.toEqual({ status: 'started' });
      expect(sent.mock.calls).toEqual([['first']]);
      expect(answers()).toEqual(PLAIN_FAILURE);
      expect(release).toHaveBeenCalledOnce();
    });

    it('is still made after a cancel, which came too late', async () => {
      const controller = new AbortController();
      losing(() => controller.abort());
      await expect(send(undefined, controller.signal)).resolves.toEqual({ status: 'started' });
      expect(sent).toHaveBeenCalledTimes(2);
    });

    it('is not made once the answer was given', async () => {
      let lose = (_error: Error): void => undefined;
      sent.mockReturnValueOnce(new Promise((_, reject) => (lose = reject)));
      const result = send();
      await vi.advanceTimersByTimeAsync(BROADCAST_TIMEOUT_MS);
      await expect(result).resolves.toEqual({ status: 'started' });
      expect(answers()).toEqual(PLAIN_FAILURE);
      lose(new Error('Failed to fetch'));
      await vi.advanceTimersByTimeAsync(0);
      expect(sent).toHaveBeenCalledOnce();
    });

    it('is not made when the answer is given while the wallet is read for it', async () => {
      let answer = (_selected: boolean): void => undefined;
      sent.mockImplementationOnce(async () => {
        await new Promise(resolve => setTimeout(resolve, BROADCAST_TIMEOUT_MS - 1));
        isStillSelected.mockReturnValue(new Promise<boolean>(resolve => (answer = resolve)));
        throw new Error('Failed to fetch');
      });
      const result = send();
      await vi.advanceTimersByTimeAsync(BROADCAST_TIMEOUT_MS);
      await result;
      answer(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(sent).toHaveBeenCalledOnce();
      expect(answers()).toEqual(PLAIN_FAILURE);
    });
  });

  it('says that nothing was sent when it fails before any request', async () => {
    const failing = { ...signed, broadcast: () => Promise.reject(new Error('It cannot be encoded')) };
    await expect(send(async () => failing)).rejects.toMatchObject({ reason: 'refused' });
    expect(answers()).toEqual([{ type: 'answer', outcome: 'failure', notSent: true }]);
  });

  it('keeps the background running while a device is waited for, and lets a late signature go', async () => {
    const controller = new AbortController();
    let confirm = (_signed: SignedAiTransaction): void => undefined;
    const result = expect(send(() => new Promise(resolve => (confirm = resolve)), controller.signal))
      .rejects.toMatchObject({ reason: 'cancelled' });
    await vi.advanceTimersByTimeAsync(45_000);
    expect(posted.filter(({ type }) => type === 'ping')).toHaveLength(2);
    controller.abort();
    await result;
    confirm(signed);
    await vi.advanceTimersByTimeAsync(0);
    expect(release).toHaveBeenCalledOnce();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('tells a restarted background that nothing was sent when its yes was lost', async () => {
    sendMessage.mockImplementationOnce(async () => {
      dropPort();
      throw new Error('The message port closed');
    });
    await expect(send()).rejects.toMatchObject({ reason: 'refused' });
    expect(sent).not.toHaveBeenCalled();
    expect(sendMessage).toHaveBeenLastCalledWith({ type: 'ADENA_AI_ACTIVITY_REFRESH', notSent: 'k' });
  });

  it('asks a restarted background to look for the transaction', async () => {
    sent.mockImplementation(async () => dropPort());
    await send();
    expect(answers()).toEqual([]);
    expect(sendMessage).toHaveBeenLastCalledWith({ type: 'ADENA_AI_ACTIVITY_REFRESH' });
  });
});
