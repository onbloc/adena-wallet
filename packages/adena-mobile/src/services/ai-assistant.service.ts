import { getAiChainId } from '../config/ai';
import { AppError, AppErrorCode } from '../core/errors';
import { Account, requireKeyAccount } from '../domain/account';
import { AiRealmCallExecution, AiRunEvent, AiRunLimits, AiSessionReviewResult, AiSwapProposal } from '../domain/ai';
import { AiHistoryPage, AiHistorySummary, AiHistoryTurn } from '../domain/ai-history';
import { Network } from '../domain/network';
import { AgentRunRateLimitError, AgentServerClient } from '../infrastructure/ai/agent-server.client';
import { AccountService } from './account.service';
import { restoreHistoryTurns, summarizeThread } from './ai-history.service';
import { isPreparedProposal, parseAiSessionProposal, parseAiSwapProposal } from './ai-proposal';
import { isToolFailure, shouldDrawLookup, toToolResultEvent } from './ai-tool-results';
import { AiWalletService, PROPOSAL_REFUSED_MESSAGE, ProposalRefusedError } from './ai-wallet.service';
import { AiWalletAuth, ApproveAiSignIn } from './ai-wallet-auth';
import { AccountScopedData } from './wallet.service';

export const ASSISTANT_UNAVAILABLE_MESSAGE = 'The assistant is unavailable right now. Try again in a moment.';

const HISTORY_PAGE_SIZE = 10;

interface AiSignInScope {
  account: Account;
  network: Network;
  approveSignIn: ApproveAiSignIn;
}

export interface AiRunInput extends AiSignInScope {
  // A conversation started with `startConversation`; the server keeps what was said in it.
  conversationId: string;
  prompt: string;
  signal?: AbortSignal;
  realmCallExecution?: AiRealmCallExecution;
  onAccepted?: () => void;
}

// The chat's side of the AI agent server: it starts conversations and turns a run's stream into what the chat draws.
// The server reads public chain data for the account; it never signs, and nothing it says is acted on without the user.
export class AiAssistantService implements AccountScopedData {
  private readonly activeRequests = new Map<string, Set<AbortController>>();

  constructor(
    private readonly client: AgentServerClient,
    private readonly accountService: AccountService,
    private readonly wallet: AiWalletService,
    private readonly auth: AiWalletAuth,
  ) {}

  isSupported(network: Network): boolean {
    return getAiChainId(network) !== undefined;
  }

  // The id of the new conversation on the server, which is also its id in the history.
  async startConversation({ account, network, approveSignIn }: AiSignInScope, signal: AbortSignal): Promise<string> {
    const chainId = getAiChainId(network);

    if (!chainId) {
      throw new AppError(AppErrorCode.UNSUPPORTED_NETWORK, 'The assistant is only available on built-in Gno Mainnet and Onyx');
    }

    const address = this.accountService.getAddress(account, network);

    try {
      return await this.client.createThread(this.auth.authorization(requireKeyAccount(account), address, chainId, approveSignIn, signal), signal);
    }
    catch (error) {
      if (error instanceof AppError && (error.code === AppErrorCode.USER_REJECTED || error.code === AppErrorCode.VIEW_ONLY_ACCOUNT)) {
        throw error;
      }

      throw new AppError(AppErrorCode.NETWORK_ERROR, ASSISTANT_UNAVAILABLE_MESSAGE);
    }
  }

  async listHistory({ account, network, approveSignIn }: AiSignInScope, signal: AbortSignal, offset: number): Promise<AiHistoryPage> {
    const chainId = getAiChainId(network);

    if (!chainId) {
      throw new AppError(AppErrorCode.UNSUPPORTED_NETWORK, 'The assistant is only available on built-in Gno Mainnet and Onyx');
    }

    const address = this.accountService.getAddress(account, network);
    const { control, release } = this.trackRequest(account.id, signal);

    try {
      const authorize = this.auth.authorization(requireKeyAccount(account), address, chainId, approveSignIn, control.signal);
      const threads = await this.client.searchThreads(authorize, offset, HISTORY_PAGE_SIZE, control.signal);
      // One conversation that cannot be read must not hide the others: it stays listed and is retried when opened.
      const results = await Promise.allSettled(threads.map(async thread => summarizeThread(thread, await this.client.getThreadMessages(authorize, thread.id, control.signal))));
      const failure = results.find(result => result.status === 'rejected');

      // Nothing could be read (offline, signed out): that is one error for the page to retry, not a list of broken rows.
      if (failure && results.every(result => result.status === 'rejected')) {
        throw failure.reason;
      }

      return {
        conversations: results.flatMap((result, index): AiHistorySummary[] => {
          if (result.status === 'fulfilled') {
            return result.value ? [result.value] : [];
          }

          return [{ id: threads[index].id, startedAt: threads[index].createdAt, title: 'Conversation', turnCount: 0, failed: true }];
        }),
        nextOffset: threads.length === HISTORY_PAGE_SIZE ? offset + threads.length : undefined,
      };
    }
    finally {
      release();
    }
  }

  async readHistory({ account, network, approveSignIn }: AiSignInScope, signal: AbortSignal, conversationId: string, reviewedSwap: (id: string) => AiSwapProposal | undefined): Promise<AiHistoryTurn[]> {
    const chainId = getAiChainId(network);

    if (!chainId) {
      throw new AppError(AppErrorCode.UNSUPPORTED_NETWORK, 'The assistant is only available on built-in Gno Mainnet and Onyx');
    }

    const address = this.accountService.getAddress(account, network);
    const { control, release } = this.trackRequest(account.id, signal);

    try {
      const authorize = this.auth.authorization(requireKeyAccount(account), address, chainId, approveSignIn, control.signal);

      return restoreHistoryTurns(await this.client.getThreadMessages(authorize, conversationId, control.signal), address, reviewedSwap);
    }
    finally {
      release();
    }
  }

  async reportSessionReview({ conversationId, proposalId, account, network, approveSignIn, signal, result }: AiSignInScope & {
    conversationId: string;
    proposalId: string;
    result: AiSessionReviewResult;
    signal: AbortSignal;
  }): Promise<void> {
    if (getAiChainId(network) !== 'onyx-1') {
      throw new AppError(AppErrorCode.UNSUPPORTED_NETWORK, 'Session accounts require built-in Onyx');
    }

    const authorize = this.auth.authorization(requireKeyAccount(account), this.accountService.getAddress(account, network), network.chainId, approveSignIn, signal);

    await this.client.reportSessionReview(conversationId, proposalId, result, authorize);
  }

  async getRunLimits(account: Account, network: Network, signal: AbortSignal, approveSignIn?: ApproveAiSignIn): Promise<AiRunLimits | undefined> {
    const chainId = getAiChainId(network);

    if (!chainId) {
      throw new AppError(AppErrorCode.UNSUPPORTED_NETWORK, 'The assistant is only available on built-in Gno Mainnet and Onyx');
    }

    const keyAccount = requireKeyAccount(account);
    const address = this.accountService.getAddress(account, network);
    const { control, release } = this.trackRequest(account.id, signal);

    try {
      return await this.auth.withAuthorizationIfAvailable(keyAccount, address, chainId, control.signal, approveSignIn, authorize => this.client.getRunLimits(authorize));
    }
    finally {
      release();
    }
  }

  async* run({ conversationId, prompt, account, network, approveSignIn, signal, realmCallExecution, onAccepted }: AiRunInput): AsyncGenerator<AiRunEvent> {
    const chainId = getAiChainId(network);

    if (!chainId) {
      throw new AppError(AppErrorCode.UNSUPPORTED_NETWORK, 'The assistant is only available on built-in Gno Mainnet and Onyx');
    }

    const address = this.accountService.getAddress(account, network);
    const { control, release } = this.trackRequest(account.id, signal);
    const announced = new Set<string>();

    try {
      const authorize = this.auth.authorization(requireKeyAccount(account), address, chainId, approveSignIn, control.signal);

      const execution = realmCallExecution === 'session' && chainId !== 'onyx-1' ? undefined : realmCallExecution;

      for await (const event of this.client.run({ threadId: conversationId, prompt, account: address, chainId, authorize, signal: control.signal, realmCallExecution: execution, ...(onAccepted && { onAccepted }) })) {
        if (event.type === 'text') {
          yield { type: 'text', delta: event.delta };
          continue;
        }

        if (event.type === 'tool-call') {
          // Only the first chunk of a call names it; a repeated name would draw the tool twice.
          if (!announced.has(event.id)) {
            announced.add(event.id);
            yield { type: 'tool', id: event.id, name: event.name, status: 'running' };
          }

          continue;
        }

        const failed = event.failed || isToolFailure(event.content);

        const { lookup } = event;

        const card = failed || !shouldDrawLookup(lookup, prompt, address)
          ? null
          : toToolResultEvent(event.name, event.content, lookup?.address ?? address);
        // A proposal the wallet verifies is drawn as a card too, so its reply text only repeats it.
        const proposalTool = !failed && (event.name === 'prepare_session' || event.name === 'prepare_realm_call' || event.name === 'prepare_swap'
          || isPreparedProposal(event.name, event.content, event.artifact));

        yield { type: 'tool', id: event.id, name: event.name, status: failed ? 'error' : 'done', drawn: card !== null || proposalTool };

        if (card) {
          yield card;
        }

        if (!failed && (event.name === 'prepare_session' || event.name === 'prepare_realm_call')) {
          const proposal = parseAiSessionProposal(event.name, event.content, event.artifact, chainId, address, execution, Date.now());

          yield proposal ? { type: 'session-proposal', proposal } : { type: 'error', message: PROPOSAL_REFUSED_MESSAGE };
        }

        if (!failed && event.name === 'prepare_swap') {
          const proposal = parseAiSwapProposal(event.content, event.artifact, chainId, address, Date.now());

          yield proposal ? { type: 'swap-proposal', proposal } : { type: 'error', message: PROPOSAL_REFUSED_MESSAGE };
        }

        // What a prepare tool handed over is verified by the wallet before anything can be reviewed.
        if (!failed && isPreparedProposal(event.name, event.content, event.artifact)) {
          const draft = await this.toDraftEvent(event.artifact, account, network);

          if (!control.signal.aborted) {
            yield draft;
          }
        }
      }

      yield { type: 'done', aborted: control.signal.aborted };
    }
    catch (error) {
      if (control.signal.aborted) {
        yield { type: 'done', aborted: true };
        return;
      }

      if (error instanceof AgentRunRateLimitError) {
        yield { type: 'rate-limited', retryAt: error.retryAt };
        return;
      }

      // What the server or the connection said is not something to show; the chat says the assistant is unavailable.
      yield { type: 'error', message: error instanceof AppError && error.code === AppErrorCode.USER_REJECTED ? error.message : ASSISTANT_UNAVAILABLE_MESSAGE };
    }
    finally {
      release();
    }
  }

  private async toDraftEvent(artifact: unknown, account: Account, network: Network): Promise<AiRunEvent> {
    try {
      return { type: 'draft', draft: await this.wallet.createDraft(artifact, account, network) };
    }
    catch (error) {
      // Only a refusal's own words are shown; anything else the wallet's builders say is not about the user's request.
      return { type: 'error', message: error instanceof ProposalRefusedError ? error.message : PROPOSAL_REFUSED_MESSAGE };
    }
  }

  private trackRequest(accountId: string, signal?: AbortSignal): { control: AbortController; release: () => void } {
    const control = new AbortController();
    const forward = (): void => control.abort();
    const requests = this.activeRequests.get(accountId) ?? new Set<AbortController>();

    requests.add(control);
    this.activeRequests.set(accountId, requests);
    signal?.addEventListener('abort', forward, { once: true });

    if (signal?.aborted) {
      forward();
    }

    return {
      control,
      release: (): void => {
        signal?.removeEventListener('abort', forward);
        requests.delete(control);

        if (requests.size === 0) {
          this.activeRequests.delete(accountId);
        }
      },
    };
  }

  // A removed account's requests stop with it.
  removeAccount(accountId: string): void {
    this.activeRequests.get(accountId)?.forEach(control => control.abort());
    this.auth.removeAccount(accountId);
  }
}
