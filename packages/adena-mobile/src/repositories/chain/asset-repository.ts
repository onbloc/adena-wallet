import { ChainFamily, Network } from '../../domain/network';
import { Token } from '../../domain/token';

export interface TransferParams {
  network: Network;
  fromAddress: string;
  toAddress: string;
  token: Token;
  // Raw integer amount in the token's smallest unit.
  amount: string;
}

export interface ApproveParams {
  network: Network;
  fromAddress: string;
  spenderAddress: string;
  token: Token;
  // Raw integer amount in the token's smallest unit.
  amount: string;
}

export interface BuiltTransfer<TMessage> {
  messages: TMessage[];
  // The token the messages move, with the labels the chain reports; the review shows this one.
  token: Token;
}

export interface RegistryPage {
  tokens: Token[];
  total: number;
}

// Token metadata, discovery, balances and transfer construction for one chain family.
export interface AssetRepository<TMessage = unknown> {
  readonly family: ChainFamily;
  getCuratedTokens(network: Network): Promise<Token[]>;
  findToken(tokenId: string, network: Network): Promise<Token | null>;
  // On-chain metadata only, without the curated overlay; null when the chain does not know the token.
  findChainToken(tokenId: string, network: Network): Promise<Token | null>;
  searchRegistry(network: Network, offset: number, limit: number): Promise<RegistryPage>;
  discoverHeldTokens(address: string, network: Network): Promise<Token[]>;
  // Raw balances keyed by token id; tokens missing from the result are unknown.
  getBalances(address: string, tokens: Token[], network: Network): Promise<Record<string, string>>;
  // Rejects a token whose listed metadata does not match the chain.
  buildTransfer(params: TransferParams): Promise<BuiltTransfer<TMessage>>;
  // Lets a spender use up to `amount` of a token; replaces any earlier allowance for the same spender.
  buildApproveMessages(params: ApproveParams): Promise<TMessage[]>;
}
