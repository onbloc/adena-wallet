import type { AdenaAi, ThreadResult, WalletIdentity } from '@adena-wallet/ai-sdk';

import type { AiActivity, AiActivityState } from './ai-activity';
import { installFakeChrome, removeFakeChrome } from './testing/fake-chrome';
import { markThreadActed, syncThreadResults } from './thread-results';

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

describe('results kept on threads', () => {
  let areas: ReturnType<typeof installFakeChrome>;
  let kept: ThreadResult | undefined;
  let written: Map<string, string>;
  const get = vi.fn(async () => ({ result: kept }));
  const setResult = vi.fn(async (_: WalletIdentity, __: string, result: ThreadResult) => {
    kept = result;
  });
  const setActed = vi.fn(async () => undefined);
  const ai = { threads: { get, setResult, setActed } } as unknown as AdenaAi;

  const sync = (...records: AiActivity[]): Promise<void> => {
    areas.local.set('ADENA_AI_ACTIVITY', records);
    return syncThreadResults({ ai, identity }, written, new AbortController().signal);
  };

  beforeEach(() => {
    areas = installFakeChrome();
    kept = { state: 'viewed' };
    written = new Map();
    get.mockClear();
    setResult.mockClear();
    setActed.mockClear();
  });

  afterEach(removeFakeChrome);

  it('follows a transaction from being sent to its result, reading the thread once a state', async () => {
    const at = Date.now();
    await sync(record('p1', 'reviewing', at));
    expect(get).not.toHaveBeenCalled();
    await sync(record('p1', 'submitted', at));
    expect(kept).toEqual({ state: 'submitted', at, proposalId: 'p1' });
    await sync(record('p1', 'confirmed', at + 1));
    await sync(record('p1', 'confirmed', at + 2, { reported: 'confirmed' }));
    expect(kept).toEqual({ state: 'confirmed', at: at + 1, proposalId: 'p1', action: 'send' });
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('writes nothing on a thread without a result, and nothing for a declined proposal', async () => {
    kept = undefined;
    await sync(record('p1', 'confirmed'));
    kept = { state: 'viewed' };
    written.clear();
    await sync(record('p1', 'rejected'));
    expect(setResult).not.toHaveBeenCalled();
  });

  it('takes back what was told as sent when it was not', async () => {
    const at = Date.now();
    await sync(record('p1', 'submitted', at));
    await sync(record('p1', 'rejected', at + 1));
    expect(kept).toEqual({ state: 'viewed' });
  });

  it('goes back to the earlier transaction when a later one was not sent', async () => {
    const at = Date.now();
    const first = record('p1', 'confirmed', at);
    await sync(first, record('p2', 'submitted', at + 5));
    await sync(first, record('p2', 'rejected', at + 6));
    expect(kept).toEqual({ state: 'confirmed', at, proposalId: 'p1', action: 'send' });
  });

  it('keeps an earlier result when a later transaction was not sent', async () => {
    const earlier: ThreadResult = { state: 'confirmed', at: 1, proposalId: 'p0', action: 'send' };
    kept = earlier;
    const at = Date.now();
    await sync(record('p1', 'submitted', at));
    await sync(record('p1', 'rejected', at + 1));
    expect(kept).toBe(earlier);
    await sync(record('p2', 'confirmed', at + 2));
    expect(kept).toMatchObject({ state: 'confirmed', proposalId: 'p2' });
  });

  it('leaves what another device wrote later, also about a proposal declined here', async () => {
    const at = Date.now();
    const elsewhere: ThreadResult = { state: 'confirmed', at: at + 10, proposalId: 'p1', action: 'send' };
    kept = elsewhere;
    await sync(record('p1', 'rejected', at));
    await sync(record('p2', 'failed', at));
    expect(kept).toBe(elsewhere);
  });

  it('writes a result found within a week, and does not touch chats whose records are older', async () => {
    await sync(record('p1', 'confirmed', Date.now() - 8 * 24 * HOUR));
    expect(get).not.toHaveBeenCalled();
    await sync(record('p1', 'confirmed', Date.now() - 6 * 24 * HOUR));
    expect(kept).toMatchObject({ state: 'confirmed' });
  });

  it('tries again after a failure', async () => {
    vi.spyOn(console, 'warn').mockImplementationOnce(() => undefined);
    setResult.mockRejectedValueOnce(new Error('offline'));
    await sync(record('p1', 'confirmed'));
    await sync(record('p1', 'confirmed'));
    expect(kept).toMatchObject({ state: 'confirmed' });
  });

  it.each<[string, ThreadResult | undefined, number]>([
    ['a chat where nothing was done', { state: 'viewed' }, 1],
    ['a chat with a result', { state: 'confirmed', at: 1, proposalId: 'p1', action: 'send' }, 1],
    ['an older chat', undefined, 0],
  ])('marks an approval without a record on %s, never over its result', async (_, result, marks) => {
    kept = result;
    await markThreadActed({ ai, identity }, 't1');
    expect(get).toHaveBeenCalledWith(identity, 't1');
    expect(setActed).toHaveBeenCalledTimes(marks);
    expect(setResult).not.toHaveBeenCalled();
  });

  it('keeps a result written while an approval was being marked', async () => {
    let release: () => void = () => undefined;
    get.mockImplementationOnce(async () => {
      const read = { result: kept };
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return read;
    });
    const marking = markThreadActed({ ai, identity }, 't1');
    await sync(record('p1', 'confirmed'));
    release();
    await marking;
    expect(kept).toMatchObject({ state: 'confirmed' });
  });
});
