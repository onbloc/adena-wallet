import { AppErrorCode } from '../../../src/core/errors';
import { AiRunEvent } from '../../../src/domain/ai';
import { AgentServerClient, AgentStreamEvent } from '../../../src/infrastructure/ai/agent-server.client';
import { AiAssistantService, ASSISTANT_UNAVAILABLE_MESSAGE } from '../../../src/services/ai-assistant.service';
import { AiWalletService, PROPOSAL_EXPIRED_MESSAGE, PROPOSAL_REFUSED_MESSAGE, ProposalRefusedError } from '../../../src/services/ai-wallet.service';
import { setupWallet } from '../../helpers/render-screen';
import { createTestContainer } from '../../helpers/test-container';

const BALANCE = '{"assets":[{"asset_id":"ugnot","symbol":"GNOT","amount":"1500000","decimals":6,"vesting":null,"display":"1.5 GNOT"}],"complete":true}';

const setup = async () => {
  const { env, account, network, address } = await setupWallet(createTestContainer());
  const stream = jest.fn<AsyncGenerator<AgentStreamEvent>, [Parameters<AgentServerClient['run']>[0]]>();
  const client = { createThread: jest.fn(async () => 'thread-1'), run: stream } as unknown as AgentServerClient;
  const wallet = { createDraft: jest.fn() };
  const service = new AiAssistantService(client, env.container.accountService, wallet as unknown as AiWalletService);
  const scripted = (events: AgentStreamEvent[], failure?: Error): void => {
    stream.mockImplementation(async function* () {
      yield* events;

      if (failure) {
        throw failure;
      }
    });
  };
  const collect = async (signal?: AbortSignal, overrides: { network?: typeof network; prompt?: string } = {}): Promise<AiRunEvent[]> => {
    const events: AiRunEvent[] = [];

    for await (const event of service.run({ conversationId: 'thread-1', prompt: overrides.prompt ?? 'balance?', account, network: overrides.network ?? network, signal })) {
      events.push(event);
    }

    return events;
  };

  return { service, client, stream, scripted, collect, wallet, account, network, address };
};

// A reply that is still being written until its signal fires.
async function* waitForAbort({ signal }: { signal?: AbortSignal }): AsyncGenerator<AgentStreamEvent> {
  await new Promise<void>((_resolve, reject) => signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
  yield { type: 'text', delta: '' };
}

describe('AiAssistantService', () => {
  it('supports the built-in networks the server answers for, and not a custom one that reuses their ids', async () => {
    const { service, network } = await setup();

    expect(service.isSupported(network)).toBe(true);
    expect(service.isSupported({ ...network, isCustom: true })).toBe(false);
    expect(service.isSupported({ ...network, rpcUrl: 'https://rpc.example.test' })).toBe(false);
  });

  it('starts a conversation on the server', async () => {
    const { service, client } = await setup();

    await expect(service.startConversation()).resolves.toBe('thread-1');
    expect(client.createThread).toHaveBeenCalledTimes(1);
  });

  it('runs a question for the wallet\'s address on the network\'s chain and draws what the lookups returned', async () => {
    const { scripted, collect, stream, address, network } = await setup();

    scripted([
      { type: 'tool-call', id: 'c1', name: 'get_balance' },
      { type: 'tool-call', id: 'c1', name: 'get_balance' },
      { type: 'tool-result', id: 'c1', name: 'get_balance', content: BALANCE, failed: false },
      { type: 'text', delta: 'You hold ' },
      { type: 'text', delta: '1.5 GNOT.' },
    ]);

    await expect(collect()).resolves.toEqual([
      { type: 'tool', id: 'c1', name: 'get_balance', status: 'running' },
      { type: 'tool', id: 'c1', name: 'get_balance', status: 'done' },
      { type: 'balances', account: address, assets: [{ kind: 'native', assetId: 'ugnot', symbol: 'GNOT', amount: '1500000', decimals: 6 }] },
      { type: 'text', delta: 'You hold ' },
      { type: 'text', delta: '1.5 GNOT.' },
      { type: 'done', aborted: false },
    ]);
    expect(stream.mock.calls[0][0]).toMatchObject({ threadId: 'thread-1', prompt: 'balance?', account: address, chainId: network.chainId });
  });

  it('keeps lookup cards scoped to their query address without changing the active wallet', async () => {
    const { scripted, collect, stream, address } = await setup();
    const target = 'g1manfred47kzduec920z88wfr64ylksmdcedlf5';
    const tx = { hash: 'A'.repeat(64), timestamp: '2026-09-17T15:43:44Z', success: true };

    scripted([
      { type: 'tool-result', id: 'b', name: 'get_balance', content: BALANCE, failed: false, lookup: { address: target } },
      { type: 'tool-result', id: 't', name: 'list_transactions', content: JSON.stringify({ items: [tx] }), failed: false, lookup: { address: target } },
      {
        type: 'tool-result',
        id: 'x',
        name: 'list_transfers',
        content: JSON.stringify({ items: [{ ...tx, transfers: [{ direction: 'in', amount: { value: '1000000', denom: 'ugnot' } }] }] }),
        failed: false,
        lookup: { address: target },
      },
    ]);

    const cards = (await collect()).filter(event => event.type === 'balances' || event.type === 'activities');

    expect(cards).toEqual([
      expect.objectContaining({ type: 'balances', account: target }),
      expect.objectContaining({ type: 'activities', address: target }),
      expect.objectContaining({ type: 'activities', address: target }),
    ]);
    expect(stream.mock.calls[0][0].account).toBe(address);
  });

  it('preserves the old server explanation instead of showing the active wallet card for another address', async () => {
    const { scripted, collect } = await setup();
    const target = 'g1manfred47kzduec920z88wfr64ylksmdcedlf5';

    scripted([
      { type: 'tool-result', id: 'b', name: 'get_balance', content: BALANCE, failed: false, lookup: {} },
      { type: 'text', delta: 'Only the selected wallet can be queried.' },
    ]);

    expect(await collect(undefined, { prompt: `${target} 주소 잔고 보여줘` })).toEqual([
      { type: 'tool', id: 'b', name: 'get_balance', status: 'done' },
      { type: 'text', delta: 'Only the selected wallet can be queried.' },
      { type: 'done', aborted: false },
    ]);
  });

  it('shows a failed lookup as failed and draws no card for it', async () => {
    const { scripted, collect } = await setup();

    scripted([{ type: 'tool-result', id: 'c1', name: 'get_balance', content: '{"error":"lookup_unavailable"}', failed: false }, { type: 'tool-result', id: 'c2', name: 'get_nfts', content: '{"collections":[]}', failed: true }]);

    await expect(collect()).resolves.toEqual([
      { type: 'tool', id: 'c1', name: 'get_balance', status: 'error' },
      { type: 'tool', id: 'c2', name: 'get_nfts', status: 'error' },
      { type: 'done', aborted: false },
    ]);
  });

  it('refuses a network the server does not answer for, before asking it anything', async () => {
    const { collect, stream, network } = await setup();

    await expect(collect(undefined, { network: { ...network, isCustom: true } })).rejects.toMatchObject({ code: AppErrorCode.UNSUPPORTED_NETWORK });
    expect(stream).not.toHaveBeenCalled();
  });

  it('keeps what the server or the connection said to itself and tells the chat only that the assistant is unavailable', async () => {
    const { scripted, collect } = await setup();

    scripted([{ type: 'text', delta: 'Partial' }], new Error('ValueError: execution failed at /srv/app.py'));

    await expect(collect()).resolves.toEqual([
      { type: 'text', delta: 'Partial' },
      { type: 'error', message: ASSISTANT_UNAVAILABLE_MESSAGE },
    ]);
  });

  it('reports a stopped reply as stopped, not as an error', async () => {
    const { stream, collect } = await setup();
    const controller = new AbortController();

    stream.mockImplementation(waitForAbort);

    const done = collect(controller.signal);

    controller.abort();

    await expect(done).resolves.toEqual([{ type: 'done', aborted: true }]);
  });

  it('stops the replies of an account that is removed', async () => {
    const { service, stream, collect, account } = await setup();

    stream.mockImplementation(waitForAbort);

    const done = collect();

    // The run registers itself when its first event is awaited.
    await Promise.resolve();
    service.removeAccount(account.id);

    await expect(done).resolves.toEqual([{ type: 'done', aborted: true }]);
  });

  describe('a transaction the assistant prepared', () => {
    const PROPOSAL = { id: 'p1', kind: 'transfer' };
    const prepared = (overrides: Partial<Extract<AgentStreamEvent, { type: 'tool-result' }>> = {}): AgentStreamEvent => ({
      type: 'tool-result',
      id: 'c1',
      name: 'prepare_transfer',
      content: '{"status":"prepared","kind":"transfer","proposal_id":"p1"}',
      artifact: PROPOSAL,
      failed: false,
      ...overrides,
    });

    it('hands the wallet\'s own draft over for review, built from the proposal the server attached', async () => {
      const { scripted, collect, wallet, account, network } = await setup();
      const draft = { kind: 'transfer', id: 'p1' };

      wallet.createDraft.mockResolvedValue(draft);
      scripted([prepared(), { type: 'text', delta: 'Review it.' }]);

      await expect(collect()).resolves.toEqual([
        { type: 'tool', id: 'c1', name: 'prepare_transfer', status: 'done' },
        { type: 'draft', draft },
        { type: 'text', delta: 'Review it.' },
        { type: 'done', aborted: false },
      ]);
      expect(wallet.createDraft).toHaveBeenCalledWith(PROPOSAL, account, network);
    });

    it('prepares approvals the same way', async () => {
      const { scripted, collect, wallet } = await setup();

      wallet.createDraft.mockResolvedValue({ kind: 'approval', id: 'p2' });
      scripted([prepared({
        name: 'prepare_approve',
        content: '{"status":"prepared","kind":"approval","proposal_id":"p2"}',
        artifact: { id: 'p2', kind: 'approval' },
      })]);

      expect(await collect()).toContainEqual({ type: 'draft', draft: { kind: 'approval', id: 'p2' } });
    });

    it('reports what the wallet refused in its own words and lets the reply go on', async () => {
      const { scripted, collect, wallet } = await setup();

      wallet.createDraft.mockRejectedValue(new ProposalRefusedError(PROPOSAL_EXPIRED_MESSAGE));
      scripted([prepared(), { type: 'text', delta: 'Done.' }]);

      await expect(collect()).resolves.toEqual([
        { type: 'tool', id: 'c1', name: 'prepare_transfer', status: 'done' },
        { type: 'error', message: PROPOSAL_EXPIRED_MESSAGE },
        { type: 'text', delta: 'Done.' },
        { type: 'done', aborted: false },
      ]);
    });

    it('does not repeat what an unexpected failure said', async () => {
      const { scripted, collect, wallet } = await setup();

      wallet.createDraft.mockRejectedValue(new Error('TypeError: x is undefined at /app/wallet.ts:12'));
      scripted([prepared()]);

      expect(await collect()).toContainEqual({ type: 'error', message: PROPOSAL_REFUSED_MESSAGE });
    });

    it.each([
      ['a failed tool', { failed: true }],
      ['an error answer', { content: '{"error":"insufficient_balance","detail":"The account holds 0 GNOT"}' }],
      ['no artifact', { artifact: undefined }],
      ['another tool that carries an artifact', { name: 'get_balance' }],
      ['a non-tool name that is an object property', { name: 'constructor' }],
      ['a non-prepared summary', { content: '{"status":"unavailable","kind":"transfer","proposal_id":"p1"}' }],
      ['a mismatched proposal id', { artifact: { id: 'p2', kind: 'transfer' } }],
      ['an approval artifact on a transfer tool', { artifact: { id: 'p1', kind: 'approval' } }],
    ])('offers nothing for %s', async (_name, overrides) => {
      const { scripted, collect, wallet } = await setup();

      scripted([prepared(overrides)]);

      expect((await collect()).some(event => event.type === 'draft' || event.type === 'error')).toBe(false);
      expect(wallet.createDraft).not.toHaveBeenCalled();
    });
  });
});
