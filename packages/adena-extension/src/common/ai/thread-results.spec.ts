import type { AdenaAi, TransactionOutcome, WalletIdentity } from '@adena-wallet/ai-sdk';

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
  let kept: TransactionOutcome[];
  let marked: boolean;
  let written: Map<string, string>;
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

  const sync = (...records: AiActivity[]): Promise<void> => {
    areas.local.set('ADENA_AI_ACTIVITY', records);
    return syncThreadResults({ ai, identity }, written, new AbortController().signal);
  };
  const states = (): string[] => kept.map(({ state, proposalId }) => `${state} ${proposalId}`);

  beforeEach(() => {
    areas = installFakeChrome();
    kept = [];
    marked = true;
    written = new Map();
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
    written.clear();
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

  it('writes a result found within a week, and does not touch chats whose records are older', async () => {
    await sync(record('p1', 'confirmed', Date.now() - 8 * 24 * HOUR));
    expect(get).not.toHaveBeenCalled();
    await sync(record('p1', 'confirmed', Date.now() - 6 * 24 * HOUR));
    expect(states()).toEqual(['confirmed p1']);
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
  ])('marks an approval without a record on %s, adding only that', async (_, isMarked, marks) => {
    marked = isMarked;
    await markThreadActed({ ai, identity }, 't1');
    expect(get).toHaveBeenCalledWith(identity, 't1');
    expect(setActed).toHaveBeenCalledTimes(marks);
    expect(addOutcome).not.toHaveBeenCalled();
  });
});
