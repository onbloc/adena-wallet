import { getAiChainId } from '../config/ai';
import { AppError, AppErrorCode } from '../core/errors';
import { Account, isWatchAccount } from '../domain/account';
import { AiDraft } from '../domain/ai';
import { Network } from '../domain/network';
import { TokenType } from '../domain/token';
import { ChainRegistry } from '../repositories/chain/chain-registry';
import { AccountService } from './account.service';
import { AddressBookService } from './address-book.service';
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

  private async verify(artifact: unknown, account: Account, network: Network): Promise<AiDraft> {
    const proposal = parseProposal(artifact);
    const owner = this.accountService.getAddress(account, network);

    if (!proposal || isWatchAccount(account) || proposal.chainId !== getAiChainId(network)
      || proposal.chainId !== network.chainId || proposal.fromAddress !== owner
      || (proposal.kind === 'approval' && proposal.token.kind !== 'grc20')) {
      return refuse();
    }

    const now = this.now();

    if (proposal.expiresAt <= now) {
      return refuse(PROPOSAL_EXPIRED_MESSAGE);
    }

    if (proposal.expiresAt > now + MAX_PROPOSAL_LIFETIME) {
      return refuse();
    }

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
}
