import type { ActionHandler, AgentAction, AIAgent, BalanceResult, GenerateEvent as AgentEvent, SwapOptions, SwapRequest, WalletOperationOptions } from 'adena-ai-llm-poc';
import type { ChatSession, LLM } from 'adena-ai-llm-poc/llm';
import type { LLMOnDevice } from 'adena-ai-llm-poc/llm/device';

import { getAiNetworkConfig } from '../config/ai';
import { toErrorMessage } from '../core/error-message';
import { AppError, AppErrorCode } from '../core/errors';
import { Account, isWatchAccount } from '../domain/account';
import {
  AiChatTurn,
  AiConfig,
  AiConfigInput,
  AiDraft,
  AiDraftOutcome,
  AiLocalModel,
  AiLocalModelStatus,
  AiRunEvent,
  AiSwapRequest,
} from '../domain/ai';
import { Network } from '../domain/network';
import { SwapToken } from '../domain/swap';
import { AiLibrary, AiLibraryLoader, loadAiLibrary } from '../infrastructure/ai/ai-library';
import { streamingFetch } from '../infrastructure/ai/streaming-fetch';
import { isKorean, polishAnswer, polishWarning } from '../presenters/ai-answer.presenter';
import { AiChatRepository, AiChatScope } from '../repositories/ai-chat.repository';
import { AiProvider, AiSettingsRepository } from '../repositories/ai-settings.repository';
import { formatTokenAmount } from '../utils/amount';
import { AccountService } from './account.service';
import { addressesIn, toLookupEvent, withoutAccountLine, withoutLookupData } from './ai-lookup-events';
import { AiWalletService } from './ai-wallet.service';
import type { SwapService } from './swap.service';
import { AccountScopedData } from './wallet.service';

const TURN_TIMEOUT_MS = 5 * 60_000;

// Same as the adena-ai playground. Unset, a reasoning model runs at its default effort, which is slow and
// spends the output budget on reasoning; wallet answers are grounded in tool results and need none.
const GENERATION = { temperature: 0.2, maxOutputTokens: 512, reasoning: 'none' } as const;

// Outcomes of prepared transfers enter the model's history as synthetic turns, hidden from the transcript.
const WALLET_EVENT_PREFIX = '[Wallet event] ';
const WALLET_EVENT_ACK = 'Noted.';

const OUTCOME_TEXT: Record<AiDraftOutcome, string> = {
  sent: 'was sent and confirmed',
  submitted: 'was broadcast; confirmation is still pending',
  unconfirmed: 'was signed but its outcome is unknown; the user was told to check Activity',
  dismissed: 'was declined by the user and not sent',
};

const describeOutcome = (draft: AiDraft, outcome: AiDraftOutcome): string => {
  if (draft.kind === 'realm-call') {
    return `The call to ${draft.func} of ${draft.pkgPath} on ${draft.network.networkName} ${OUTCOME_TEXT[outcome]}.`;
  }

  const amount = `${formatTokenAmount(draft.amount, draft.token.decimals)} ${draft.token.symbol}`;

  if (draft.kind === 'approval') {
    return `The approval of ${amount} for spender ${draft.spenderAddress} on ${draft.network.networkName} ${OUTCOME_TEXT[outcome]}.`;
  }

  return `The transfer of ${amount} to ${draft.toAddress} on ${draft.network.networkName} ${OUTCOME_TEXT[outcome]}.`;
};

// A conversation and the agent continuing it. The agent is rebuilt when the model, key or token lists change.
interface Conversation {
  session: ChatSession;
  agent?: AIAgent;
  llm?: LLM;
  // The token lists the agent was built with.
  context?: string;
  // Drafts the running turn prepared, drained into the event stream in order.
  drafts: AiDraft[];
  // Swaps the running turn handed to the swap screen, drained the same way.
  swaps: AiSwapRequest[];
  // Wallet outcomes waiting to join the session once no turn is running.
  notes: string[];
  active?: ActiveRun;
}

// The swap screen's token for a symbol: a verified one first, then the busiest, since symbols are not unique.
const swapTokenId = (tokens: SwapToken[], symbol: string): string | undefined => tokens
  .filter(token => token.symbol.toLowerCase() === symbol.toLowerCase())
  .sort((a, b) => Number(b.verified) - Number(a.verified) || (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0))[0]?.id;

const toSwapRequest = ({ from, to, amount }: SwapRequest, tokens: SwapToken[]): AiSwapRequest => ({
  from,
  to,
  ...(amount !== undefined && { amount }),
  inputTokenId: swapTokenId(tokens, from),
  outputTokenId: swapTokenId(tokens, to),
});

// The agent holds the wallet's and the swap screen's symbols as plain arrays, so a changed list needs a new agent.
// `undefined` swap tokens: no GnoSwap on the network; `null`: the list could not be read.
const agentContext = (tokenSymbols: string[], swapTokens: SwapToken[] | null | undefined): string => {
  const swap = swapTokens === undefined || swapTokens === null
    ? String(swapTokens)
    : [...new Set(swapTokens.map(token => token.symbol))].sort();

  return JSON.stringify([[...tokenSymbols].sort(), swap]);
};

const scopeKey = ({ networkId, accountId }: AiChatScope): string => JSON.stringify([networkId, accountId]);

interface ActiveRun {
  accountId: string;
  controller: AbortController;
}

// Reads the selected supported Gno network and prepares transfers for user review.
export class AiAssistantService implements AccountScopedData {
  private readonly conversations = new Map<string, Conversation>();
  private localModel: Promise<LLMOnDevice> | undefined;
  private readonly activeRuns = new Map<string, ActiveRun>();
  private readonly removedAccounts = new Set<string>();
  private readonly revisions = new Map<string, number>();
  // Wallet outcomes of a conversation that was dropped before they reached the model, by scope.
  private readonly strandedNotes = new Map<string, string[]>();
  private llmCache?: { model: string; apiKey: string; llm: LLM };

  constructor(
    private readonly settings: AiSettingsRepository,
    private readonly chats: AiChatRepository,
    private readonly wallet: AiWalletService,
    private readonly accountService: AccountService,
    private readonly loadLibrary: AiLibraryLoader = loadAiLibrary,
    private readonly fetchImpl: typeof fetch = streamingFetch,
    private readonly swapService?: Pick<SwapService, 'isSupported' | 'getTokens'>,
  ) {}

  isSupported(network: Network): boolean {
    return getAiNetworkConfig(network) !== undefined;
  }

  async getConfig(): Promise<AiConfig> {
    const { provider, model } = this.settings.get();
    const library = await this.loadLibrary();
    const models = library.remote.OPENAI_MODELS
      .filter(item => item.status === 'active' && item.access === 'public')
      .map(item => ({ id: item.id, name: item.name }));

    return { provider, model, hasApiKey: Boolean(await this.settings.getApiKey()), models };
  }

  async saveConfig(input: AiConfigInput): Promise<void> {
    const current = this.settings.get();
    const model = input.model?.trim() || current.model;

    if (model !== current.model) {
      // Refuses models the agent cannot run on (no streaming, tools or structured output).
      try {
        (await this.loadLibrary()).remote.resolveOpenAIModel(model);
      }
      catch (error) {
        throw new AppError(AppErrorCode.INVALID_REQUEST, toErrorMessage(error), { cause: error });
      }
    }

    if (input.apiKey !== undefined && input.apiKey !== null && input.apiKey.trim() === '') {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'Enter an API key');
    }

    // Do not publish new preferences if writing the credential fails.

    if (input.apiKey !== undefined) {
      await this.settings.saveApiKey(input.apiKey === null ? null : input.apiKey.trim());
    }

    this.settings.save({ provider: input.provider ?? current.provider, model });
    this.clearAllPending();
    this.llmCache = undefined;
    this.conversations.forEach((conversation) => {
      conversation.agent = undefined;
      conversation.llm = undefined;
    });
  }

  async getLocalModel(): Promise<AiLocalModel> {
    const model = await this.ensureLocalModel();

    return {
      getStatus: (): AiLocalModelStatus => {
        const status = model.status;

        switch (status.state) {
          case 'downloading':
            return { state: 'downloading', percentage: status.percentage };
          case 'error':
            return { state: 'error', message: status.message };
          default:
            return { state: status.state };
        }
      },
      subscribe: model.subscribe,
      load: () => model.load(),
      unload: () => model.unload(),
      remove: () => model.remove(),
    };
  }

  // The retained turns of a conversation, oldest first.
  async getTurns(scope: AiChatScope): Promise<AiChatTurn[]> {
    const revision = this.revisions.get(scopeKey(scope));
    const library = await this.loadLibrary();

    if (this.removedAccounts.has(scope.accountId) || revision !== this.revisions.get(scopeKey(scope))) {
      return [];
    }

    return this.conversationFor(scope, library).session.turns
      .filter(turn => !turn.prompt.startsWith(WALLET_EVENT_PREFIX))
      .map(turn => ({ prompt: turn.prompt, answer: turn.answer }));
  }

  async* run(input: { prompt: string; account: Account; network: Network; signal?: AbortSignal }): AsyncGenerator<AiRunEvent> {
    const { prompt, account, network, signal } = input;

    if (!getAiNetworkConfig(network)) {
      throw new AppError(AppErrorCode.UNSUPPORTED_NETWORK, 'The assistant is only available on built-in Gno Mainnet and Onyx');
    }

    const scope = { networkId: network.id, accountId: account.id };
    const key = scopeKey(scope);

    if (this.activeRuns.has(key)) {
      this.clearPending(scope);
    }

    const active: ActiveRun = { accountId: account.id, controller: new AbortController() };
    const onAbort = (): void => {
      active.controller.abort();

      if (this.activeRuns.get(key) === active) {
        this.clearPending(scope);
      }
    };

    this.activeRuns.set(key, active);
    signal?.addEventListener('abort', onAbort, { once: true });

    if (signal?.aborted || this.removedAccounts.has(account.id)) {
      onAbort();
    }

    const isCurrent = (): boolean => !active.controller.signal.aborted && this.activeRuns.get(key) === active;
    let conversation: Conversation | undefined;
    let completed = false;
    const drawn = new Set<string>();
    const hiddenTexts: string[] = [];
    // The fixed replies of the agent are reworded in the language the user wrote in.
    const korean = isKorean(prompt);
    // A view-only account has no key, so nothing may be prepared for it to sign.
    const canSign = !isWatchAccount(account);
    const summaries = new Map<string, string[]>();

    try {
      if (!isCurrent()) {
        yield { type: 'done', aborted: true, warnings: [] };
        return;
      }

      const library = await this.loadLibrary();

      if (!isCurrent()) {
        yield { type: 'done', aborted: true, warnings: [] };
        return;
      }

      conversation = this.conversationFor(scope, library);
      conversation.active = active;
      this.flushNotes(conversation);
      const agent = await this.agentFor(conversation, library, account, network, isCurrent);

      if (!isCurrent()) {
        yield { type: 'done', aborted: true, warnings: [] };
        return;
      }

      const address = this.accountService.getAddress(account, network);
      // Lookups that do not name their account are read as the address the user typed, else the wallet's own.
      const hints = [...addressesIn(prompt), address];
      // formatBalance validates its input itself, so the cast only names the type it then checks.
      const formatBalance = (result: unknown): string => library.agent.formatBalance(result as BalanceResult);

      for await (const event of agent.run({ prompt, ...GENERATION }, { account: address, signal: active.controller.signal, allowTransactionPreparation: canSign, allowRealmCalls: canSign })) {
        if (!isCurrent()) {
          break;
        }

        yield* this.drainHandoffs(conversation, isCurrent);

        if (!isCurrent()) {
          break;
        }

        const mapped = this.mapEvent(event);

        if (mapped) {
          if (mapped.type === 'done') {
            completed = !mapped.aborted;
          }

          // What the chat draws as the app does (NFT cards, transactions, balances) is left out of the answer's raw data.
          const shown = mapped.type === 'text'
            ? { ...mapped, delta: polishAnswer(withoutLookupData(withoutAccountLine(mapped.delta), drawn, hiddenTexts, summaries), korean) }
            : mapped.type === 'done' ? { ...mapped, warnings: mapped.warnings.map(warning => polishWarning(warning, korean)) } : mapped;

          if (shown.type !== 'text' || shown.delta) {
            yield shown;
          }
        }

        const lookup = toLookupEvent(event, network.chainId, { hints, prompt, formatBalance });

        if (lookup) {
          drawn.add(lookup.tool);

          if (lookup.hidden) {
            hiddenTexts.push(...lookup.hidden);
          }

          if (lookup.summary) {
            summaries.set(lookup.tool, [...(summaries.get(lookup.tool) ?? []), lookup.summary]);
          }

          if (lookup.event) {
            yield lookup.event;
          }
        }
      }

      if (!isCurrent()) {
        yield { type: 'done', aborted: true, warnings: [] };
      }
      else {
        yield* this.drainHandoffs(conversation, isCurrent);
      }
    }
    catch (error) {
      if (!isCurrent()) {
        yield { type: 'done', aborted: true, warnings: [] };
      }
      else {
        yield { type: 'error', message: toErrorMessage(error) };
      }
    }
    finally {
      signal?.removeEventListener('abort', onAbort);
      let snapshot: string | undefined;

      if (isCurrent() && completed && conversation && this.conversations.get(key) === conversation) {
        this.flushNotes(conversation);
        snapshot = conversation.session.serialize();
      }

      if (conversation?.active === active) {
        if (!completed) {
          conversation.agent?.clearPending();
        }

        conversation.drafts.splice(0);
        conversation.active = undefined;
      }

      active.controller.abort();

      if (this.activeRuns.get(key) === active) {
        this.activeRuns.delete(key);
      }

      if (snapshot !== undefined) {
        this.chats.save(scope, snapshot);
      }
    }
  }

  // Backgrounding or a lock must not leave a half-answered question that could be confirmed later.
  clearPending(scope: AiChatScope): void {
    const key = scopeKey(scope);

    this.revisions.set(key, (this.revisions.get(key) ?? 0) + 1);
    const active = this.activeRuns.get(key);

    active?.controller.abort();
    this.activeRuns.delete(key);
    const conversation = this.conversations.get(key);

    conversation?.agent?.clearPending();
    conversation?.drafts.splice(0);

    // A canceled provider may finish late; never reuse its mutable session. Outcomes it had not taken yet wait for the next one.
    if (active) {
      if (conversation?.notes.length) {
        this.strand(key, conversation.notes);
      }

      this.conversations.delete(key);
    }
  }

  clearAllPending(): void {
    for (const key of this.activeRuns.keys()) {
      const [networkId, accountId] = JSON.parse(key) as [string, string];

      this.clearPending({ networkId, accountId });
    }

    this.conversations.forEach((conversation) => {
      conversation.agent?.clearPending();
      conversation.drafts.splice(0);
    });
  }

  // Tells the model what became of a draft it prepared, so a later "did it go through?" is answered from fact.
  recordDraftOutcome(scope: AiChatScope, draft: AiDraft, outcome: AiDraftOutcome): void {
    const key = scopeKey(scope);
    const note = `${WALLET_EVENT_PREFIX}${describeOutcome(draft, outcome)}`;
    const conversation = this.conversations.get(key);

    if (!conversation) {
      // Stopping a reply drops the conversation, yet a transfer from an earlier reply can still be confirmed afterwards.
      if (!this.removedAccounts.has(scope.accountId)) {
        this.strand(key, [note]);
      }

      return;
    }

    conversation.notes.push(note);

    // A running turn flushes its notes when it ends, so they never interleave with its own turn.
    if (!conversation.active && this.flushNotes(conversation)) {
      this.chats.save(scope, conversation.session.serialize());
    }
  }

  reset(scope: AiChatScope): void {
    this.clearPending(scope);
    const conversation = this.conversations.get(scopeKey(scope));

    conversation?.agent?.reset();
    conversation?.session.reset();
    this.conversations.delete(scopeKey(scope));
    this.strandedNotes.delete(scopeKey(scope));
    this.chats.clear(scope);
  }

  removeAccount(accountId: string): void {
    this.removedAccounts.add(accountId);

    for (const [key, active] of this.activeRuns) {
      if (active.accountId === accountId) {
        active.controller.abort();
        this.activeRuns.delete(key);
      }
    }

    for (const [key, conversation] of this.conversations) {
      if ((JSON.parse(key) as [string, string])[1] === accountId) {
        conversation.agent?.reset();
        this.conversations.delete(key);
      }
    }

    for (const key of this.strandedNotes.keys()) {
      if ((JSON.parse(key) as [string, string])[1] === accountId) {
        this.strandedNotes.delete(key);
      }
    }

    this.chats.removeAccount(accountId);
  }

  private strand(key: string, notes: string[]): void {
    this.strandedNotes.set(key, [...(this.strandedNotes.get(key) ?? []), ...notes]);
  }

  // True when at least one note joined the session.
  private flushNotes(conversation: Conversation): boolean {
    return conversation.notes.splice(0).map(note => conversation.session.complete(note, WALLET_EVENT_ACK)).some(Boolean);
  }

  private async ensureLocalModel(): Promise<LLMOnDevice> {
    this.localModel ??= this.loadLibrary().then(library => library.device.createLLM({ kind: 'local' })).catch((error: unknown) => {
      this.localModel = undefined;
      throw error;
    });

    return this.localModel;
  }

  private conversationFor(scope: AiChatScope, library: AiLibrary): Conversation {
    const key = scopeKey(scope);
    const existing = this.conversations.get(key);

    if (existing) {
      return existing;
    }

    const conversation: Conversation = {
      session: library.llm.createChatSession(this.chats.load(scope)),
      drafts: [],
      swaps: [],
      notes: this.strandedNotes.get(key) ?? [],
    };

    this.strandedNotes.delete(key);
    this.conversations.set(key, conversation);
    return conversation;
  }

  private async createLlm(library: AiLibrary, isCurrent: () => boolean): Promise<LLM> {
    const { provider, model } = this.settings.get();

    if (provider === AiProvider.LOCAL) {
      const local = await this.ensureLocalModel();

      if (!isCurrent()) {
        throw new Error('The operation was aborted');
      }

      if (local.status.state !== 'ready') {
        throw new AppError(AppErrorCode.AI_NOT_CONFIGURED, 'Load the on-device model first');
      }

      return local;
    }

    const apiKey = await this.settings.getApiKey();

    if (!isCurrent()) {
      throw new Error('The operation was aborted');
    }

    if (!apiKey) {
      throw new AppError(AppErrorCode.AI_NOT_CONFIGURED, 'Add an OpenAI API key first');
    }

    if (this.llmCache?.model === model && this.llmCache.apiKey === apiKey) {
      return this.llmCache.llm;
    }

    const llm = library.remote.createLLMRemote({ apiKey, model, fetch: this.fetchImpl });

    this.llmCache = { model, apiKey, llm };
    return llm;
  }

  private async agentFor(conversation: Conversation, library: AiLibrary, account: Account, network: Network, isCurrent: () => boolean): Promise<AIAgent> {
    const config = getAiNetworkConfig(network);

    if (!config) {
      throw new AppError(AppErrorCode.UNSUPPORTED_NETWORK, 'The assistant is only available on built-in Gno Mainnet and Onyx');
    }

    const llm = await this.createLlm(library, isCurrent);

    if (!isCurrent()) {
      throw new Error('The operation was aborted');
    }

    // The agent holds both lists as plain arrays, so it is rebuilt when either changes.
    const tokenSymbols = await this.wallet.getTokenSymbols(account, network);
    const swapTokens = await this.readSwapTokens(network);

    if (!isCurrent()) {
      throw new Error('The operation was aborted');
    }

    const context = agentContext(tokenSymbols, swapTokens);

    if (conversation.agent && conversation.llm === llm && conversation.context === context) {
      return conversation.agent;
    }

    // Switching models or token lists keeps the visible history; pending clarifications are dropped by design.
    conversation.agent?.clearPending();

    const harness = new library.harness.Harness({
      toolSources: [library.onbloc.createOnblocToolSource({ endpoint: config.mcpEndpoint, chainId: network.chainId, fetcher: this.fetchImpl })],
      budget: { ...library.harness.DEFAULT_BUDGET, maxTokens: 2 * llm.contextTokens, timeoutMs: TURN_TIMEOUT_MS },
    });
    const wallet = this.wallet.createSdk(library, account, network);
    const agent = new library.agent.AIAgent({
      chainId: network.chainId,
      llm,
      harness,
      wallet,
      onAction: this.actionHandler(conversation, swapTokens),
      session: conversation.session,
      tokenSymbols,
      swap: this.swapOption(swapTokens),
    });

    conversation.agent = agent;
    conversation.llm = llm;
    conversation.context = context;
    return agent;
  }

  private async readSwapTokens(network: Network): Promise<SwapToken[] | null | undefined> {
    if (!this.swapService?.isSupported(network)) {
      return undefined;
    }

    return this.swapService.getTokens(network).catch(() => null);
  }

  // A swap the user asks for opens the swap screen, which quotes and signs; the agent only hands it over.
  // Without GnoSwap on the network the agent declines swaps.
  private swapOption(tokens: SwapToken[] | null | undefined): SwapOptions | undefined {
    if (tokens === undefined) {
      return undefined;
    }

    // The symbols the screen offers; when the list cannot be read the agent falls back to the wallet's own.
    return tokens ? { tokens: [...new Set(tokens.map(token => token.symbol))] } : {};
  }

  // Receives what the agent hands over: a transaction draft or a swap request, only while the run is live.
  private actionHandler(conversation: Conversation, swapTokens: SwapToken[] | null | undefined): ActionHandler {
    return (action: AgentAction, options: WalletOperationOptions): void => {
      if (!conversation.active || conversation.active.controller.signal.aborted || options.signal.aborted) {
        return;
      }

      if (action.kind === 'transaction') {
        conversation.drafts.push(action.tx as AiDraft);
      }
      else {
        conversation.swaps.push(toSwapRequest(action.request, swapTokens ?? []));
      }
    };
  }

  private* drainHandoffs(conversation: Conversation, isCurrent: () => boolean): Generator<AiRunEvent> {
    while (isCurrent() && conversation.drafts.length > 0) {
      yield { type: 'draft', draft: conversation.drafts.shift() as AiDraft };
    }

    while (isCurrent() && conversation.swaps.length > 0) {
      yield { type: 'swap', request: conversation.swaps.shift() as AiSwapRequest };
    }
  }

  private mapEvent(event: AgentEvent): AiRunEvent | null {
    switch (event.type) {
      case 'text':
        return { type: 'text', delta: event.delta };
      case 'tool-call':
        return event.invalid
          ? { type: 'tool', id: event.id, name: event.name, status: 'error', detail: event.error }
          : { type: 'tool', id: event.id, name: event.name, status: 'running' };
      case 'tool-result': {
        const output = event.output as { kind?: string; code?: string; value?: { status?: string } } | undefined;
        const failed = output?.kind === 'denied' || output?.value?.status === 'error';

        return { type: 'tool', id: event.id, name: event.name, status: failed ? 'error' : 'done', detail: output?.code };
      }

      case 'tool-error':
        return { type: 'tool', id: event.id, name: event.name, status: 'error', detail: event.error };
      case 'done':
        return { type: 'done', aborted: event.aborted, warnings: event.warnings };
      default:
        return null;
    }
  }
}
