import { getAiChainId } from '../config/ai';
import { AppError, AppErrorCode } from '../core/errors';
import { Account, isWatchAccount } from '../domain/account';
import { AiActionDraft, AiDraft } from '../domain/ai';
import { Network } from '../domain/network';
import { Token, TokenType } from '../domain/token';
import { describeAction } from '../presenters/chat.presenter';
import { ChainRegistry } from '../repositories/chain/chain-registry';
import { DEX_API_CONFIG } from '../resources';
import { AccountService } from './account.service';
import { AddressBookService } from './address-book.service';
import {
  ActionIntent,
  actionPieces,
  approvePieces,
  Funding,
  fundingOf,
  isActionArtifact,
  parseActionProposal,
  ParsedIntent,
  Piece,
  tokenKeys,
  wrapPiece,
  WUGNOT_KEY,
  WUGNOT_PATH,
  wugnotApprove,
} from './ai-action-proposal';
import { parseProposal, sameMessages } from './ai-proposal';
import { TransactionService } from './transaction.service';

// What a refused proposal says; the reasons are for the logs of the people who run the server, not for the chat.
export const PROPOSAL_REFUSED_MESSAGE = 'The assistant\'s transaction could not be verified, so nothing was prepared. Try again.';
export const PROPOSAL_EXPIRED_MESSAGE = 'This transaction has expired. Ask the assistant again.';

// The server issues five-minute proposals. Allow up to a minute of clock skew.
const MAX_PROPOSAL_LIFETIME = 360_000;

// A proposal the wallet will not offer for review, with a reason that is safe to show.
export class ProposalRefusedError extends AppError {
  constructor(message = PROPOSAL_REFUSED_MESSAGE) {
    super(AppErrorCode.INVALID_REQUEST, message);
  }
}

const refuse = (message?: string): never => {
  throw new ProposalRefusedError(message);
};

// Turns what the assistant prepared into a draft the wallet reviews and signs. The server's messages are never signed:
// the wallet builds the same transaction from the proposal's values with its own builders, and a proposal whose messages
// differ in any way is refused.
export class AiWalletService {
  constructor(
    private readonly accountService: AccountService,
    private readonly chainRegistry: ChainRegistry,
    private readonly transactionService: TransactionService,
    private readonly addressBookService: AddressBookService,
    private readonly now: () => number = Date.now,
  ) {}

  async createDraft(artifact: unknown, account: Account, network: Network): Promise<AiDraft> {
    try {
      return await this.verify(artifact, account, network);
    }
    catch (error) {
      // Whatever the wallet's own builders refuse (an address, an amount) is a proposal it will not stand behind.
      throw error instanceof ProposalRefusedError ? error : new ProposalRefusedError();
    }
  }

  // A proposal is for this account on this network, and only while it is fresh. Returns the account's address.
  private checkProposal({ chainId, fromAddress, expiresAt }: { chainId: string; fromAddress: string; expiresAt: number }, account: Account, network: Network): string {
    const owner = this.accountService.getAddress(account, network);

    if (isWatchAccount(account) || chainId !== getAiChainId(network) || chainId !== network.chainId || fromAddress !== owner) {
      return refuse();
    }

    const now = this.now();

    if (expiresAt <= now) {
      return refuse(PROPOSAL_EXPIRED_MESSAGE);
    }

    if (expiresAt > now + MAX_PROPOSAL_LIFETIME) {
      return refuse();
    }

    return owner;
  }

  private async verify(artifact: unknown, account: Account, network: Network): Promise<AiDraft> {
    if (isActionArtifact(artifact)) {
      return this.verifyAction(artifact, account, network);
    }

    const proposal = parseProposal(artifact);

    if (!proposal || (proposal.kind === 'approval' && proposal.token.kind !== 'grc20')) {
      return refuse();
    }

    this.checkProposal(proposal, account, network);

    const { key, kind, symbol, decimals } = proposal.token;
    const token = await this.chainRegistry.assets(network).findChainToken(key, network);
    const type = kind === 'native' ? TokenType.NATIVE : TokenType.GRC20;

    if (token?.type !== type || token.decimals !== decimals || token.symbol.toLowerCase() !== symbol.toLowerCase()) {
      return refuse();
    }

    if (proposal.expiresAt <= this.now()) {
      return refuse(PROPOSAL_EXPIRED_MESSAGE);
    }

    const input = { account, network, token, amount: proposal.amount };
    const built = proposal.kind === 'transfer'
      ? await this.transactionService.createTransferDraft({ ...input, toAddress: proposal.counterparty })
      : await this.transactionService.createApproveDraft({ ...input, spenderAddress: proposal.counterparty });

    if (!sameMessages(built.messages, proposal.messages)) {
      return refuse();
    }

    const base = { id: proposal.id, account, network, token, amount: proposal.amount, draft: built, expiresAt: proposal.expiresAt };
    const name = this.addressBookService.getEntriesFor(network).find(entry => entry.address.toLowerCase() === proposal.counterparty.toLowerCase())?.name;

    return proposal.kind === 'transfer'
      ? { ...base, kind: 'transfer', toAddress: proposal.counterparty, recipientName: name }
      : { ...base, kind: 'approval', spenderAddress: proposal.counterparty, spenderName: name };
  }

  // An order or a liquidity action: the wallet reads the call's values, rebuilds the whole transaction and signs only if
  // the proposal's messages are exactly one of the ways it can be funded (approve, wrap) followed by that call.
  private async verifyAction(artifact: unknown, account: Account, network: Network): Promise<AiActionDraft> {
    const proposal = parseActionProposal(artifact);

    if (!proposal) {
      return refuse();
    }

    const caller = this.checkProposal(proposal, account, network);
    const intent = await this.withPool(proposal.intent, caller, network);
    const assets = this.chainRegistry.assets(network);
    const keys = tokenKeys(intent);
    const [native, ...found] = await Promise.all([assets.findChainToken('ugnot', network), ...keys.map(key => assets.findChainToken(key, network))]);
    const tokens: Record<string, Token> = {};

    for (const [index, key] of keys.entries()) {
      const token = found[index];

      if (token?.type !== TokenType.GRC20 || token.id !== key) {
        return refuse();
      }

      tokens[key] = token;
    }

    const wugnot: Token | undefined = tokens[WUGNOT_KEY];

    if (native?.type !== TokenType.NATIVE) {
      return refuse();
    }

    if (wugnot && wugnot.decimals !== native.decimals) {
      // The configured wrapper moves native base units 1:1, despite its zero-decimal registry entry.
      const wrapper = DEX_API_CONFIG[network.id]?.swap?.wrappedNative;

      if (wugnot.decimals !== 0 || network.isCustom || wrapper?.denom !== native.denom
        || wrapper?.tokenPath !== WUGNOT_KEY || wrapper.packagePath !== WUGNOT_PATH) {
        return refuse();
      }

      tokens[WUGNOT_KEY] = { ...wugnot, decimals: native.decimals };
    }

    if (proposal.expiresAt <= this.now()) {
      return refuse(PROPOSAL_EXPIRED_MESSAGE);
    }

    const tail = actionPieces(intent, caller, tokens);
    const prefixes = await this.fundingPrefixes(fundingOf(intent), tokens, native, caller, account, network);
    const pieces = prefixes.map(prefix => [...prefix, ...tail]).find(list => sameMessages(list.map(piece => piece.message), proposal.messages));

    if (!pieces) {
      return refuse();
    }

    const nativeSend = pieces.reduce((sum, piece) => sum + (piece.send ?? 0n), 0n);
    const { title, rows, notices } = describeAction(intent, tokens, nativeSend > 0n ? native : undefined);

    return {
      kind: 'action',
      action: intent.action,
      id: proposal.id,
      account,
      network,
      title,
      rows,
      steps: pieces.map(piece => piece.step),
      notices,
      nativeSend: nativeSend.toString(),
      draft: this.transactionService.createDraft(account, network, pieces.map(piece => piece.message), ''),
      expiresAt: proposal.expiresAt,
    };
  }

  // An increase names the position and not its pool, so the node is asked whose position it is and which tokens it trades.
  private async withPool(intent: ParsedIntent, caller: string, network: Network): Promise<ActionIntent> {
    if (intent.action !== 'lp_increase') {
      return intent;
    }

    const position = await this.chainRegistry.swap(network)?.getLiquidityPosition(network, intent.positionId.toString());

    return position?.owner === caller ? { ...intent, token0: position.token0, token1: position.token1, fee: BigInt(position.fee) } : refuse();
  }

  // Every way the funding of a call can look: each token needs no approval or the wallet's own approval for exactly the
  // amount, and a token that can be wrapped is wrapped or not. The proposal has to match one of them.
  private async fundingPrefixes(funding: Funding[], tokens: Record<string, Token>, native: Token, caller: string, account: Account, network: Network): Promise<Piece[][]> {
    let prefixes: Piece[][] = [[]];

    for (const step of funding) {
      const token = tokens[step.key];
      const approvals = approvePieces(await this.approvalMessages(token, step, caller, account, network), token, step);
      const wrap = wrapPiece(caller, step, native, token);
      const options = [[], ...approvals.map(piece => [piece])].flatMap(approve => (wrap ? [approve, [...approve, wrap]] : [approve]));

      prefixes = prefixes.flatMap(prefix => options.map(option => [...prefix, ...option]));
    }

    return prefixes;
  }

  private async approvalMessages(token: Token, { spender, amount }: Funding, caller: string, account: Account, network: Network): Promise<unknown[]> {
    const { messages } = await this.transactionService.createApproveDraft({ account, network, token, spenderAddress: spender, amount: amount.toString() });

    // The server approves wugnot through its own function when the token list names no route for it.
    return token.id === WUGNOT_KEY ? [...messages, wugnotApprove(caller, spender, amount)] : messages;
  }
}
