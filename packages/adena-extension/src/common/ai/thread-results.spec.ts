import { type AdenaAi, AiServiceError, type TransactionOutcome, type WalletIdentity } from '@adena-wallet/ai-sdk';

import type { AiActivity, AiActivityState } from './ai-activity';
import { aiLastChatStore } from './ai-last-chat';
import { clearAiStorage } from './clear-ai-storage';
import { installFakeChrome, removeFakeChrome } from './testing/fake-chrome';
import { deleteThread, markThreadActed, syncThreadResults } from './thread-results';
import { threadSyncStore } from './thread-sync-store';

const identity: WalletIdentity = { chainId: 'onyx-1', owner: 'g1owner', signer: 'g1owner' };
const HOUR = 60 * 60 * 1000;

const record = (proposalId: string, state: AiActivityState, updatedAt = Date.now(), patch = {}): AiActivity => ({
  id: proposalId,
  proposalId,
  chainId: 'onyx-1',
  owner: 'g1owner',
  state,
  items: [{ kind: 'send', to: 'g1to', amount: '1ugnot' }],
  expiresAt: 0,
  createdAt: updatedAt,
  updatedAt,
  threadId: 't1',
  ...patch,
});

/** A deletion note, one for each try. */
const noteOf = (threadId: string): string =>
  expect.stringMatching(new RegExp(`^ADENA_AI_DELETING:k:${threadId}:[^:]+$`));

describe('results kept on threads', () => {
  let areas: ReturnType<typeof installFakeChrome>;
  let kept: TransactionOutcome[];
  let marked: boolean;
  const get = vi.fn(async () => (marked ? { result: { state: 'viewed' }, outcomes: [...kept] } : {}));
  // The service keeps a key for each outcome and state, so another is never replaced.
  const addOutcome = vi.fn(async (_: WalletIdentity, __: string, added: TransactionOutcome) => {
    kept = [
      ...kept.filter(({ state, proposalId }) => state !== added.state || proposalId !== added.proposalId),
      added,
    ];
  });
  const setActed = vi.fn(async () => undefined);
  const ai = { threads: { get, addOutcome, setActed } } as unknown as AdenaAi;

  const run = (): Promise<boolean> => syncThreadResults({ ai, identity, key: 'k' }, new AbortController().signal);
  const sync = (...records: AiActivity[]): Promise<boolean> => {
    areas.local.set('ADENA_AI_ACTIVITY', records);
    return run();
  };
  const stored = (): string[] => [...areas.local.keys()].filter(name => name.startsWith('ADENA_AI_') && name.includes(':'));
  const states = (): string[] => kept.map(({ state, proposalId }) => `${state} ${proposalId}`);

  beforeEach(() => {
    areas = installFakeChrome();
    kept = [];
    marked = true;
    get.mockClear();
    addOutcome.mockClear();
    setActed.mockClear();
  });

  afterEach(removeFakeChrome);

  it('follows a transaction from being sent to its result, reading the thread once a state', async () => {
    const at = Date.now();
    await sync(record('p1', 'reviewing', at));
    expect(get).not.toHaveBeenCalled();
    await sync(record('p1', 'submitted', at));
    await sync(record('p1', 'confirmed', at + 1));
    await sync(record('p1', 'confirmed', at + 2, { reported: 'confirmed' }));
    expect(kept).toEqual([
      { state: 'submitted', at, proposalId: 'p1' },
      { state: 'confirmed', at: at + 1, proposalId: 'p1', action: 'send' },
    ]);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('writes nothing on a thread without the marker, and nothing for a proposal only declined', async () => {
    marked = false;
    await sync(record('p1', 'confirmed'));
    marked = true;
    await sync(record('p1', 'rejected'));
    expect(addOutcome).not.toHaveBeenCalled();
  });

  it('takes back what was told as sent when it was not, and tells a second send', async () => {
    const at = Date.now();
    await sync(record('p1', 'submitted', at));
    await sync(record('p1', 'rejected', at + 1));
    await sync(record('p1', 'rejected', at + 1));
    expect(states()).toEqual(['submitted p1', 'unsent p1']);
    await sync(record('p1', 'submitted', at + 2));
    expect(kept[kept.length - 1]).toEqual({ state: 'submitted', at: at + 2, proposalId: 'p1' });
  });

  it('adds every recent record of a chat, also one that settled before a later one', async () => {
    const at = Date.now();
    await sync(record('p1', 'confirmed', at), record('p2', 'submitted', at + 1));
    expect(states().sort()).toEqual(['confirmed p1', 'submitted p2']);
  });

  it('only adds to what another device wrote between the read and the write', async () => {
    const at = Date.now();
    await sync(record('p1', 'submitted', at));
    const elsewhere: TransactionOutcome = { state: 'confirmed', at: at + 5, proposalId: 'p1', action: 'send' };
    get.mockImplementationOnce(async () => {
      const read = { result: { state: 'viewed' }, outcomes: [...kept] };
      kept.push(elsewhere);
      return read;
    });
    await sync(record('p1', 'rejected', at + 1));
    expect(kept).toContain(elsewhere);
    expect(states()).toEqual(['submitted p1', 'confirmed p1', 'unsent p1']);
  });

  it('writes a result however long ago it was found, and reads a thread once across openings', async () => {
    await sync(record('p1', 'confirmed', Date.now() - 80 * 24 * HOUR));
    await run();
    expect(states()).toEqual(['confirmed p1']);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('does not ask again for a chat that is gone, and drops what was kept of it', async () => {
    get.mockRejectedValueOnce(new AiServiceError('not_found', 'gone'));
    await markThreadActed('k', 't1');
    await sync(record('p1', 'confirmed'));
    await run();
    expect(get).toHaveBeenCalledTimes(1);
    expect(stored()).toEqual(['ADENA_AI_SYNCED:k:t1']);
    await aiLastChatStore.forget('k', 't1');
    expect(stored()).toEqual([]);
  });

  it('has a chat that is gone unlinked until the background did it', async () => {
    const sendMessage = vi.spyOn(chrome.runtime, 'sendMessage').mockImplementation(async () => ({ unlinked: false }));
    await threadSyncStore.markGone('k', 't9');
    expect(await run()).toBe(false);
    expect(stored()).toEqual(['ADENA_AI_GONE:k:t9']);

    sendMessage.mockImplementation(async () => ({ unlinked: true }));
    expect(await run()).toBe(true);
    expect(sendMessage).toHaveBeenLastCalledWith(
      { type: 'ADENA_AI_ACTIVITY_UNLINK', chainId: 'onyx-1', owner: 'g1owner', threadId: 't9' },
    );
    expect(stored()).toEqual([]);
  });

  describe('a deletion the page did not see the end of', () => {
    const unlink = { type: 'ADENA_AI_ACTIVITY_UNLINK', chainId: 'onyx-1', owner: 'g1owner', threadId: 't9' };
    const started = async (ago = 0): Promise<void> => {
      vi.useFakeTimers({ now: Date.now() - ago, toFake: ['Date'] });
      await threadSyncStore.markDeleting('k', 't9');
      vi.useRealTimers();
    };
    const unlinked = () => vi.spyOn(chrome.runtime, 'sendMessage').mockImplementation(async () => ({ unlinked: true }));

    it('unlinks the chat the service no longer has, also one already in step', async () => {
      const sendMessage = unlinked();
      await started();
      get.mockRejectedValueOnce(new AiServiceError('not_found', 'gone'));
      expect(await run()).toBe(true);
      expect(sendMessage.mock.calls).toEqual([[unlink]]);
      expect(stored()).toEqual([]);
    });

    it.each<[string, number, boolean, string[]]>([
      ['for now, as the deletion may still be on its way', 0, false, [noteOf('t9')]],
      ['no longer once it did not happen', HOUR, true, []],
    ])('keeps the link of a chat the service still has, and looks again %s', async (_name, ago, complete, left) => {
      const sendMessage = unlinked();
      await started(ago);
      expect(await run()).toBe(complete);
      expect(sendMessage).not.toHaveBeenCalled();
      expect(stored()).toEqual(left);
    });

    it('keeps the link while the service cannot tell', async () => {
      const sendMessage = unlinked();
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      await started(HOUR);
      get.mockRejectedValueOnce(new AiServiceError('network', 'offline'));
      expect(await run()).toBe(false);
      expect(sendMessage).not.toHaveBeenCalled();
      expect(stored()).toEqual([noteOf('t9')]);
      vi.restoreAllMocks();
    });
  });

  describe('deleting a chat', () => {
    const marker = noteOf('t9');
    const refusal = (status: number): AiServiceError =>
      new AiServiceError(status === 404 ? 'not_found' : status >= 500 ? 'unavailable' : 'forbidden', 'no', { status });
    const lost: [string, Error][] = [
      ['the connection dropped', new AiServiceError('network', 'offline')],
      ['the service failed', refusal(502)],
      ['its answer cannot be read', new AiServiceError('invalid_response', 'bad')],
    ];
    const remove = vi.fn(async () => undefined);
    const ask = (): Promise<void> => deleteThread(
      { ai: { threads: { delete: remove } } as unknown as AdenaAi, identity, key: 'k' },
      't9',
    );
    /** As the sync would see it once a request can no longer be on its way. */
    const later = async (): Promise<void> => {
      vi.useFakeTimers({ now: Date.now() + HOUR, toFake: ['Date'] });
      await run();
      vi.useRealTimers();
    };
    let sendMessage: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      remove.mockReset().mockResolvedValue(undefined);
      sendMessage = vi.spyOn(chrome.runtime, 'sendMessage').mockImplementation(async () => ({ unlinked: true }));
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it('does not ask the service when it cannot note it first', async () => {
      vi.spyOn(chrome.storage.local, 'set').mockRejectedValueOnce(new Error('quota'));
      await expect(ask()).rejects.toThrow('quota');
      expect(remove).not.toHaveBeenCalled();
    });

    it.each(lost)('keeps the note when %s, and unlinks once the chat is gone', async (_name, error) => {
      remove.mockRejectedValueOnce(error);
      await expect(ask()).rejects.toBe(error);
      expect(stored()).toEqual([marker]);
      expect(sendMessage).not.toHaveBeenCalled();

      get.mockRejectedValueOnce(refusal(404));
      await later();
      expect(sendMessage).toHaveBeenCalledTimes(1);
      expect(stored()).toEqual([]);
    });

    it('drops the note without unlinking when the chat turns out to be there', async () => {
      remove.mockRejectedValueOnce(new AiServiceError('network', 'offline'));
      await expect(ask()).rejects.toThrow('offline');
      await later();
      expect(sendMessage).not.toHaveBeenCalled();
      expect(stored()).toEqual([]);
    });

    it.each([403, 404, 429])('drops the note at once when the service refuses with %i', async (status) => {
      remove.mockRejectedValueOnce(refusal(status));
      await expect(ask()).rejects.toThrow('no');
      expect(stored()).toEqual([]);
    });

    it('keeps the note of an unanswered try when the next one finds no chat', async () => {
      remove.mockRejectedValueOnce(new AiServiceError('network', 'offline')).mockRejectedValueOnce(refusal(404));
      await expect(ask()).rejects.toThrow('offline');
      await expect(ask()).rejects.toThrow('no');
      expect(stored()).toEqual([marker]);

      get.mockRejectedValueOnce(refusal(404));
      await later();
      expect(sendMessage).toHaveBeenCalledTimes(1);
    });

    it('keeps the note of one try when another made beside it is refused', async () => {
      remove.mockRejectedValueOnce(new AiServiceError('network', 'offline')).mockRejectedValueOnce(refusal(403));
      await Promise.allSettled([ask(), ask()]);
      expect(stored()).toEqual([marker]);
    });

    it('keeps the note of a try made while the sync was looking at an older one', async () => {
      vi.useFakeTimers({ now: Date.now() - HOUR, toFake: ['Date'] });
      await threadSyncStore.markDeleting('k', 't9');
      vi.useRealTimers();
      get.mockImplementationOnce(async () => {
        await threadSyncStore.markDeleting('k', 't9');
        return {};
      });
      await run();
      expect(stored()).toEqual([marker]);
    });
  });

  it('keeps the note of a try made as the sync drops an older one', async () => {
    vi.useFakeTimers({ now: Date.now() - HOUR, toFake: ['Date'] });
    await threadSyncStore.markDeleting('k', 't9');
    vi.useRealTimers();
    const [older] = stored();
    const remove = chrome.storage.local.remove.bind(chrome.storage.local);
    vi.spyOn(chrome.storage.local, 'remove').mockImplementationOnce(async (names) => {
      await threadSyncStore.markDeleting('k', 't9');
      await remove(names);
    });

    await run();

    expect(stored()).toEqual([noteOf('t9')]);
    expect(stored()).not.toContain(older);
    vi.restoreAllMocks();
  });

  it('keeps nothing of them after a wallet reset', async () => {
    await sync(record('p1', 'confirmed'));
    await markThreadActed('k', 't2');
    await threadSyncStore.markGone('k', 't3');
    await threadSyncStore.markDeleting('k', 't4');
    await clearAiStorage();
    expect(stored()).toEqual([]);
  });

  it('tries again after a failure', async () => {
    vi.spyOn(console, 'warn').mockImplementationOnce(() => undefined);
    addOutcome.mockRejectedValueOnce(new Error('offline'));
    await sync(record('p1', 'confirmed'));
    await sync(record('p1', 'confirmed'));
    expect(states()).toEqual(['confirmed p1']);
  });

  it.each([
    ['a chat of this wallet', true, 1],
    ['an older chat', false, 0],
  ])('marks an approval without a record on %s, adding only that, once', async (_, isMarked, marks) => {
    marked = isMarked;
    await markThreadActed('k', 't1');
    await run();
    await run();
    expect(get).toHaveBeenCalledTimes(1);
    expect(setActed).toHaveBeenCalledTimes(marks);
    expect(addOutcome).not.toHaveBeenCalled();
    expect(stored()).toEqual([]);
  });

  it.each([
    ['read', get],
    ['write', setActed],
  ])('marks an approval at the next call after a failed %s', async (_, failing) => {
    vi.spyOn(console, 'warn').mockImplementationOnce(() => undefined);
    failing.mockRejectedValueOnce(new Error('offline'));
    await markThreadActed('k', 't1');
    await run();
    expect(stored()).toEqual(['ADENA_AI_ACTED:k:t1']);
    await run();
    expect(setActed).toHaveBeenLastCalledWith(identity, 't1', expect.anything());
    expect(stored()).toEqual([]);
  });
});
