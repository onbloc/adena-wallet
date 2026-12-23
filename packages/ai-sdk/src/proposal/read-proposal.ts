import { asRecord, JsonRecord } from '../guards';
import {
  InvalidRequestError,
  InvalidRequestReason,
  parseTransactionRequest,
  TransactionRequest,
} from './transaction';

export type ProposalReading
  = | { status: 'valid'; request: TransactionRequest }
    /** `unsupported_version`: made for a newer wallet. */
    | { status: 'invalid'; reason: InvalidRequestReason | 'unsupported_version' };

const PROPOSAL_ARTIFACT = 'unsigned_transaction';
const SCHEMA_VERSION = 1;
// A date without a zone would be read in the user's own time zone.
const ZONED_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Picks the known fields for `parseTransactionRequest`, which checks their
 * values. Unknown fields beside the messages are dropped here. Null when malformed.
 */
const toRequest = (artifact: JsonRecord): JsonRecord | null => {
  const { id, chain_id, from_address, expires_at, messages, storage_deposit } = artifact;
  if (typeof expires_at !== 'string' || !ZONED_DATE.test(expires_at)) return null;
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
    expiresAt: Date.parse(expires_at),
    messages,
    ...(deposit ? { storageDeposit: { grossUgnot: deposit.gross_ugnot } } : {}),
  };
};

/**
 * Reads a proposal from the artifact of a successful tool result, or returns
 * null when the message carries none. Only the artifact's own `kind` counts:
 * the results of other servers are nested below it, and answer text is never a source.
 */
export const readProposal = (
  message: unknown,
  identity: { chainId: string; owner: string },
): ProposalReading | null => {
  const tool = asRecord(message);
  if (tool?.type !== 'tool' || (tool.status !== undefined && tool.status !== 'success')) return null;
  const artifact = asRecord(tool.artifact);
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
    return { status: 'valid', request };
  }
  catch (error) {
    if (error instanceof InvalidRequestError) return { status: 'invalid', reason: error.reason };
    throw error;
  }
};
