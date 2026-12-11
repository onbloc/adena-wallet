import { AppErrorCode } from '../../../src/core/errors';
import { AiRunEvent } from '../../../src/domain/ai';
import { AgentServerClient, AgentStreamEvent } from '../../../src/infrastructure/ai/agent-server.client';
import { AiAssistantService, ASSISTANT_UNAVAILABLE_MESSAGE } from '../../../src/services/ai-assistant.service';
import { setupWallet } from '../../helpers/render-screen';
import { createTestContainer } from '../../helpers/test-container';

const BALANCE = '{"assets":[{"asset_id":"ugnot","symbol":"GNOT","amount":"1500000","decimals":6,"vesting":null,"display":"1.5 GNOT"}],"complete":true}';

const setup = async () => {
  const { env, account, network, address } = await setupWallet(createTestContainer());
  const stream = jest.fn<AsyncGenerator<AgentStreamEvent>, [Parameters<AgentServerClient['run']>[0]]>();
  const client = { createThread: jest.fn(async () => 'thread-1'), run: stream } as unknown as AgentServerClient;
  const service = new AiAssistantService(client, env.container.accountService);
  const scripted = (events: AgentStreamEvent[], failure?: Error): void => {
    stream.mockImplementation(async function* () {
      yield* events;

      if (failure) {
        throw failure;
      }
    });
  };
  const collect = async (signal?: AbortSignal, overrides: { network?: typeof network } = {}): Promise<AiRunEvent[]> => {
    const events: AiRunEvent[] = [];

    for await (const event of service.run({ conversationId: 'thread-1', prompt: 'balance?', account, network: overrides.network ?? network, signal })) {
      events.push(event);
    }

    return events;
  };

  return { service, client, stream, scripted, collect, account, network, address };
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
});
