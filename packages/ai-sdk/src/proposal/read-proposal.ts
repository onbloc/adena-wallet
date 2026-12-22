import { asRecord, hasExactKeys } from '../guards';
import {
  InvalidRequestError,
  InvalidRequestReason,
  parseTransactionRequest,
  TransactionRequest,
} from './transaction';

export type ProposalReading
  = | { status: 'valid'; request: TransactionRequest }
    | { status: 'invalid'; reason: InvalidRequestReason };

const PROPOSAL_TOOL = 'prepare_transaction';
const PROPOSAL_KIND = 'unsigned_transaction';
const ARTIFACT_KEYS = ['id', 'kind', 'chain_id', 'from_address', 'expires_at', 'messages'];
// The server's own text for the messages. Never read: cards are drawn from the messages.
const DISPLAY_KEY = 'card_summary';
// A date without a zone would be read in the user's own time zone.
const ZONED_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Reads a proposal from a successful `prepare_transaction` tool result, or
 * returns null when the message carries none. Answer text is never a source.
 */
export const readProposal = (
  message: unknown,
  identity: { chainId: string; owner: string },
): ProposalReading | null => {
  const tool = asRecord(message);
  if (tool?.type !== 'tool' || tool.name !== PROPOSAL_TOOL) return null;
  if (tool.status !== undefined && tool.status !== 'success') return null;
  if (tool.artifact === undefined || tool.artifact === null) return null;

  const { [DISPLAY_KEY]: _summary, ...artifact } = asRecord(tool.artifact) ?? {};
  if (
    artifact.kind !== PROPOSAL_KIND || !hasExactKeys(artifact, ARTIFACT_KEYS)
    || typeof artifact.expires_at !== 'string' || !ZONED_DATE.test(artifact.expires_at)
  ) {
    return { status: 'invalid', reason: 'malformed' };
  }

  try {
    const request = parseTransactionRequest({
      proposalId: artifact.id,
      chainId: artifact.chain_id,
      owner: artifact.from_address,
      expiresAt: Date.parse(artifact.expires_at),
      messages: artifact.messages,
    });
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
