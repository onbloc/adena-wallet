import type { ActionHandler, GenerateEvent, SwapOptions, SwapRequest } from 'adena-ai-llm-poc';
import type { ChatSession, LLM } from 'adena-ai-llm-poc/llm';

import { createContainer } from '../../../src/di/container';
import { AiApprovalDraft, AiRealmCallDraft, AiRunEvent, AiTransferDraft } from '../../../src/domain/ai';
import { AiLibrary } from '../../../src/infrastructure/ai/ai-library';
import { StorageAccountRepository } from '../../../src/repositories/account.repository';
import { StorageAiChatRepository } from '../../../src/repositories/ai-chat.repository';
import { AiProvider, StorageAiSettingsRepository } from '../../../src/repositories/ai-settings.repository';
import { MemorySecureStore } from '../../../src/security/memory-secure-store';
import { AccountService } from '../../../src/services/account.service';
import { AiAssistantService } from '../../../src/services/ai-assistant.service';
import { AiWalletService } from '../../../src/services/ai-wallet.service';
import { TokenService } from '../../../src/services/token.service';
import { MemoryKeyValueStore } from '../../../src/storage/memory-key-value-store';
import { fakeOnblocMcp, loadRealAiLibrary } from '../../helpers/ai-library';
import { GNO_NETWORK, makeAccount, networkById } from '../../helpers/service-fakes';

const account = makeAccount();
const scope = { accountId: account.id, networkId: GNO_NETWORK.id };
const ONYX_NETWORK = networkById('onyx-1');
const OWNER = 'g1axehvc90taqzngkg8amdfw7q6lfyjekfkc4n7v';
const done: GenerateEvent = { type: 'done', aborted: false, warnings: [], messages: [], metrics: { totalMs: 1, ttftMs: null } };

async function collect(events: AsyncIterable<AiRunEvent>): Promise<AiRunEvent[]> {
  const result: AiRunEvent[] = [];

  for await (const event of events) {
    result.push(event);
  }

  return result;
}

// What the agent calls the host's `onAction` with: a prepared transaction, or a request for the swap screen.
const handTransaction = ({ onAction }: { onAction: ActionHandler }, tx: unknown): void | Promise<void> => (
  onAction({ kind: 'transaction', tx, summary: {} } as unknown as Parameters<ActionHandler>[0], { signal: new AbortController().signal })
);
const handSwap = ({ onAction }: { onAction: ActionHandler }, request: SwapRequest): void | Promise<void> => (
  onAction({ kind: 'handoff', component: 'swap', provider: 'GnoSwap', request }, { signal: new AbortController().signal })
);

async function setup(swapService?: ConstructorParameters<typeof AiAssistantService>[6]) {
  const base = await loadRealAiLibrary();
  const store = new MemoryKeyValueStore();
  const secure = new MemorySecureStore();
  const settings = new StorageAiSettingsRepository(store, secure);

  await settings.saveApiKey('sk-first-same');
  const chats = new StorageAiChatRepository(store);

  type Options = { session: ChatSession; onAction: ActionHandler; swap?: SwapOptions; tokenSymbols?: string[] };
  let execute = async function* (options: Options, prompt: string): AsyncGenerator<GenerateEvent> {
    options.session.complete(prompt, 'answer');
    yield { type: 'text', delta: 'answer' };
    yield done;
  };
  const agents: FakeAgent[] = [];
  const runSettings: Record<string, unknown>[] = [];
  const runOptions: Record<string, unknown>[] = [];

  class FakeAgent {
    clearPending = jest.fn();
    reset = jest.fn(() => this.options.session.reset());
    constructor(readonly options: Options) {
      agents.push(this);
    }

    run(settings: { prompt: string }, options: Record<string, unknown>): AsyncGenerator<GenerateEvent> {
      runSettings.push(settings);
      runOptions.push(options);
      return execute(this.options, settings.prompt);
    }
  }
  const createRemote = jest.fn(() => ({ kind: 'remote', contextTokens: 4096 }));
  const localModel = {
    kind: 'local',
    contextTokens: 4096,
    status: { state: 'ready' },
    subscribe: jest.fn(() => () => {}),
    load: jest.fn(),
    unload: jest.fn(),
    remove: jest.fn(),
  };
  const createLocal = jest.fn(() => localModel);
  const library: AiLibrary = {
    agent: { ...base.agent, AIAgent: FakeAgent } as unknown as AiLibrary['agent'],
    harness: base.harness,
    onbloc: base.onbloc,
    llm: base.llm,
    remote: { ...base.remote, createLLMRemote: createRemote } as unknown as AiLibrary['remote'],
    device: { createLLM: createLocal } as unknown as AiLibrary['device'],
  };
  const loadLibrary = jest.fn(async () => library);
  const wallet = { createSdk: jest.fn(() => ({})), getTokenSymbols: jest.fn(async () => ['GNOT']) };
  const service = new AiAssistantService(settings, chats, wallet as unknown as AiWalletService,
    { getAddress: () => 'g1owner' } as unknown as AccountService, loadLibrary, undefined, swapService);
  const run = (signal?: AbortSignal) => collect(service.run({ prompt: 'question', account, network: GNO_NETWORK, signal }));

  return {
    service,
    settings,
    chats,
    agents,
    runSettings,
    runOptions,
    run,
    library,
    loadLibrary,
    createRemote,
    createLocal,
    wallet,
    setExecute: (next: typeof execute): void => { execute = next; },
  };
}

const SENT = { id: 'prepared', amount: '1000000', toAddress: OWNER, token: { decimals: 6, symbol: 'GNOT' }, network: { networkName: 'Gno.land Mainnet' } } as unknown as AiTransferDraft;

// Stops the running turn (`during` runs in the middle of it, `after` once it ended) and returns what the model sees next.
async function seenAfterStop(env: Awaited<ReturnType<typeof setup>>, during: () => void, after: () => void): Promise<string> {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const seen: string[] = [];

  env.setExecute(async function* () {
    started.resolve();
    during();
    await release.promise;
    yield done;
  });
  const pending = env.run();

  await started.promise;
  env.service.clearPending(scope);
  release.resolve();
  await pending;
  after();
  env.setExecute(async function* (options, prompt) {
    seen.push(...options.session.messages(prompt).map(message => String(message.content)));
    options.session.complete(prompt, 'answer');
    yield done;
  });
  await env.run();

  return seen.join('\n');
}

async function setupNetworkAssistant({ foreignOutput = false, waitForBalance }: {
  foreignOutput?: boolean;
  waitForBalance?: { started: () => void; gate: Promise<void> };
} = {}) {
  const base = await loadRealAiLibrary();
  const store = new MemoryKeyValueStore();
  const secure = new MemorySecureStore();
  const accounts = new StorageAccountRepository(store);

  accounts.saveAccounts([account, makeAccount({ id: 'account-2' })]);
  accounts.setCurrentAccountId(account.id);
  const settings = new StorageAiSettingsRepository(store, secure);

  await settings.saveApiKey('test-key');
  const intent = JSON.stringify({ route: 'lookup', requests: [{ target: 'balance', request: { kind: 'one', asset: { kind: 'symbol', value: 'GNOT' } } }] });
  const llm: LLM = {
    kind: 'remote',
    contextTokens: 32768,
    async* generate() {
      yield { type: 'text', delta: intent };
      yield { ...done, finishReason: 'stop', messages: [{ role: 'assistant', content: intent }] };
    },
  };
  const mainnet = fakeOnblocMcp([{
    name: 'get_native_balance', output: { address: OWNER, network: 'gnoland-1', denom: 'ugnot', balance: '11000000' },
  }]);
  const onyx = fakeOnblocMcp([{
    name: 'get_native_balance', output: { address: OWNER, network: foreignOutput ? 'gnoland-1' : 'onyx-1', denom: 'ugnot', balance: '22000000' },
  }]);
  const endpoints: string[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    endpoints.push(String(url));
    const request = init?.method === 'POST' ? JSON.parse(String(init.body)) : undefined;

    if (request?.method === 'tools/call' && waitForBalance) {
      waitForBalance.started();
      await waitForBalance.gate;
    }

    switch (String(url)) {
      case 'https://dev-gnoscan-v2.api.onbloc.xyz/mcp': return mainnet.fetcher(url, init);
      case 'https://dev-testnet-gnoscan-v2.api.onbloc.xyz/mcp': return onyx.fetcher(url, init);
      default: throw new Error(`Unexpected endpoint: ${String(url)}`);
    }
  };
  const library: AiLibrary = {
    agent: base.agent,
    harness: base.harness,
    onbloc: base.onbloc,
    llm: base.llm,
    get device() { return base.device; },
    remote: { ...base.remote, createLLMRemote: () => llm },
  };
  const container = createContainer({ keyValueStore: store, secureStore: secure, aiLibraryLoader: async () => library, aiFetch: fetcher }, {
    tokenService: { getTokenList: async () => [] } as unknown as TokenService,
  });

  jest.spyOn(container.accountService, 'getAddress').mockReturnValue(OWNER);
  const run = () => collect(container.aiAssistantService.run({
    prompt: 'What is my GNOT balance?',
    account: container.accountService.getCurrentAccount()!,
    network: container.networkService.getCurrentNetwork(),
  }));

  return { container, run, endpoints, mainnet, onyx };
}

describe('AiAssistantService', () => {
  it('persists completed turns through the real chat-session serializer without loading device code', async () => {
    const env = await setup();

    expect(await env.run()).toEqual([{ type: 'text', delta: 'answer' }, { type: 'done', aborted: false, warnings: [] }]);
    expect(await env.service.getTurns(scope)).toEqual([{ prompt: 'question', answer: 'answer' }]);
    expect(env.chats.load(scope)).toContain('question');
    await env.service.getConfig();
    expect(env.createLocal).not.toHaveBeenCalled();
  });

  it('reuses the configured agent without clearing its clarification between normal turns', async () => {
    const env = await setup();

    await env.run();
    await env.run();
    expect(env.agents).toHaveLength(1);
    expect(env.createRemote).toHaveBeenCalledTimes(1);
    expect(env.agents[0].clearPending).not.toHaveBeenCalled();
  });

  it('runs the agent without reasoning at the playground temperature, not at the model default effort', async () => {
    const env = await setup();

    await env.run();

    expect(env.runSettings).toEqual([{ prompt: 'question', temperature: 0.2, maxOutputTokens: 512, reasoning: 'none' }]);
  });

  describe('the fixed replies of the agent', () => {
    const polished = async (prompt: string, events: GenerateEvent[]) => {
      const env = await setup();

      env.setExecute(async function* () {
        yield* events;
        yield done;
      });

      return collect(env.service.run({ prompt, account, network: GNO_NETWORK }));
    };
    const failure: GenerateEvent = {
      type: 'text',
      delta: `Account: ${OWNER}\n\nSome lookups could not be verified. Review the individual tool results.\n\nUnable to complete the requested lookup: GNS transfers`,
    };

    it('say what went wrong in plain words, in the language the user wrote in', async () => {
      const english = await polished('show GNS transfers', [failure]);
      const korean = await polished('GNS 전송 내역 보여줘', [failure]);
      const textOf = (events: AiRunEvent[]): string => events.flatMap(event => event.type === 'text' ? [event.delta] : []).join('');

      expect(textOf(english)).toBe('Some of the information couldn\'t be confirmed. Please try again in a moment.\n\nI couldn\'t complete that request. Please try again, or ask in a different way.');
      expect(textOf(korean)).toBe('일부 정보를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.\n\n요청을 완료하지 못했어요. 다시 시도하거나 다른 표현으로 물어봐 주세요.');
    });

    it('reword the warnings under the answer, leaving a warning they do not know as it is', async () => {
      const env = await setup();
      const warnings = ['No wallet lookup was performed; this is an unverified model explanation.', 'Something the app does not know.'];

      env.setExecute(async function* () {
        yield { ...done, warnings };
      });

      const events = await collect(env.service.run({ prompt: 'GNS가 뭐야?', account, network: GNO_NETWORK }));

      expect(events.at(-1)).toMatchObject({
        type: 'done',
        warnings: ['지갑 데이터를 조회하지 않은 일반적인 설명이에요.', 'Something the app does not know.'],
      });
    });
  });

  it('tells the model what became of a prepared approval, naming the spender', async () => {
    const env = await setup();
    const draft = {
      kind: 'approval',
      id: 'prepared',
      amount: '10000000',
      spenderAddress: OWNER,
      token: { decimals: 6, symbol: 'GNS' },
      network: { networkName: 'Gno.land Mainnet' },
    } as unknown as AiApprovalDraft;
    const seen: string[] = [];

    env.setExecute(async function* (options, prompt) {
      seen.push(...options.session.messages(prompt).map(message => String(message.content)));
      options.session.complete(prompt, 'answer');
      yield done;
    });
    await env.run();
    env.service.recordDraftOutcome(scope, draft, 'sent');
    await env.run();

    expect(seen.join('\n')).toContain(`[Wallet event] The approval of 10 GNS for spender ${OWNER} on Gno.land Mainnet was sent and confirmed.`);
  });

  it('prepares nothing for a view-only account, which has no key to sign with', async () => {
    const env = await setup();
    const watch = { id: 'watch', name: 'Watching', createdAt: 1, kind: 'watch' as const, address: OWNER };

    env.setExecute(async function* () {
      yield done;
    });
    await collect(env.service.run({ prompt: 'send 1 GNOT to carol', account: watch, network: GNO_NETWORK }));

    expect(env.runOptions[0]).toMatchObject({ allowTransactionPreparation: false, allowRealmCalls: false });
  });

  it('lets the agent prepare transfers and realm calls, which the wallet turns into drafts for review', async () => {
    const env = await setup();

    env.setExecute(async function* () {
      yield done;
    });
    await env.run();

    expect(env.runOptions[0]).toMatchObject({ allowTransactionPreparation: true, allowRealmCalls: true });
  });

  it('tells the model what became of a prepared realm call without repeating its values', async () => {
    const env = await setup();
    const draft = {
      kind: 'realm-call',
      id: 'prepared',
      pkgPath: 'gno.land/r/demo/poll',
      func: 'Vote',
      args: [{ name: 'id', type: 'int', value: '3' }],
      network: { networkName: 'Gno.land Mainnet' },
    } as unknown as AiRealmCallDraft;
    const seen: string[] = [];

    env.setExecute(async function* (options, prompt) {
      seen.push(...options.session.messages(prompt).map(message => String(message.content)));
      options.session.complete(prompt, 'answer');
      yield done;
    });
    await env.run();
    env.service.recordDraftOutcome(scope, draft, 'sent');
    await env.run();

    expect(seen.join('\n')).toContain('[Wallet event] The call to Vote of gno.land/r/demo/poll on Gno.land Mainnet was sent and confirmed.');
  });

  it('tells the model what became of a prepared transfer without showing it in the transcript', async () => {
    const env = await setup();
    const draft = {
      id: 'prepared',
      amount: '1000000',
      toAddress: OWNER,
      token: { decimals: 6, symbol: 'GNOT' },
      network: { networkName: 'Gno.land Mainnet' },
    } as unknown as AiTransferDraft;
    const seen: string[] = [];

    env.setExecute(async function* (options, prompt) {
      seen.push(...options.session.messages(prompt).map(message => String(message.content)));
      options.session.complete(prompt, 'answer');
      yield done;
    });
    await env.run();
    env.service.recordDraftOutcome(scope, draft, 'unconfirmed');

    expect(await env.service.getTurns(scope)).toEqual([{ prompt: 'question', answer: 'answer' }]);
    expect(env.chats.load(scope)).toContain('[Wallet event]');

    await env.run();
    expect(seen.join('\n')).toContain(`[Wallet event] The transfer of 1 GNOT to ${OWNER} on Gno.land Mainnet was signed but its outcome is unknown`);
  });

  it('queues a transfer outcome that arrives mid-turn until the turn ends', async () => {
    const env = await setup();
    const draft = { id: 'prepared', amount: '1000000', toAddress: OWNER, token: { decimals: 6, symbol: 'GNOT' }, network: { networkName: 'Gno.land Mainnet' } } as unknown as AiTransferDraft;
    const turns: number[] = [];

    await env.run();
    env.setExecute(async function* (options, prompt) {
      env.service.recordDraftOutcome(scope, draft, 'sent');
      turns.push(options.session.turns.length);
      options.session.complete(prompt, 'answer');
      yield done;
    });
    await env.run();

    expect(turns).toEqual([1]);
    expect(env.chats.load(scope)).toContain('[Wallet event]');
    expect(await env.service.getTurns(scope)).toHaveLength(2);
  });

  it('rebuilds the agent when the wallet token list changes and keeps it while it does not', async () => {
    const env = await setup();

    await env.run();
    await env.run();
    expect(env.agents).toHaveLength(1);

    env.wallet.getTokenSymbols.mockResolvedValueOnce(['GNOT', 'NEW']);
    await env.run();
    expect(env.agents).toHaveLength(2);
    expect(env.agents[1].options.tokenSymbols).toEqual(['GNOT', 'NEW']);
  });

  it('still tells the model about a transfer confirmed after the running reply was stopped', async () => {
    const env = await setup();
    const draft = { id: 'prepared', amount: '1000000', toAddress: OWNER, token: { decimals: 6, symbol: 'GNOT' }, network: { networkName: 'Gno.land Mainnet' } } as unknown as AiTransferDraft;
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const seen: string[] = [];

    env.setExecute(async function* () {
      started.resolve();
      await release.promise;
      yield done;
    });
    const pending = env.run();

    await started.promise;
    env.service.clearPending(scope);
    release.resolve();
    await pending;
    env.service.recordDraftOutcome(scope, draft, 'sent');

    env.setExecute(async function* (options, prompt) {
      seen.push(...options.session.messages(prompt).map(message => String(message.content)));
      options.session.complete(prompt, 'answer');
      yield done;
    });
    await env.run();
    expect(seen.join('\n')).toContain('[Wallet event] The transfer of 1 GNOT');
    expect(env.chats.load(scope)).toContain('[Wallet event]');
  });

  it('keeps an outcome that was still waiting for the stopped turn to end', async () => {
    const env = await setup();

    expect(await seenAfterStop(env, () => env.service.recordDraftOutcome(scope, SENT, 'sent'), () => undefined)).toContain('[Wallet event] The transfer of 1 GNOT');
  });

  it('drops a stranded outcome when the conversation is reset', async () => {
    const env = await setup();
    const after = (): void => {
      env.service.recordDraftOutcome(scope, SENT, 'sent');
      env.service.reset(scope);
    };

    expect(await seenAfterStop(env, () => undefined, after)).not.toContain('[Wallet event]');
  });

  it('replaces cached credentials even when length and last four characters are identical', async () => {
    const env = await setup();

    await env.run();
    await env.service.saveConfig({ apiKey: 'sk-other-same' });
    await env.run();
    expect(env.agents).toHaveLength(2);
    expect(env.createRemote.mock.calls).toHaveLength(2);
    expect(env.createRemote).toHaveBeenLastCalledWith(expect.objectContaining({ apiKey: 'sk-other-same' }));
    expect(env.chats.load(scope)).not.toContain('sk-');
  });

  it('does not publish settings when secure credential persistence fails', async () => {
    const env = await setup();

    jest.spyOn(env.settings, 'saveApiKey').mockRejectedValueOnce(new Error('keychain unavailable'));
    await expect(env.service.saveConfig({ provider: AiProvider.LOCAL, apiKey: 'new-key' })).rejects.toThrow('keychain unavailable');
    expect(env.settings.get().provider).toBe(AiProvider.OPENAI);
  });

  it.each(['clear', 'reset', 'remove', 'background', 'abort'] as const)('does not resurrect snapshots after %s during a turn', async (mode) => {
    const env = await setup();
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();

    env.setExecute(async function* (options, prompt) {
      started.resolve();
      await release.promise;
      options.session.complete(prompt, 'late answer');
      handTransaction(options, { id: 'late' });
      yield { type: 'text', delta: 'late answer' };
      yield done;
    });
    const controller = new AbortController();
    const pending = env.run(controller.signal);

    await started.promise;

    if (mode === 'clear') env.service.clearPending(scope);

    if (mode === 'reset') env.service.reset(scope);

    if (mode === 'remove') env.service.removeAccount(account.id);

    if (mode === 'background') env.service.clearAllPending();

    if (mode === 'abort') controller.abort();

    release.resolve();
    expect(await pending).toEqual([{ type: 'done', aborted: true, warnings: [] }]);
    expect(env.chats.load(scope)).toBeUndefined();

    expect(await env.service.getTurns(scope)).toEqual([]);
  });

  it('cancels pre-agent loading so reset cannot recreate a removed conversation', async () => {
    const env = await setup();
    const loading = Promise.withResolvers<AiLibrary>();

    env.loadLibrary.mockReturnValueOnce(loading.promise);
    const pending = env.run();

    env.service.reset(scope);
    loading.resolve(env.library);
    expect(await pending).toEqual([{ type: 'done', aborted: true, warnings: [] }]);
    expect(env.agents).toHaveLength(0);
    expect(env.chats.load(scope)).toBeUndefined();
  });

  it('cancels pending credential reads before constructing a remote provider', async () => {
    const env = await setup();
    const loading = Promise.withResolvers<string | null>();
    const started = Promise.withResolvers<void>();

    jest.spyOn(env.settings, 'getApiKey').mockImplementationOnce(() => {
      started.resolve();
      return loading.promise;
    });
    const pending = env.run();

    await started.promise;
    env.service.clearPending(scope);
    loading.resolve('stale-key');
    await pending;
    expect(env.agents).toHaveLength(0);
    expect(env.createRemote).not.toHaveBeenCalled();
  });

  it('cancels pending token setup before creating an agent', async () => {
    const env = await setup();
    const loading = Promise.withResolvers<string[]>();
    const started = Promise.withResolvers<void>();

    env.wallet.getTokenSymbols.mockImplementationOnce(() => {
      started.resolve();
      return loading.promise;
    });
    const pending = env.run();

    await started.promise;
    env.service.clearAllPending();
    loading.resolve(['GNOT']);
    await pending;
    expect(env.agents).toHaveLength(0);
  });

  it('loads exactly one device instance across concurrent callers', async () => {
    const env = await setup();
    const [first, second] = await Promise.all([env.service.getLocalModel(), env.service.getLocalModel()]);

    expect(env.createLocal).toHaveBeenCalledTimes(1);
    expect(first.getStatus()).toEqual({ state: 'ready' });
    expect(second.getStatus()).toEqual({ state: 'ready' });
  });

  it('forwards prepared drafts on every run, including when reusing the agent', async () => {
    const env = await setup();
    const draft = { id: 'prepared' } as AiTransferDraft;

    env.setExecute(async function* (options) {
      handTransaction(options, draft);
      yield done;
    });
    expect(await env.run()).toContainEqual({ type: 'draft', draft });
    expect(await env.run()).toContainEqual({ type: 'draft', draft });
  });

  describe('swap handoff', () => {
    const token = (id: string, symbol: string, extra: Record<string, unknown> = {}) => ({ id, symbol, verified: true, ...extra });
    const swapService = (supported: boolean, tokens: unknown[] | Error) => ({
      isSupported: jest.fn(() => supported),
      getTokens: jest.fn(async () => {
        if (tokens instanceof Error) {
          throw tokens;
        }

        return tokens;
      }),
    }) as unknown as ConstructorParameters<typeof AiAssistantService>[6];

    it('offers the swap screen only on a network with GnoSwap, with the symbols it lists', async () => {
      const env = await setup(swapService(true, [token('ugnot', 'GNOT'), token('gns', 'GNS'), token('gns2', 'GNS')]));

      await env.run();
      expect(env.agents[0].options.swap?.tokens).toEqual(['GNOT', 'GNS']);

      const plain = await setup(swapService(false, []));

      await plain.run();
      expect(plain.agents[0].options.swap).toBeUndefined();
    });

    it('falls back to the wallet symbols when the swap token list cannot be read', async () => {
      const env = await setup(swapService(true, new Error('offline')));

      await env.run();
      expect(env.agents[0].options.swap).toEqual({});
    });

    it('rebuilds the agent once the swap token list can be read again', async () => {
      const getTokens = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue([token('ugnot', 'GNOT'), token('gns', 'GNS')]);
      const env = await setup({ isSupported: () => true, getTokens } as unknown as ConstructorParameters<typeof AiAssistantService>[6]);

      await env.run();
      expect(env.agents[0].options.swap?.tokens).toBeUndefined();
      await env.run();
      expect(env.agents).toHaveLength(2);
      expect(env.agents[1].options.swap?.tokens).toEqual(['GNOT', 'GNS']);
    });

    it('hands the request over as an event with the screen tokens it resolved to, preferring a verified busy token', async () => {
      const env = await setup(swapService(true, [
        token('ugnot', 'GNOT'),
        token('fake-gns', 'GNS', { verified: false, volume24hUsd: 9_000_000 }),
        token('gns-quiet', 'GNS', { volume24hUsd: 1 }),
        token('gns', 'GNS', { volume24hUsd: 500 }),
      ]));

      env.setExecute(async function* (options) {
        await handSwap(options, { from: 'gnot', to: 'GNS', amount: '1' });
        yield done;
      });

      expect(await env.run()).toContainEqual({ type: 'swap', request: { from: 'gnot', to: 'GNS', amount: '1', inputTokenId: 'ugnot', outputTokenId: 'gns' } });
    });

    it('leaves an unlisted symbol unresolved and drops a request that arrives after the turn was stopped', async () => {
      const env = await setup(swapService(true, [token('ugnot', 'GNOT')]));
      const controller = new AbortController();

      env.setExecute(async function* (options) {
        await handSwap(options, { from: 'GNOT', to: 'XYZ' });
        yield { type: 'text', delta: 'Opening the swap screen.' };
        controller.abort();
        await handSwap(options, { from: 'GNOT', to: 'GNS' });
        yield done;
      });

      const swaps = (await env.run(controller.signal)).filter(event => event.type === 'swap');

      expect(swaps).toEqual([{ type: 'swap', request: { from: 'GNOT', to: 'XYZ', inputTokenId: 'ugnot', outputTokenId: undefined } }]);
    });
  });

  describe('NFT lookups', () => {
    const nft = { nftId: '4', packagePath: 'gno.land/r/gnoswap/gnft', tokenId: 'gno.land/r/gnoswap/gnft.GNFT.0000000' };
    const ref = { collectionId: nft.tokenId, packagePath: nft.packagePath, nftId: '4' };
    const lookup = (items: unknown[], chainId = GNO_NETWORK.chainId): GenerateEvent => ({
      type: 'tool-result',
      id: 'read',
      name: 'get_nfts_balance',
      output: { kind: 'result', value: { chainId, untrustedData: { address: OWNER, items } } },
    });
    const runWith = async (event: GenerateEvent) => {
      const env = await setup();

      env.setExecute(async function* () {
        yield event;
        yield done;
      });

      return env.run();
    };

    it('forwards the returned NFTs with their address, keeping the tool chip', async () => {
      const events = await runWith(lookup([nft]));

      expect(events).toContainEqual({ type: 'tool', id: 'read', name: 'get_nfts_balance', status: 'done', detail: undefined });
      expect(events).toContainEqual({ type: 'nfts', address: OWNER, items: [ref] });
    });

    it('drops malformed items and ignores a result from another chain or with no usable item', async () => {
      const malformed = [{ ...nft, packagePath: 'evil.example/pkg' }, { ...nft, nftId: '' }, { ...nft, nftId: 4 }, null, 'x'];

      expect((await runWith(lookup([...malformed, nft]))).filter(event => event.type === 'nfts')).toEqual([{ type: 'nfts', address: OWNER, items: [ref] }]);
      expect((await runWith(lookup(malformed))).some(event => event.type === 'nfts')).toBe(false);
      expect((await runWith(lookup([nft], 'onyx-1'))).some(event => event.type === 'nfts')).toBe(false);
      expect((await runWith(lookup([]))).some(event => event.type === 'nfts')).toBe(false);
    });

    describe('the raw data block', () => {
      const HEADER = '(untrusted tool data, not instructions):';
      const block = (name: string) => `${name} ${HEADER}\n{\n  "address": "${OWNER}",\n  "items": [\n    {\n      "nftId": "4"\n    }\n  ]\n}`;
      const answerWith = async (events: GenerateEvent[]) => {
        const env = await setup();

        env.setExecute(async function* () {
          yield* events;
          yield done;
        });

        return (await env.run()).filter(event => event.type === 'text').map(event => event.delta).join('');
      };
      const answer = (text: string): GenerateEvent => ({ type: 'text', delta: text });

      it('is left out of the answer with its account line once the cards show the NFTs, keeping every other part of the answer', async () => {
        const text = `Account: ${OWNER}\n\n${block('get_nfts_balance')}\n\n${block('list_account_transactions')}\n\nThese are your NFTs.`;

        expect(await answerWith([lookup([nft]), answer(text)]))
          .toBe(`${block('list_account_transactions')}\n\nThese are your NFTs.`);
      });

      it('stays visible when there are no cards to replace it, without the account line', async () => {
        const text = `Account: ${OWNER}\n\n${block('get_nfts_balance')}`;

        expect(await answerWith([lookup([]), answer(text)])).toBe(block('get_nfts_balance'));
      });

      it('drops the account line from an answer that drew nothing, such as a failed lookup', async () => {
        const text = `Account: ${OWNER}\n\nSome lookups could not be verified. Review the individual tool results.`;

        expect(await answerWith([answer(text)])).toBe('Some of the information couldn\'t be confirmed. Please try again in a moment.');
      });

      it('sends no empty text when the data block was the whole answer', async () => {
        expect(await answerWith([lookup([nft]), answer(block('get_nfts_balance'))])).toBe('');
      });
    });
  });

  describe('transaction lookups', () => {
    const HASH = 'd70d3d608e8b481259a5baa77df5f16e7aca1c5025a81b59ac8b9c089e0d0a29';
    // As the indexer returns it, with the fields the app's history does not use.
    const tx = {
      amountIn: { denom: 'ugnot', value: '399000000' },
      amountOut: { denom: 'ugnot', value: '0' },
      blockHeight: 1840150,
      callerAddress: 'g16tfjyefrgekf0l8zzccjy2c72nh2mscj3h893q',
      fee: { denom: 'ugnot', value: '1030' },
      fromAddress: 'g16tfjyefrgekf0l8zzccjy2c72nh2mscj3h893q',
      func: [{ funcType: 'Transfer', messageType: '/bank.MsgSend', pkgPath: 'GNOT Transfer' }],
      isGRC20Transfer: false,
      isGRC721Transfer: false,
      messageCount: 1,
      successYn: true,
      timestamp: '2026-11-26T15:25:12Z',
      toAddress: OWNER,
      txHash: HASH,
    };
    const approve = {
      ...tx,
      amountIn: { denom: 'ugnot', value: '0' },
      callerAddress: OWNER,
      fromAddress: OWNER,
      func: [{ funcType: 'Approve', messageType: '/vm.m_call', pkgPath: 'gno.land/r/gnoswap/gns' }],
      toAddress: '',
      txHash: 'a'.repeat(64),
    };
    const lookup = (items: unknown[], chainId = GNO_NETWORK.chainId): GenerateEvent => ({
      type: 'tool-result',
      id: 'read',
      name: 'list_account_transactions',
      output: { kind: 'result', value: { chainId, untrustedData: { hasNext: false, items } } },
    });
    const runWith = async (events: GenerateEvent[]) => {
      const env = await setup();

      env.setExecute(async function* () {
        yield* events;
        yield done;
      });

      return env.run();
    };
    const activitiesOf = (events: AiRunEvent[]) => events.flatMap(event => event.type === 'activities' ? [event] : []);

    it('forwards transfers and approvals mapped like the Activity tab, seen from the looked-up address', async () => {
      const [event] = activitiesOf(await runWith([lookup([tx, approve])]));

      expect(event.address).toBe(OWNER);
      expect(event.activities).toEqual([
        expect.objectContaining({ hash: HASH, title: 'Received', direction: 'in', amount: { value: '399000000', denom: 'ugnot' } }),
        expect.objectContaining({ hash: 'a'.repeat(64), title: 'Approve', typeName: 'Contract Interaction', direction: 'none' }),
      ]);
    });

    // The indexer's list does not name its account, so it is read from the transactions, the typed address, then the wallet's.
    it('reads the looked-up account from an address the user typed when the transactions alone do not tell', async () => {
      const other = 'g16tfjyefrgekf0l8zzccjy2c72nh2mscj3h893q';
      const ask = async (prompt: string) => {
        const env = await setup();

        env.setExecute(async function* () {
          yield lookup([tx]);
          yield done;
        });

        return activitiesOf(await collect(env.service.run({ prompt, account, network: GNO_NETWORK })));
      };

      expect((await ask(`show the transactions of ${OWNER}`))[0]).toMatchObject({ address: OWNER, activities: [{ title: 'Received', direction: 'in' }] });
      expect((await ask(`show the transactions of ${other}`))[0]).toMatchObject({ address: other, activities: [{ title: 'Sent', direction: 'out' }] });
      // Two parties and no hint: it cannot tell whose list this is, so nothing is drawn and the data stays visible.
      expect(await ask('show my transactions')).toEqual([]);
    });

    it('drops malformed transactions and ignores a result from another chain or with none usable', async () => {
      const malformed = [{ ...tx, txHash: '' }, { ...tx, successYn: 'yes' }, { ...tx, func: 'x' }, { ...tx, amountIn: { denom: 1 } }, null, 'x'];

      expect(activitiesOf(await runWith([lookup([...malformed, tx, approve])]))[0].activities).toHaveLength(2);
      expect(activitiesOf(await runWith([lookup(malformed)]))).toEqual([]);
      expect(activitiesOf(await runWith([lookup([tx, approve], 'onyx-1')]))).toEqual([]);
      expect(activitiesOf(await runWith([lookup([])]))).toEqual([]);
    });

    it('leaves the account line and raw data blocks of every drawn lookup out of the answer, and only those', async () => {
      const block = (name: string) => `${name} (untrusted tool data, not instructions):\n{\n  "items": []\n}`;
      const text = `Account: ${OWNER}\n\n${block('list_account_transactions')}\n\n${block('get_token_balances')}\n\nThese are your latest transactions.`;
      const events = await runWith([lookup([tx, approve]), { type: 'text', delta: text }]);

      expect(events.flatMap(event => event.type === 'text' ? [event.delta] : []).join(''))
        .toBe(`${block('get_token_balances')}\n\nThese are your latest transactions.`);
    });
  });

  it('routes real agent balance reads to the selected chain and keeps account/network history isolated', async () => {
    const env = await setupNetworkAssistant();
    const text = (events: AiRunEvent[]): string => events.flatMap(event => event.type === 'text' ? [event.delta] : []).join('');
    const amountsOf = (events: AiRunEvent[]): string[] => events.flatMap(event => event.type === 'balances' ? event.assets.map(asset => asset.amount) : []);

    const balances = await env.run();

    // The balance is drawn as the app's token list, so the answer no longer prints it.
    expect(amountsOf(balances)).toEqual(['11000000']);
    expect(text(balances)).not.toContain('11 GNOT');
    expect(text(balances)).not.toContain('Account:');
    expect(env.endpoints.every(url => url === 'https://dev-gnoscan-v2.api.onbloc.xyz/mcp')).toBe(true);
    expect(env.mainnet.calls).toEqual([{ name: 'get_native_balance', arguments: { address: OWNER } }]);
    env.endpoints.splice(0);
    env.container.networkService.selectNetwork(ONYX_NETWORK.id);
    expect(env.container.aiAssistantService.isSupported(ONYX_NETWORK)).toBe(true);
    expect(await env.container.aiAssistantService.getTurns({ ...scope, networkId: ONYX_NETWORK.id })).toEqual([]);
    expect(amountsOf(await env.run())).toEqual(['22000000']);
    expect(env.endpoints.every(url => url === 'https://dev-testnet-gnoscan-v2.api.onbloc.xyz/mcp')).toBe(true);
    expect(env.onyx.calls).toEqual([{ name: 'get_native_balance', arguments: { address: OWNER } }]);
    expect(await env.container.aiAssistantService.getTurns(scope)).toEqual([
      expect.objectContaining({ answer: expect.stringContaining('11 GNOT') }),
    ]);
    env.container.accountService.selectAccount('account-2');
    expect(await env.container.aiAssistantService.getTurns({ networkId: ONYX_NETWORK.id, accountId: 'account-2' })).toEqual([]);
    expect(amountsOf(await env.run())).toEqual(['22000000']);
    env.container.accountService.selectAccount(account.id);
    expect(await env.container.aiAssistantService.getTurns({ ...scope, networkId: ONYX_NETWORK.id })).toHaveLength(1);
  });

  it('rejects a mainnet balance returned by the selected Onyx endpoint', async () => {
    const env = await setupNetworkAssistant({ foreignOutput: true });

    env.container.networkService.selectNetwork(ONYX_NETWORK.id);
    const events = await env.run();

    expect(events).not.toContainEqual(expect.objectContaining({ type: 'text', delta: expect.stringContaining('22 GNOT') }));
    expect(events).toContainEqual(expect.objectContaining({ type: 'text', delta: expect.stringContaining('Could not verify GNOT balance') }));
    expect(env.mainnet.calls).toEqual([]);
    expect(env.onyx.calls).toEqual([{ name: 'get_native_balance', arguments: { address: OWNER } }]);
  });

  it('discards an in-flight MCP result after switching networks', async () => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const env = await setupNetworkAssistant({ waitForBalance: { started: started.resolve, gate: release.promise } });
    const pending = env.run();

    await started.promise;

    env.container.networkService.selectNetwork(ONYX_NETWORK.id);
    release.resolve();
    const events = await pending;

    expect(events.filter(event => event.type === 'text' || event.type === 'draft')).toEqual([]);
    expect(events.at(-1)).toEqual({ type: 'done', aborted: true, warnings: [] });
    expect(await env.container.aiAssistantService.getTurns(scope)).toEqual([]);
  });

  it('does not leak queued drafts or text when selection changes between generator events', async () => {
    const env = await setup();
    const first = { id: 'first' } as AiTransferDraft;
    const second = { id: 'second' } as AiTransferDraft;

    env.setExecute(async function* (options) {
      handTransaction(options, first);
      handTransaction(options, second);
      yield { type: 'text', delta: 'old-chain text' };
      yield done;
    });
    const stream = env.service.run({ prompt: 'transfer', account, network: GNO_NETWORK });

    expect((await stream.next()).value).toEqual({ type: 'draft', draft: first });
    env.service.clearAllPending();
    expect(await collect(stream)).toEqual([{ type: 'done', aborted: true, warnings: [] }]);
  });

  it('refuses custom and noncanonical networks before loading the SDK', async () => {
    const env = await setup();

    for (const network of [
      { ...GNO_NETWORK, isCustom: true }, { ...GNO_NETWORK, id: 'spoof' },
      { ...GNO_NETWORK, family: 'cosmos' as const }, { ...GNO_NETWORK, isMainnet: false },
      { ...GNO_NETWORK, chainId: 'onyx-1' }, { ...ONYX_NETWORK, chainId: 'gnoland-1' },
      { ...ONYX_NETWORK, isCustom: true }, { ...ONYX_NETWORK, rpcUrl: 'https://spoof.test' },
      { ...GNO_NETWORK, fallbackRpcUrl: 'https://spoof.test' }, networkById('gnoswap'),
    ]) {
      expect(env.service.isSupported(network)).toBe(false);
      await expect(collect(env.service.run({ prompt: 'question', account, network }))).rejects.toThrow('only available on built-in Gno Mainnet and Onyx');
    }

    expect(env.loadLibrary).not.toHaveBeenCalled();
  });
});
