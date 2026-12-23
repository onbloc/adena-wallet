import { normalizeProposal, ProposalKind } from './proposal-tools';
import {
  InvalidRequestError,
  InvalidRequestReason,
  parseTransactionRequest,
  TransactionRequest,
} from './transaction';

export type ProposalReading
  = | { status: 'valid'; kind: ProposalKind; request: TransactionRequest }
    | { status: 'invalid'; reason: InvalidRequestReason | 'unsupported_tool' };

/**
 * Reads a proposal from a successful result of a known proposal tool, or
 * returns null when the message carries none. Answer text is never a source.
 */
export const readProposal = (
  message: unknown,
  identity: { chainId: string; owner: string },
): ProposalReading | null => {
  const proposal = normalizeProposal(message);
  if (!proposal) return null;
  if (proposal.status === 'unsupported') return { status: 'invalid', reason: 'unsupported_tool' };
  if (proposal.status === 'malformed') return { status: 'invalid', reason: 'malformed' };

  try {
    const request = parseTransactionRequest(proposal.request);
    // Expired proposals stay readable so an old chat can still show them.
    if (request.chainId !== identity.chainId) return { status: 'invalid', reason: 'chain_mismatch' };
    if (request.owner !== identity.owner) return { status: 'invalid', reason: 'account_mismatch' };
    return { status: 'valid', kind: proposal.kind, request };
  }
  catch (error) {
    if (error instanceof InvalidRequestError) return { status: 'invalid', reason: error.reason };
    throw error;
  }
};
