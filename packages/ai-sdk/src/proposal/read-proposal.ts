import { readArtifact } from '../artifact';
import { asRecord, isPositiveInteger, isUnsignedAmount, JsonRecord, parseZonedDate } from '../guards';
import {
  InvalidRequestError,
  InvalidRequestReason,
  parseTransactionRequest,
  TransactionRequest,
} from './transaction';

/** What the service adds for display. It is not part of the request that is signed. */
export interface ProposalDisplay {
  /**
   * The service simulated exactly these messages with success. Without it nothing is
   * wrong with the proposal: a wallet before its first transaction cannot be simulated.
   */
  verification?: { checkedAt: number; blockHeight: number; gasUsed: number };
  /** An estimate in base units; the guaranteed minimum is in the messages. */
  estimatedOutput?: { token: string; amount: string; decimals: number };
}

export type ProposalReading
  = | { status: 'valid'; request: TransactionRequest; display: ProposalDisplay }
    /** `unsupported_version`: made for a newer wallet. */
    | { status: 'invalid'; reason: InvalidRequestReason | 'unsupported_version' };

const PROPOSAL_ARTIFACT = 'unsigned_transaction';
const SCHEMA_VERSION = 1;
const TOKEN = /^[A-Za-z0-9_./-]{1,200}$/;
const MAX_DECIMALS = 30;
const NATIVE_DENOM = 'ugnot';
const NATIVE_DECIMALS = 6;

/**
 * Picks the known fields for `parseTransactionRequest`, which checks their
 * values. Unknown fields beside the messages are dropped here. Null when malformed.
 */
const toRequest = (artifact: JsonRecord): JsonRecord | null => {
  const { id, chain_id, from_address, expires_at, messages, storage_deposit } = artifact;
  const expiresAt = parseZonedDate(expires_at);
  if (expiresAt === null) return null;
  const deposit = asRecord(storage_deposit);
  if (
    storage_deposit !== undefined
    && (deposit?.status !== 'simulated' || deposit.requires_wallet_recheck !== true)
  ) {
    return null;
  }
  return {
    proposalId: id,
    chainId: chain_id,
    owner: from_address,
    expiresAt,
    messages,
    ...(deposit ? { storageDeposit: { grossUgnot: deposit.gross_ugnot } } : {}),
  };
};

const readVerification = (input: unknown): ProposalDisplay['verification'] => {
  const { status, checked_at, block_height: blockHeight, gas_used: gasUsed } = asRecord(input) ?? {};
  const checkedAt = parseZonedDate(checked_at);
  return status === 'simulated' && checkedAt !== null && isPositiveInteger(blockHeight) && isPositiveInteger(gasUsed)
    ? { checkedAt, blockHeight, gasUsed }
    : undefined;
};

const readEstimatedOutput = (input: unknown): ProposalDisplay['estimatedOutput'] => {
  const { token, amount, decimals } = asRecord(input) ?? {};
  return typeof token === 'string' && TOKEN.test(token) && isUnsignedAmount(amount)
    && typeof decimals === 'number' && Number.isInteger(decimals) && decimals >= 0 && decimals <= MAX_DECIMALS
    && (token !== NATIVE_DENOM || decimals === NATIVE_DECIMALS)
    ? { token, amount, decimals }
    : undefined;
};

/** An invalid field is left out: it is only shown, so it must not stop a signature. */
const toDisplay = (artifact: JsonRecord): ProposalDisplay => {
  const verification = readVerification(artifact.verification);
  const estimatedOutput = readEstimatedOutput(artifact.estimated_output);
  return { ...(verification ? { verification } : {}), ...(estimatedOutput ? { estimatedOutput } : {}) };
};

/**
 * Reads a proposal from the artifact of a successful tool result, or returns
 * null when the message carries none. Only the artifact's own `kind` counts:
 * the results of other servers are nested below it, and answer text is never a source.
 */
export const readProposal = (
  message: unknown,
  identity: { chainId: string; owner: string },
): ProposalReading | null => readProposalArtifact(readArtifact(message), identity);

export const readProposalArtifact = (
  artifact: JsonRecord | null,
  identity: { chainId: string; owner: string },
): ProposalReading | null => {
  if (artifact?.kind !== PROPOSAL_ARTIFACT) return null;

  // First, because a later version may change every other field.
  const { schema_version: version = SCHEMA_VERSION } = artifact;
  if (!Number.isInteger(version)) return { status: 'invalid', reason: 'malformed' };
  if (version !== SCHEMA_VERSION) return { status: 'invalid', reason: 'unsupported_version' };

  try {
    const request = parseTransactionRequest(toRequest(artifact));
    // Expired proposals stay readable so an old chat can still show them.
    if (request.chainId !== identity.chainId) return { status: 'invalid', reason: 'chain_mismatch' };
    if (request.owner !== identity.owner) return { status: 'invalid', reason: 'account_mismatch' };
    return { status: 'valid', request, display: toDisplay(artifact) };
  }
  catch (error) {
    if (error instanceof InvalidRequestError) return { status: 'invalid', reason: error.reason };
    throw error;
  }
};
