import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import { aiActivityId, deviceActivitySource } from '@common/ai/ai-activity';
import { isAiAllowed, setAiLabsEnabled } from '@common/ai/ai-settings';
import type { TransactionAnswer } from '@common/ai/ai-transaction-messages';
import { clearAiStorage } from '@common/ai/clear-ai-storage';
import { installFakeChrome, removeFakeChrome } from '@common/ai/testing/fake-chrome';

import { AiTransactions, AiTransactionsOptions, AiWalletContext } from './ai-transactions';

const OWNER = `g1${'q'.repeat(38)}`;
const OTHER = `g1${'p'.repeat(38)}`;
const HASH = 'ab'.repeat(32);
const NOW = 1_000_000;
const RPC = 'https://rpc';

const requestOf = (patch: Partial<TransactionRequest> = {}): TransactionRequest => ({
  proposalId: 'p1',
  chainId: 'onyx-1',
  owner: OWNER,
  expiresAt: NOW + 60_000,
  messages: [{ type: '/bank.MsgSend', value: { from_address: OWNER, to_address: OTHER, amount: '5ugnot' } }],
  ...patch,
});

const wallet: AiWalletContext = {
  accountId: 'a1', chainId: 'onyx-1', rpcUrl: RPC, fallbackRpcUrl: 'https://fallback', owner: OWNER, signer: OWNER,
};

describe('AiTransactions', () => {
  let now: number;
  let context: AiWalletContext | null;
  let locked: boolean;
  let keys: number;
  const lookup = vi.fn<AiTransactionsOptions['lookup']>();
  const isAllowed = vi.fn(isAiAllowed);
  const consent = (...addresses: string[]): Promise<void> =>
    chrome.storage.local.set({ ADENA_AI_CONSENTS: addresses });

  // Each call is a background worker of its own on the same storage.
  const startWorker = (): { transactions: AiTransactions } => {
    const transactions = new AiTransactions({
      getContext: async () => context,
      getSelection: async () => ({ ...(context ?? wallet), locked }),
      lookup,
      isAllowed,
      createKey: () => `key-${++keys}`,
      now: () => now,
      lookupIntervalMs: 0,
    });
    return { transactions };
  };
  const record = async (proposalId = 'p1') =>
    (await deviceActivitySource.list(wallet)).find(({ id }) => id === aiActivityId(wallet, proposalId));
  const stateBecomes = (state: string | undefined): Promise<void> =>
    vi.waitFor(async () => expect((await record())?.state).toBe(state));

  beforeEach(async () => {
    installFakeChrome();
    await consent(OWNER, OTHER);
    isAllowed.mockReset().mockImplementation(isAiAllowed);
    now = NOW;
    context = wallet;
    locked = false;
    keys = 0;
    lookup.mockReset().mockResolvedValue('not_found');
  });

  afterEach(removeFakeChrome);

  it('records the approval, the hash before the broadcast and the result', async () => {
    const { transactions } = startWorker();
    expect(await transactions.request(requestOf(), OWNER, RPC)).toEqual({ ok: true, status: 'started', requestKey: 'key-1' });
    expect(await record()).toMatchObject({ state: 'reviewing', items: [{ kind: 'send', to: OTHER, amount: '5ugnot' }] });

    expect(await transactions.markSubmitted(`key-${keys}`, HASH)).toBe(true);
    expect(await record()).toMatchObject({ state: 'submitted', hash: HASH });

    void transactions.answer('key-1', { outcome: 'success' });
    await stateBecomes('confirmed');
    expect(lookup).not.toHaveBeenCalled();
  });

  it('opens one approval for a double click or two windows', async () => {
    const { transactions } = startWorker();
    const replies = await Promise.all([1, 2, 3].map(() => transactions.request(requestOf(), OWNER, RPC)));
    expect(replies.map(reply => reply.ok && reply.status).sort()).toEqual(['already_started', 'already_started', 'started']);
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
    const { transactions } = startWorker();
    expect(await transactions.request(request, signer, RPC)).toEqual({ ok: false, reason });
    expect(await record()).toBeUndefined();
  });

  it.each([['another node', 'https://other'], ['no node', undefined]])(
    'refuses a fee approved for %s without a trace', async (_name, rpcUrl) => {
      const { transactions } = startWorker();
      expect(await transactions.request(requestOf(), OWNER, rpcUrl as string)).toEqual({ ok: false, reason: 'refused' });
      expect(await record()).toBeUndefined();
    });

  describe('the gate before a broadcast', () => {
    it.each([
      ['the proposal expired', () => (now = NOW + 60_000)],
      ['the wallet was locked', () => (locked = true)],
      ['the account changed', () => (context = { ...wallet, accountId: 'a2' })],
      ['the network changed', () => (context = { ...wallet, chainId: 'gnoland-1' })],
      ['the node changed', () => (context = { ...wallet, rpcUrl: 'https://evil' })],
      ['the AI was turned off', () => setAiLabsEnabled(false)],
      ['the consent of the owner was removed', () => consent(OTHER)],
      ['the AI settings cannot be read', () => isAllowed.mockRejectedValue(new Error('no'))],
    ])('stays closed when %s meanwhile', async (_name, change) => {
      const { transactions } = startWorker();
      await transactions.request(requestOf(), OWNER, RPC);
      await change();
      expect(await transactions.markSubmitted(`key-${keys}`, HASH)).toBe(false);
      expect((await record())?.state).toBe('reviewing');
    });

    it.each([
      ['the wallet is locked', () => (locked = true)],
      ['the account changes', () => (context = { ...wallet, accountId: 'a2' })],
      ['the node changes', () => (context = { ...wallet, rpcUrl: 'https://other' })],
      ['the AI is turned off', () => setAiLabsEnabled(false)],
      ['the consent of the owner is removed', () => consent(OTHER)],
      ['the AI settings cannot be read', () => isAllowed.mockRejectedValue(new Error('no'))],
    ])('closes again when %s while the hash is written', async (_name, change) => {
      const { transactions } = startWorker();
      await transactions.request(requestOf(), OWNER, RPC);
      const set = chrome.storage.local.set.bind(chrome.storage.local);
      vi.spyOn(chrome.storage.local, 'set').mockImplementationOnce(async (items: object) => {
        await set(items);
        await change();
      });
      expect(await transactions.markSubmitted('key-1', HASH)).toBe(false);
      expect(await record()).toMatchObject({ state: 'reviewing' });
      expect(await record()).not.toHaveProperty('hash');
      await transactions.answer('key-1', { outcome: 'failure', notSent: true });
      expect((await record())?.state).toBe('rejected');
    });

    it('can be opened again once the AI is allowed again', async () => {
      const { transactions } = startWorker();
      await transactions.request(requestOf(), OWNER, RPC);
      await consent();
      expect(await transactions.markSubmitted('key-1', HASH)).toBe(false);
      await transactions.answer('key-1', { outcome: 'failure', notSent: true });
      expect(await record()).toMatchObject({ state: 'rejected' });
      expect((await record())?.hash).toBeUndefined();

      await consent(OWNER);
      expect(await transactions.request(requestOf(), OWNER, RPC)).toMatchObject({ status: 'started' });
      expect(await transactions.markSubmitted('key-2', HASH)).toBe(true);
    });

    it('does not mind a consent removed for another address', async () => {
      const { transactions } = startWorker();
      await transactions.request(requestOf(), OWNER, RPC);
      await consent(OWNER);
      expect(await transactions.markSubmitted('key-1', HASH)).toBe(true);
    });

    it('does not bring back records that were removed while the hash was written', async () => {
      const { transactions } = startWorker();
      await transactions.request(requestOf(), OWNER, RPC);
      const set = chrome.storage.local.set.bind(chrome.storage.local);
      vi.spyOn(chrome.storage.local, 'set').mockImplementationOnce(async (items: object) => {
        await set(items);
        await clearAiStorage();
        locked = true;
      });
      expect(await transactions.markSubmitted('key-1', HASH)).toBe(false);
      expect(await record()).toBeUndefined();
    });

    it('opens once, and only for the latest approval of a proposal', async () => {
      const { transactions } = startWorker();
      await transactions.request(requestOf(), OWNER, RPC);
      void transactions.answer('key-1', { outcome: 'failure' });
      await stateBecomes('rejected');
      await transactions.request(requestOf(), OWNER, RPC);

      expect(await transactions.markSubmitted('key-1', HASH)).toBe(false);
      const both = await Promise.all([1, 2].map(() => transactions.markSubmitted('key-2', HASH)));
      expect(both).toEqual([true, false]);
    });

    it('stays closed for an unknown key, a bad hash and after a wallet reset', async () => {
      const { transactions } = startWorker();
      await transactions.request(requestOf(), OWNER, RPC);
      expect(await transactions.markSubmitted('key-9', HASH)).toBe(false);
      expect(await transactions.markSubmitted(`key-${keys}`, 'x')).toBe(false);
      await clearAiStorage();
      expect(await transactions.markSubmitted(`key-${keys}`, HASH)).toBe(false);
    });
  });

  it('can be opened again after a refusal, but never after it was sent', async () => {
    const { transactions } = startWorker();
    await transactions.request(requestOf(), OWNER, RPC);
    void transactions.answer('key-1', { outcome: 'failure' });
    await stateBecomes('rejected');
    expect(await transactions.request(requestOf(), OWNER, RPC)).toMatchObject({ status: 'started' });
    await transactions.markSubmitted(`key-${keys}`, HASH);
    void transactions.answer('key-2', { outcome: 'failure' });
    await stateBecomes('unknown');
    expect(await transactions.request(requestOf(), OWNER, RPC)).toMatchObject({ status: 'already_started' });
  });

  it('can be opened again when the screen stopped before the broadcast', async () => {
    const { transactions } = startWorker();
    await transactions.request(requestOf(), OWNER, RPC);
    await transactions.markSubmitted(`key-${keys}`, HASH);
    void transactions.answer('key-1', { outcome: 'failure', notSent: true });
    await stateBecomes('rejected');
    expect((await record())?.hash).toBeUndefined();
  });

  describe('a failure answer after the broadcast', () => {
    const send = async (answer: TransactionAnswer): Promise<void> => {
      const { transactions } = startWorker();
      await transactions.request(requestOf(), OWNER, RPC);
      await transactions.markSubmitted(`key-${keys}`, HASH);
      void transactions.answer('key-1', answer);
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
      const { transactions } = startWorker();
      await transactions.request(requestOf(), OWNER, RPC);
      await transactions.markSubmitted(`key-${keys}`, HASH);
      // Even an answer that calls it refused by the chain settles nothing.
      void transactions.answer('key-1', { outcome: 'failure', rejectedByChain: true } as TransactionAnswer);
      await stateBecomes('unknown');
      expect(await transactions.request(requestOf(), OWNER, RPC)).toMatchObject({ status: 'already_started' });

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

  describe('after the AI was turned off', () => {
    const submit = async (): Promise<AiTransactions> => {
      const { transactions } = startWorker();
      await transactions.request(requestOf(), OWNER, RPC);
      await transactions.markSubmitted('key-1', HASH);
      await setAiLabsEnabled(false);
      return transactions;
    };

    it('still settles a sent transaction from its page', async () => {
      lookup.mockResolvedValue('confirmed');
      const transactions = await submit();
      await transactions.answer('key-1', { outcome: 'failure' });
      expect((await record())?.state).toBe('confirmed');
    });

    it('still settles and reports one that a stopped worker left behind', async () => {
      lookup.mockResolvedValue('failed');
      await submit();
      const { transactions } = startWorker();
      await transactions.reconcile();
      await stateBecomes('failed');
      await transactions.markReported(aiActivityId(wallet, 'p1'), 'failed');
      expect(await record()).toMatchObject({ reported: 'failed' });
    });
  });

  describe('after the background restarted', () => {
    it('ends a send whose page is gone, and it can no longer send', async () => {
      const first = startWorker();
      await first.transactions.request(requestOf(), OWNER, RPC);
      const second = startWorker();
      await second.transactions.reconcile();
      expect((await record())?.state).toBe('rejected');
      expect(await second.transactions.markSubmitted('key-1', HASH)).toBe(false);
    });

    it('finds the result of a sent transaction, also after it was unknown', async () => {
      const first = startWorker();
      await first.transactions.request(requestOf(), OWNER, RPC);
      await first.transactions.markSubmitted(`key-${keys}`, HASH);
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
    const { transactions } = startWorker();
    await transactions.request(requestOf(), OWNER, RPC);
    void transactions.answer('key-1', { outcome: 'failure' });
    await transactions.clear();
    expect(await record()).toBeUndefined();
  });

  it('keeps old records in check without forgetting one that could be sent again', async () => {
    const { transactions } = startWorker();
    for (let index = 0; index < 101; index++) {
      await transactions.request(requestOf({ proposalId: `p${index}`, expiresAt: NOW + (index === 0 ? 90_000 : 10) }), OWNER, RPC);
      await transactions.answer(`key-${index + 1}`, { outcome: 'failure' });
    }
    now = NOW + 20;
    await transactions.request(requestOf({ proposalId: 'last' }), OWNER, RPC);
    const list = await deviceActivitySource.list(wallet);
    expect(list).toHaveLength(101);
    expect(list.some(({ proposalId }) => proposalId === 'p0')).toBe(true);
  });

  it('keeps a sent record until the service knows of it, so a renewed proposal is not sent twice', async () => {
    const { transactions } = startWorker();
    for (const proposalId of ['sent', 'told']) {
      await transactions.request(requestOf({ proposalId }), OWNER, RPC);
      await transactions.markSubmitted(`key-${keys}`, HASH);
      await transactions.answer(`key-${keys}`, { outcome: 'success' });
    }
    await transactions.markReported(aiActivityId(wallet, 'told'), 'confirmed');
    for (let index = 0; index < 100; index++) {
      await transactions.request(requestOf({ proposalId: `p${index}` }), OWNER, RPC);
      await transactions.answer(`key-${keys}`, { outcome: 'failure' });
    }
    now = NOW + 90_000;
    await transactions.request(requestOf({ proposalId: 'last', expiresAt: now + 60_000 }), OWNER, RPC);
    const ids = (await deviceActivitySource.list(wallet)).map(({ proposalId }) => proposalId);
    expect(ids).toContain('sent');
    expect(ids).not.toContain('told');
    expect(await transactions.request(requestOf({ proposalId: 'sent', expiresAt: now + 60_000 }), OWNER, RPC))
      .toMatchObject({ status: 'already_started' });
  });

  it('opens an expired proposal again once it was renewed', async () => {
    const { transactions } = startWorker();
    await transactions.request(requestOf(), OWNER, RPC);
    now = NOW + 90_000;
    expect(await transactions.markSubmitted(`key-${keys}`, HASH)).toBe(false);
    await transactions.answer(`key-${keys}`, { outcome: 'failure' });
    expect(await transactions.request(requestOf({ expiresAt: now + 60_000 }), OWNER, RPC)).toMatchObject({ status: 'started' });
    expect(await transactions.markSubmitted(`key-${keys}`, HASH)).toBe(true);
  });

  it('keeps the chat of a proposal and marks only the state that was reported', async () => {
    const { transactions } = startWorker();
    const id = aiActivityId(wallet, 'p1');
    await transactions.request(requestOf(), OWNER, RPC, 't-1');
    expect(await record()).toMatchObject({ threadId: 't-1' });
    await transactions.answer(`key-${keys}`, { outcome: 'failure' });

    await transactions.markReported(id, 'confirmed');
    expect((await record())?.reported).toBeUndefined();
    const { updatedAt } = await record() ?? {};
    now += 5;
    await transactions.markReported(id, 'rejected');
    expect(await record()).toMatchObject({ state: 'rejected', reported: 'rejected', updatedAt });

    // Opened again while `rejected` was on its way, then confirmed.
    await transactions.request(requestOf(), OWNER, RPC, 't-1');
    await transactions.markReported(id, 'rejected');
    expect(await transactions.markSubmitted(`key-${keys}`, HASH)).toBe(true);
    await transactions.answer(`key-${keys}`, { outcome: 'success' });
    await transactions.markReported(id, 'rejected');
    expect(await record()).toMatchObject({ state: 'confirmed', threadId: 't-1' });
    expect((await record())?.reported).toBeUndefined();
  });

  it.each([undefined, 1, '', '../me', 'x'.repeat(65)])('opens a proposal without the invalid chat %s', async (threadId) => {
    const { transactions } = startWorker();
    expect(await transactions.request(requestOf(), OWNER, RPC, threadId)).toMatchObject({ ok: true });
    expect(await record()).not.toHaveProperty('threadId');
  });

  describe('when a chat is deleted', () => {
    const chat = { chainId: 'onyx-1', owner: OWNER };

    it('keeps its records without the link, and leaves other chats linked', async () => {
      const { transactions } = startWorker();
      await transactions.request(requestOf(), OWNER, RPC, 't1');
      await transactions.request(requestOf({ proposalId: 'p2' }), OWNER, RPC, 't2');
      const before = await record();
      now += 1;

      await transactions.unlinkThread({ ...chat, owner: OTHER }, 't1');
      await transactions.unlinkThread({ ...chat, chainId: 'gnoland-1' }, 't1');
      expect(await record()).toEqual(before);

      await transactions.unlinkThread(chat, 't1');
      const { threadId: _, ...rest } = before as NonNullable<typeof before>;
      expect(await record()).toStrictEqual(rest);
      expect(await record('p2')).toMatchObject({ threadId: 't2' });
    });

    it('keeps a request that was still being checked from linking its record', async () => {
      const { transactions } = startWorker();
      const requested = transactions.request(requestOf(), OWNER, RPC, 't1');
      await transactions.unlinkThread(chat, 't1');
      expect(await requested).toMatchObject({ status: 'started' });
      expect(await record()).toMatchObject({ state: 'reviewing' });
      expect(await record()).not.toHaveProperty('threadId');
    });

    it('does not link a record to it either after a restart, until the wallet is reset', async () => {
      await startWorker().transactions.unlinkThread(chat, 't1');
      const { transactions } = startWorker();
      await transactions.request(requestOf(), OWNER, RPC, 't1');
      await transactions.request(requestOf({ proposalId: 'p2' }), OWNER, RPC, 't2');
      expect(await record()).not.toHaveProperty('threadId');
      expect(await record('p2')).toMatchObject({ threadId: 't2' });

      await clearAiStorage();
      expect(await chrome.storage.local.get(null)).toEqual({});
    });

    it('goes on following a sent transaction and never sends it again', async () => {
      const { transactions } = startWorker();
      await transactions.request(requestOf(), OWNER, RPC, 't1');
      await transactions.markSubmitted('key-1', HASH);
      await transactions.unlinkThread(chat, 't1');
      expect(await transactions.request(requestOf(), OWNER, RPC, 't3')).toEqual({ ok: true, status: 'already_started' });

      lookup.mockResolvedValue('confirmed');
      void transactions.answer('key-1', { outcome: 'failure' });
      await stateBecomes('confirmed');
      expect(await record()).not.toHaveProperty('threadId');
    });
  });
});
