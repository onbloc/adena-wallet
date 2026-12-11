import { getAiChainId } from '../config/ai';
import { AppError, AppErrorCode } from '../core/errors';
import { Account } from '../domain/account';
import { AiRunEvent } from '../domain/ai';
import { Network } from '../domain/network';
import { AgentServerClient } from '../infrastructure/ai/agent-server.client';
import { normalizeAddress } from '../utils/address';
import { AccountService } from './account.service';
import { isPreparedProposal } from './ai-proposal';
import { isToolFailure, toToolResultEvent } from './ai-tool-results';
import { AiWalletService, PROPOSAL_REFUSED_MESSAGE, ProposalRefusedError } from './ai-wallet.service';
import { AccountScopedData } from './wallet.service';

export const ASSISTANT_UNAVAILABLE_MESSAGE = 'The assistant is unavailable right now. Try again in a moment.';

export interface AiRunInput {
  // A conversation started with `startConversation`; the server keeps what was said in it.
  conversationId: string;
  prompt: string;
  account: Account;
  network: Network;
  signal?: AbortSignal;
}

// The chat's side of the AI agent server: it starts conversations and turns a run's stream into what the chat draws.
// The server reads public chain data for the account; it never signs, and nothing it says is acted on without the user.
export class AiAssistantService implements AccountScopedData {
  private readonly activeRuns = new Map<string, Set<AbortController>>();

  constructor(
    private readonly client: AgentServerClient,
    private readonly accountService: AccountService,
    private readonly wallet: AiWalletService,
  ) {}

  isSupported(network: Network): boolean {
    return getAiChainId(network) !== undefined;
  }

  // The id of the new conversation on the server, which is also its id in the history.
  startConversation(): Promise<string> {
    return this.client.createThread();
  }

  async* run({ conversationId, prompt, account, network, signal }: AiRunInput): AsyncGenerator<AiRunEvent> {
    const chainId = getAiChainId(network);

    if (!chainId) {
      throw new AppError(AppErrorCode.UNSUPPORTED_NETWORK, 'The assistant is only available on built-in Gno Mainnet and Onyx');
    }

    const address = this.accountService.getAddress(account, network);
    const control = new AbortController();
    const forward = (): void => control.abort();
    const running = this.activeRuns.get(account.id) ?? new Set<AbortController>();
    const announced = new Set<string>();
    let asksForAnotherAddress: boolean | undefined;

    running.add(control);
    this.activeRuns.set(account.id, running);
    signal?.addEventListener('abort', forward, { once: true });

    if (signal?.aborted) {
      forward();
    }

    try {
      for await (const event of this.client.run({ threadId: conversationId, prompt, account: address, chainId, signal: control.signal })) {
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

        yield { type: 'tool', id: event.id, name: event.name, status: failed ? 'error' : 'done' };

        const { lookup } = event;

        if (lookup && !lookup.address) {
          asksForAnotherAddress ??= prompt.match(/\bg1[0-9a-z]{38}\b/gi)?.some((candidate) => {
            const target = normalizeAddress(candidate);

            return target !== null && target !== address;
          }) ?? false;
        }

        const card = failed || lookup === null || (lookup && !lookup.address && asksForAnotherAddress)
          ? null
          : toToolResultEvent(event.name, event.content, lookup?.address ?? address);

        if (card) {
          yield card;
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

      // What the server or the connection said is not something to show; the chat says the assistant is unavailable.
      yield { type: 'error', message: error instanceof AppError && error.code === AppErrorCode.UNSUPPORTED_NETWORK ? error.message : ASSISTANT_UNAVAILABLE_MESSAGE };
    }
    finally {
      signal?.removeEventListener('abort', forward);
      running.delete(control);

      if (running.size === 0) {
        this.activeRuns.delete(account.id);
      }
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

  // A removed account's replies stop with it.
  removeAccount(accountId: string): void {
    this.activeRuns.get(accountId)?.forEach(control => control.abort());
  }
}
