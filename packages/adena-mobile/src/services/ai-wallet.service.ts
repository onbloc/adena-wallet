import { getAiChainId } from '../config/ai';
import { AppError, AppErrorCode } from '../core/errors';
import { Account } from '../domain/account';
import { AiDraft } from '../domain/ai';
import { Network } from '../domain/network';
import { ManagedToken, Token, TokenType } from '../domain/token';
import { AccountService } from './account.service';
import { AddressBookService } from './address-book.service';
import { parseProposal, sameMessages } from './ai-proposal';
import { TokenService } from './token.service';
import { TransactionService } from './transaction.service';

// What a refused proposal says; the reasons are for the logs of the people who run the server, not for the chat.
export const PROPOSAL_REFUSED_MESSAGE = 'The assistant\'s transaction could not be verified, so nothing was prepared. Try again.';
export const PROPOSAL_EXPIRED_MESSAGE = 'This transaction has expired. Ask the assistant again.';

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
    private readonly tokenService: TokenService,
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

  private async verify(artifact: unknown, account: Account, network: Network): Promise<AiDraft> {
    const proposal = parseProposal(artifact);
    const owner = this.accountService.getAddress(account, network);

    // The proposal must be for this wallet, on the chain the run was for, and still fresh.
    if (!proposal || proposal.chainId !== getAiChainId(network) || proposal.chainId !== network.chainId || proposal.fromAddress !== owner) {
      return refuse();
    }

    if (proposal.expiresAt <= this.now()) {
      return refuse(PROPOSAL_EXPIRED_MESSAGE);
    }

    const token = await this.resolveToken(proposal.token, account, network);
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

  // The wallet's own token for the proposal's key; a GRC20 it does not list is described by the proposal, which the
  // server checked against two sources, and its messages are compared all the same.
  private async resolveToken(proposed: { kind: 'native' | 'grc20'; key: string; symbol: string; decimals: number }, account: Account, network: Network): Promise<Token> {
    const listed: ManagedToken[] = await this.tokenService.getTokenList(account, network);
    const known = proposed.kind === 'native' ? listed.find(token => token.isNative) : listed.find(token => token.id === proposed.key);

    if (known) {
      // Only the amount's unit matters to the transaction; a token the wallet reads differently is not this one.
      return known.decimals === proposed.decimals ? known : refuse();
    }

    if (proposed.kind === 'native') {
      return refuse();
    }

    const separator = proposed.key.lastIndexOf('.');

    return {
      id: proposed.key,
      networkId: network.id,
      family: network.family,
      type: TokenType.GRC20,
      name: proposed.symbol,
      symbol: proposed.symbol,
      decimals: proposed.decimals,
      pkgPath: separator > 0 ? proposed.key.slice(0, separator) : undefined,
      isNative: false,
    };
  }
}
