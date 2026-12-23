import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import { aiActivityId, deviceActivitySource } from '@common/ai/ai-activity';
import { clearAiStorage } from '@common/ai/clear-ai-storage';
import { installFakeChrome, removeFakeChrome } from '@common/ai/testing/fake-chrome';

import {
  AiTransactions,
  AiTransactionsOptions,
  AiWalletContext,
  TransactionAnswer,
  TransactionExecution,
  TransactionExecutor,
} from './ai-transactions';

const OWNER = `g1${'q'.repeat(38)}`;
const OTHER = `g1${'p'.repeat(38)}`;
const HASH = 'ab'.repeat(32);
const NOW = 1_000_000;

const requestOf = (patch: Partial<TransactionRequest> = {}): TransactionRequest => ({
  proposalId: 'p1',
  chainId: 'onyx-1',
  owner: OWNER,
  expiresAt: NOW + 60_000,
  messages: [{ type: '/bank.MsgSend', value: { from_address: OWNER, to_address: OTHER, amount: '5ugnot' } }],
  ...patch,
});

const wallet: AiWalletContext = {
  accountId: 'a1', chainId: 'onyx-1', rpcUrl: 'https://rpc', fallbackRpcUrl: 'https://fallback', owner: OWNER, signer: OWNER,
};

/** Stands in for the approval screen, or later for a session key. */
class TestExecutor implements TransactionExecutor {
  public readonly started: TransactionExecution[] = [];
  public readonly answers: ((answer: TransactionAnswer) => void)[] = [];
  public readonly openWindows = new Set<number>();
  public windowId: number | undefined;
  public refuse: Error | null = null;

  public start: TransactionExecutor['start'] = async (execution, { onAnswer, onWindow }) => {
    if (this.refuse) throw this.refuse;
    this.started.push(execution);
    this.answers.push(onAnswer);
    if (this.windowId !== undefined) onWindow(this.windowId);
  };

  public isStillOpen = async (windowId: number): Promise<boolean> => this.openWindows.has(windowId);

  public key = (index = this.started.length - 1): string => this.started[index].requestKey;
}

describe('AiTransactions', () => {
  let now: number;
  let context: AiWalletContext | null;
  let locked: boolean;
  let keys: number;
  const lookup = vi.fn<AiTransactionsOptions['lookup']>();

  // Each call is a background worker of its own on the same storage.
  const startWorker = (): { transactions: AiTransactions; executor: TestExecutor } => {
    const executor = new TestExecutor();
    const transactions = new AiTransactions({
      executor,
      getContext: async () => context,
      getSelection: async () => ({ ...(context ?? wallet), locked }),
      lookup,
      createKey: () => `key-${++keys}`,
      now: () => now,
      lookupIntervalMs: 0,
    });
    return { transactions, executor };
  };
  const record = async (proposalId = 'p1') =>
    (await deviceActivitySource.list(wallet)).find(({ id }) => id === aiActivityId(wallet, proposalId));
  const stateBecomes = (state: string | undefined): Promise<void> =>
    vi.waitFor(async () => expect((await record())?.state).toBe(state));

  beforeEach(() => {
    installFakeChrome();
    now = NOW;
    context = wallet;
    locked = false;
    keys = 0;
    lookup.mockReset().mockResolvedValue('not_found');
  });

  afterEach(removeFakeChrome);

  it('records the approval, the hash before the broadcast and the result', async () => {
    const { transactions, executor } = startWorker();
    expect(await transactions.request(requestOf(), OWNER)).toEqual({ ok: true, status: 'started' });
    expect(await record()).toMatchObject({ state: 'reviewing', items: [{ kind: 'send', to: OTHER, amount: '5ugnot' }] });

    expect(await transactions.markSubmitted(executor.key(), HASH)).toBe(true);
    expect(await record()).toMatchObject({ state: 'submitted', hash: HASH });

    executor.answers[0]({ outcome: 'success' });
    await stateBecomes('confirmed');
    expect(lookup).not.toHaveBeenCalled();
  });

  it('opens one approval for a double click or two windows', async () => {
    const { transactions, executor } = startWorker();
    const replies = await Promise.all([1, 2, 3].map(() => transactions.request(requestOf(), OWNER)));
    expect(replies.map(reply => reply.ok && reply.status).sort()).toEqual(['already_started', 'already_started', 'started']);
    expect(executor.started).toHaveLength(1);
  });

  it.each([
    ['a locked wallet', () => (context = null), requestOf(), OWNER, 'wallet_locked'],
    ['another network', () => (context = { ...wallet, chainId: 'gnoland-1' }), requestOf(), OWNER, 'chain_mismatch'],
    ['another account', () => (context = { ...wallet, owner: OTHER, signer: OTHER }), requestOf(), OTHER, 'account_mismatch'],
    ['another signer than the chat’s', () => (context = { ...wallet, signer: OTHER }), requestOf(), OWNER, 'account_mismatch'],
    ['an expired proposal', () => (now = NOW + 60_000), requestOf(), OWNER, 'expired'],
    ['an unknown field', () => undefined, { ...requestOf(), autoApprove: true }, OWNER, 'malformed'],
  ])('refuses %s without a trace', async (_name, arrange, request, signer, reason) => {
    arrange();
    const { transactions, executor } = startWorker();
    expect(await transactions.request(request, signer)).toEqual({ ok: false, reason });
    expect(executor.started).toHaveLength(0);
    expect(await record()).toBeUndefined();
  });

  it('forgets a proposal whose approval could not open, and can open it later', async () => {
    const { transactions, executor } = startWorker();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    executor.refuse = new Error('busy');
    expect(await transactions.request(requestOf(), OWNER)).toEqual({ ok: false, reason: 'failed' });
    expect(await record()).toBeUndefined();
    executor.refuse = null;
    expect(await transactions.request(requestOf(), OWNER)).toMatchObject({ ok: true });
  });

  describe('the gate before a broadcast', () => {
    it.each([
      ['the proposal expired', () => (now = NOW + 60_000)],
      ['the wallet was locked', () => (locked = true)],
      ['the account changed', () => (context = { ...wallet, accountId: 'a2' })],
      ['the network changed', () => (context = { ...wallet, chainId: 'gnoland-1' })],
      ['the node changed', () => (context = { ...wallet, rpcUrl: 'https://evil' })],
    ])('stays closed when %s meanwhile', async (_name, change) => {
      const { transactions, executor } = startWorker();
      await transactions.request(requestOf(), OWNER);
      change();
      expect(await transactions.markSubmitted(executor.key(), HASH)).toBe(false);
      expect((await record())?.state).toBe('reviewing');
    });

    it('opens once, and only for the latest approval of a proposal', async () => {
      const { transactions, executor } = startWorker();
      await transactions.request(requestOf(), OWNER);
      executor.answers[0]({ outcome: 'failure' });
      await stateBecomes('rejected');
      await transactions.request(requestOf(), OWNER);

      expect(await transactions.markSubmitted(executor.key(0), HASH)).toBe(false);
      const both = await Promise.all([1, 2].map(() => transactions.markSubmitted(executor.key(1), HASH)));
      expect(both).toEqual([true, false]);
    });

    it('stays closed for an unknown key, a bad hash and after a wallet reset', async () => {
      const { transactions, executor } = startWorker();
      await transactions.request(requestOf(), OWNER);
      expect(await transactions.markSubmitted('key-9', HASH)).toBe(false);
      expect(await transactions.markSubmitted(executor.key(), 'x')).toBe(false);
      await clearAiStorage();
      expect(await transactions.markSubmitted(executor.key(), HASH)).toBe(false);
    });
  });

  it('can be opened again after a refusal, but never after it was sent', async () => {
    const { transactions, executor } = startWorker();
    await transactions.request(requestOf(), OWNER);
    executor.answers[0]({ outcome: 'failure' });
    await stateBecomes('rejected');
    expect(await transactions.request(requestOf(), OWNER)).toMatchObject({ status: 'started' });
    await transactions.markSubmitted(executor.key(), HASH);
    executor.answers[1]({ outcome: 'failure' });
    await stateBecomes('unknown');
    expect(await transactions.request(requestOf(), OWNER)).toMatchObject({ status: 'already_started' });
  });

  it('can be opened again when the screen stopped before the broadcast', async () => {
    const { transactions, executor } = startWorker();
    await transactions.request(requestOf(), OWNER);
    await transactions.markSubmitted(executor.key(), HASH);
    executor.answers[0]({ outcome: 'failure', notSent: true });
    await stateBecomes('rejected');
    expect((await record())?.hash).toBeUndefined();
  });

  describe('a failure answer after the broadcast', () => {
    const send = async (answer: TransactionAnswer): Promise<void> => {
      const { transactions, executor } = startWorker();
      await transactions.request(requestOf(), OWNER);
      await transactions.markSubmitted(executor.key(), HASH);
      executor.answers[0](answer);
    };

    it('is confirmed when the chain has it, e.g. the window was closed too early', async () => {
      lookup.mockResolvedValueOnce('not_found').mockResolvedValue('confirmed');
      await send({ outcome: 'failure' });
      await stateBecomes('confirmed');
    });

    it('is confirmed when a second node refused what the first one had taken', async () => {
      lookup.mockImplementation(async url => (url === 'https://fallback' ? 'confirmed' : 'not_found'));
      await send({ outcome: 'failure' });
      await stateBecomes('confirmed');
    });

    it('failed when its block says so', async () => {
      lookup.mockResolvedValue('failed');
      await send({ outcome: 'failure' });
      await stateBecomes('failed');
    });

    it('stays open to a later result when no node has it yet, and cannot be sent again', async () => {
      const { transactions, executor } = startWorker();
      await transactions.request(requestOf(), OWNER);
      await transactions.markSubmitted(executor.key(), HASH);
      // Even an answer that calls it refused by the chain settles nothing.
      executor.answers[0]({ outcome: 'failure', rejectedByChain: true } as TransactionAnswer);
      await stateBecomes('unknown');
      expect(await transactions.request(requestOf(), OWNER)).toMatchObject({ status: 'already_started' });

      lookup.mockResolvedValue('confirmed');
      await transactions.reconcile(true);
      await stateBecomes('confirmed');
    });

    it('stays unknown while the nodes cannot be asked', async () => {
      lookup.mockRejectedValue(new Error('offline'));
      await send({ outcome: 'failure' });
      await stateBecomes('unknown');
    });
  });

  describe('after the background restarted', () => {
    it('keeps an approval that is still on screen, and accepts it', async () => {
      const first = startWorker();
      first.executor.windowId = 7;
      await first.transactions.request(requestOf(), OWNER);
      const second = startWorker();
      second.executor.openWindows.add(7);
      await vi.waitFor(async () => expect(await second.transactions.findWindow(first.executor.key())).toBe(7));

      await second.transactions.reconcile();
      expect((await record())?.state).toBe('reviewing');
      expect(await second.transactions.request(requestOf(), OWNER)).toMatchObject({ status: 'already_started' });
      expect(await second.transactions.markSubmitted(first.executor.key(), HASH)).toBe(true);
      await second.transactions.answer(first.executor.key(), { outcome: 'success' });
      expect((await record())?.state).toBe('confirmed');
    });

    it.each([['popup', 7], ['side panel', undefined]])('ends a %s approval that is gone, and it can no longer send', async (_name, windowId) => {
      const first = startWorker();
      first.executor.windowId = windowId;
      await first.transactions.request(requestOf(), OWNER);
      const second = startWorker();
      await second.transactions.reconcile();
      expect((await record())?.state).toBe('rejected');
      expect(await second.transactions.markSubmitted(first.executor.key(), HASH)).toBe(false);
    });

    it('finds the result of a sent transaction, also after it was unknown', async () => {
      const first = startWorker();
      await first.transactions.request(requestOf(), OWNER);
      await first.transactions.markSubmitted(first.executor.key(), HASH);
      const second = startWorker();
      await second.transactions.reconcile();
      await stateBecomes('unknown');

      lookup.mockResolvedValue('confirmed');
      await second.transactions.reconcile();
      expect((await record())?.state).toBe('unknown');
      await second.transactions.reconcile(true);
      await stateBecomes('confirmed');
    });
  });

  it('leaves nothing behind when a reset meets a write in progress', async () => {
    const { transactions, executor } = startWorker();
    await transactions.request(requestOf(), OWNER);
    executor.answers[0]({ outcome: 'failure' });
    await transactions.clear();
    expect(await record()).toBeUndefined();
  });

  it('keeps old records in check without forgetting one that could be sent again', async () => {
    const { transactions, executor } = startWorker();
    for (let index = 0; index < 101; index++) {
      await transactions.request(requestOf({ proposalId: `p${index}`, expiresAt: NOW + (index === 0 ? 90_000 : 10) }), OWNER);
      executor.answers[index]({ outcome: 'failure' });
    }
    now = NOW + 20;
    await transactions.request(requestOf({ proposalId: 'last' }), OWNER);
    const list = await deviceActivitySource.list(wallet);
    expect(list).toHaveLength(101);
    expect(list.some(({ proposalId }) => proposalId === 'p0')).toBe(true);
  });

  it('keeps the chat of a proposal and marks only the state that was reported', async () => {
    const { transactions, executor } = startWorker();
    const id = aiActivityId(wallet, 'p1');
    await transactions.request(requestOf(), OWNER, undefined, 't-1');
    expect(await record()).toMatchObject({ threadId: 't-1' });
    await transactions.answer(executor.key(), { outcome: 'failure' });

    await transactions.markReported(id, 'confirmed');
    expect((await record())?.reported).toBeUndefined();
    const { updatedAt } = await record() ?? {};
    now += 5;
    await transactions.markReported(id, 'rejected');
    expect(await record()).toMatchObject({ state: 'rejected', reported: 'rejected', updatedAt });

    // Opened again while `rejected` was on its way, then confirmed.
    await transactions.request(requestOf(), OWNER, undefined, 't-1');
    await transactions.markReported(id, 'rejected');
    expect(await transactions.markSubmitted(executor.key(), HASH)).toBe(true);
    await transactions.answer(executor.key(), { outcome: 'success' });
    await transactions.markReported(id, 'rejected');
    expect(await record()).toMatchObject({ state: 'confirmed', threadId: 't-1' });
    expect((await record())?.reported).toBeUndefined();
  });

  it.each([undefined, 1, '', '../me', 'x'.repeat(65)])('opens a proposal without the invalid chat %s', async (threadId) => {
    const { transactions } = startWorker();
    expect(await transactions.request(requestOf(), OWNER, undefined, threadId)).toMatchObject({ ok: true });
    expect(await record()).not.toHaveProperty('threadId');
  });
});
