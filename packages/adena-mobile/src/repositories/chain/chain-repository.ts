import { SigningKey } from '../../crypto/signer';
import { TokenBalance } from '../../domain/account';
import { FeeEstimate } from '../../domain/fee';
import { ChainFamily, Network } from '../../domain/network';
import {
  BroadcastResult,
  MessageSummary,
  SignedTransaction,
  SignerSequence,
  TransactionDraft,
  TransactionLookup,
  TransactionStatus,
} from '../../domain/transaction';

export type { SigningKey } from '../../crypto/signer';

// Key access for fee simulation. `withKey` is absent while the wallet is locked or for hardware accounts; chains that only
// simulate signed txs then fall back to a conservative estimate, as they do on endpoints not shipped with the app.
export interface SimulationSigner {
  publicKey: Uint8Array;
  withKey?: <T>(task: (key: SigningKey) => Promise<T>) => Promise<T>;
}

// Chain-family adapter: every network access and chain-specific encoding goes through here.
export interface ChainRepository<TMessage = unknown> {
  readonly family: ChainFamily;
  deriveAddress(publicKey: Uint8Array, network: Network): string;
  // True only for the canonical (lowercase) form; use normalizeAddress for user input.
  isValidAddress(address: string, network: Network): boolean;
  normalizeAddress(address: string, network: Network): string | null;
  // Resolves a registered username to its address, or null when no active user has it. Families without a name registry leave it out.
  resolveUsername?(username: string, network: Network): Promise<string | null>;
  getChainId(network: Network): Promise<string>;
  getNativeBalance(address: string, network: Network): Promise<TokenBalance>;
  // Validates untrusted (e.g. deep link) messages and returns typed messages.
  parseMessages(raw: unknown[], signerAddress: string): TMessage[];
  describeMessages(messages: TMessage[], network: Network): MessageSummary[];
  // Simulates the draft and reports gas usage plus the chain's gas price.
  estimateFee(draft: TransactionDraft<TMessage>, signer: SimulationSigner, network: Network): Promise<FeeEstimate>;
  // With `pin`, signs with exactly that sequence and refuses (PREVIOUS_TRANSACTION_PENDING) unless it is the on-chain one.
  // A software key pair signs locally; a TransactionSigner (Ledger) gets the sign bytes. `beforeSign` runs after the
  // RPC lookups, right before the signature; throwing stops with nothing signed.
  signTransaction(draft: TransactionDraft<TMessage>, key: SigningKey, network: Network, pin?: SignerSequence, beforeSign?: () => void): Promise<SignedTransaction>;
  // The hash the node will report for this tx, in the form getTransactionStatus accepts.
  transactionHash(signed: SignedTransaction): string;
  // Throws TransactionPendingError (with the tx hash) when the outcome is unknown; other errors are definitive rejections.
  broadcastTransaction(signed: SignedTransaction, network: Network): Promise<BroadcastResult>;
  getTransactionStatus(hash: string, network: Network): Promise<TransactionStatus>;
  // Like getTransactionStatus, but throws on any lookup failure instead of reporting `pending`.
  findTransaction(hash: string, network: Network): Promise<TransactionLookup>;
  // The account's next sequence on chain; throws on any lookup failure.
  getAccountSequence(address: string, network: Network): Promise<string>;
}
