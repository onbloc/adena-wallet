import { AppErrorCode } from '../../../src/core/errors';
import { AiRunEvent } from '../../../src/domain/ai';
import { AgentServerClient, AgentStreamEvent } from '../../../src/infrastructure/ai/agent-server.client';
import { HttpRequest, HttpStatusError } from '../../../src/infrastructure/http/http-client';
import { AiAssistantService, ASSISTANT_UNAVAILABLE_MESSAGE } from '../../../src/services/ai-assistant.service';
import { AiWalletService, PROPOSAL_EXPIRED_MESSAGE, PROPOSAL_REFUSED_MESSAGE, ProposalRefusedError } from '../../../src/services/ai-wallet.service';
import { AiWalletAuth } from '../../../src/services/ai-wallet-auth';
import { setupWallet } from '../../helpers/render-screen';
import { createTestContainer } from '../../helpers/test-container';

const ORIGIN = 'https://ai.test';
const LIMITS_URL = `${ORIGIN}/me/run-limits`;

const BALANCE = '{"assets":[{"asset_id":"ugnot","symbol":"GNOT","amount":"1500000","decimals":6,"vesting":null,"display":"1.5 GNOT"}],"complete":true}';

const setup = async () => {
  const { env, account, network, address } = await setupWallet(createTestContainer());
  const stream = jest.fn<AsyncGenerator<AgentStreamEvent>, [Parameters<AgentServerClient['run']>[0]]>();
  const server = new AgentServerClient(ORIGIN, 'gnoland', env.http, async () => undefined);
  const client = { createThread: jest.fn(async () => 'thread-1'), run: stream, getRunLimits: server.getRunLimits.bind(server) } as unknown as AgentServerClient;
  const wallet = { createDraft: jest.fn() };
  const auth = new AiWalletAuth(ORIGIN, env.http, env.container.keyringSession);
  const service = new AiAssistantService(client, env.container.accountService, wallet as unknown as AiWalletService, auth);
  const scripted = (events: AgentStreamEvent[], failure?: Error): void => {
    stream.mockImplementation(async function* () {
      yield* events;

      if (failure) {
        throw failure;
      }
    });
  };
  const approveSignIn = async (): Promise<boolean> => true;
  const collect = async (signal?: AbortSignal, overrides: { network?: typeof network; prompt?: string; onAccepted?: () => void } = {}): Promise<AiRunEvent[]> => {
    const events: AiRunEvent[] = [];

    for await (const event of service.run({ conversationId: 'thread-1', prompt: overrides.prompt ?? 'balance?', account, network: overrides.network ?? network, approveSignIn, signal, onAccepted: overrides.onAccepted })) {
      events.push(event);
    }

    return events;
  };

  let issuance = 0;

  env.http.on(`${ORIGIN}/auth/challenge`, {
    signer: address,
    chain_id: network.chainId,
    origin: ORIGIN,
    purpose: 'auth/SignIn',
    challenge_id: 'challenge',
    data: `Sign in to Onbloc AI Service at ${ORIGIN}. Nonce: challenge-nonce`,
  }).on(`${ORIGIN}/auth/verify`, () => ({
    access_token: `jwt.wallet.token${++issuance}`, token_type: 'Bearer', expires_in: 60,
  }));

  return { service, client, stream, scripted, collect, wallet, account, network, address, approveSignIn, http: env.http };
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

  it('reads limits passively only with a cached, accepted token', async () => {
    const { service, account, network, http } = await setup();
    const { signal } = new AbortController();
    const approve = jest.fn(async () => true);
    const limits = jest.fn((_init?: HttpRequest) => ({ unlimited: true }));

    http.on(LIMITS_URL, limits);
    const callsBefore = http.calls.length;

    await expect(service.getRunLimits(account, network, signal)).resolves.toBeUndefined();
    expect(http.calls).toHaveLength(callsBefore);

    await expect(service.getRunLimits(account, network, signal, approve)).resolves.toEqual({ unlimited: true });
    await expect(service.getRunLimits(account, network, signal)).resolves.toEqual({ unlimited: true });
    expect(approve).toHaveBeenCalledTimes(1);
    expect(limits).toHaveBeenLastCalledWith({ method: 'GET', headers: { Authorization: 'Bearer jwt.wallet.token1' } });

    limits.mockImplementation(() => {
      throw new HttpStatusError(401);
    });
    await expect(service.getRunLimits(account, network, signal)).resolves.toBeUndefined();
    expect(limits).toHaveBeenCalledTimes(3);
    await expect(service.getRunLimits(account, network, signal)).resolves.toBeUndefined();
    expect(limits).toHaveBeenCalledTimes(3);
    expect(http.calls.filter(url => url.endsWith('/auth/verify'))).toHaveLength(1);
  });

  it('renews a rejected token with explicit approval, but propagates other HTTP errors', async () => {
    const { service, account, network, http } = await setup();
    const { signal } = new AbortController();
    const approve = jest.fn(async () => true);
    const limits = jest.fn((_init?: HttpRequest) => ({ unlimited: true }));

    http.on(LIMITS_URL, limits);

    await service.getRunLimits(account, network, signal, approve);
    limits.mockImplementationOnce(() => {
      throw new HttpStatusError(401);
    });

    await expect(service.getRunLimits(account, network, signal, approve)).resolves.toEqual({ unlimited: true });
    expect(approve).toHaveBeenCalledTimes(2);
    expect(limits).toHaveBeenLastCalledWith({ method: 'GET', headers: { Authorization: 'Bearer jwt.wallet.token2' } });

    const failure = new HttpStatusError(503);

    limits.mockImplementationOnce(() => {
      throw failure;
    });
    await expect(service.getRunLimits(account, network, signal, approve)).rejects.toBe(failure);
    expect(approve).toHaveBeenCalledTimes(2);
  });

  it.each(['abort', 'remove'])('discards limits when the scope changes during the response: %s', async (action) => {
    const { service, account, network, http, approveSignIn } = await setup();
    const controller = new AbortController();

    http.on(LIMITS_URL, () => ({ unlimited: true }));
    await service.getRunLimits(account, network, controller.signal, approveSignIn);
    http.on(LIMITS_URL, () => {
      if (action === 'abort') {
        controller.abort();
      }
      else {
        service.removeAccount(account.id);
      }

      return { unlimited: true };
    });

    await expect(service.getRunLimits(account, network, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('forwards run acceptance without waiting for a reply', async () => {
    const { collect, stream } = await setup();
    const onAccepted = jest.fn();

    stream.mockImplementation(async function* ({ onAccepted: accepted }): AsyncGenerator<AgentStreamEvent> {
      accepted?.();
      yield { type: 'text', delta: 'reply' };
    });

    await collect(undefined, { onAccepted });

    expect(onAccepted).toHaveBeenCalledTimes(1);
    await collect();
    expect(stream.mock.calls[1][0]).not.toHaveProperty('onAccepted');
  });

  it('starts a conversation on the server', async () => {
    const { service, client, account, network, approveSignIn } = await setup();

    await expect(service.startConversation({ account, network, approveSignIn }, new AbortController().signal)).resolves.toBe('thread-1');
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
      { type: 'tool', id: 'c1', name: 'get_balance', status: 'done', drawn: true },
      { type: 'balances', account: address, assets: [{ kind: 'native', assetId: 'ugnot', symbol: 'GNOT', amount: '1500000', decimals: 6 }] },
      { type: 'text', delta: 'You hold ' },
      { type: 'text', delta: '1.5 GNOT.' },
      { type: 'done', aborted: false },
    ]);
    expect(stream.mock.calls[0][0]).toMatchObject({ threadId: 'thread-1', prompt: 'balance?', account: address, chainId: network.chainId });
  });

  it('uses the queried public address and does not label an ambiguous lookup as the active wallet', async () => {
    const { scripted, collect } = await setup();
    const foreign = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

    scripted([
      { type: 'tool-result', id: 'ambiguous', name: 'get_balance', content: BALANCE, failed: false, lookup: {} },
      { type: 'tool-result', id: 'foreign', name: 'get_balance', content: BALANCE, failed: false, lookup: { address: foreign } },
    ]);

    expect((await collect(undefined, { prompt: `balance for ${foreign}` })).filter(event => event.type === 'balances')).toEqual([
      { type: 'balances', account: foreign, assets: [{ kind: 'native', assetId: 'ugnot', symbol: 'GNOT', amount: '1500000', decimals: 6 }] },
    ]);
  });

  it('shows a failed lookup as failed and draws no card for it', async () => {
    const { scripted, collect } = await setup();

    scripted([{ type: 'tool-result', id: 'c1', name: 'get_balance', content: '{"error":"lookup_unavailable"}', failed: false }, { type: 'tool-result', id: 'c2', name: 'get_nfts', content: '{"collections":[]}', failed: true }]);

    await expect(collect()).resolves.toEqual([
      { type: 'tool', id: 'c1', name: 'get_balance', status: 'error', drawn: false },
      { type: 'tool', id: 'c2', name: 'get_nfts', status: 'error', drawn: false },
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
        { type: 'tool', id: 'c1', name: 'prepare_transfer', status: 'done', drawn: true },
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
        { type: 'tool', id: 'c1', name: 'prepare_transfer', status: 'done', drawn: true },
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
