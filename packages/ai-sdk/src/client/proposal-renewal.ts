import { WalletAuth } from '../auth/wallet-auth';
import { asRecord } from '../guards';
import { WalletIdentity } from '../identity';
import { ProposalDisplay, readProposalArtifact } from '../proposal/read-proposal';
import { TransactionRequest } from '../proposal/transaction';
import { AiServiceError } from '../transport/errors';
import { HttpTransport, pathSegment } from '../transport/http';

export type ProposalRenewal
  = | { status: 'renewed'; request: TransactionRequest; display: ProposalDisplay }
    /** It depends on a quote or on terms that may have changed, or is not known any more: ask for a new one. */
    | { status: 'new_proposal_required' }
    /** Its transaction was already reported as confirmed or failed. */
    | { status: 'finished' }
    /** The same messages would fail now. */
    | { status: 'refused' };

const invalid = (): AiServiceError =>
  new AiServiceError('invalid_response', 'The AI service sent an invalid renewal');

/** Proposals live for minutes. The slack is for a clock that runs behind. */
const MAX_LIFETIME_MS = 60 * 60 * 1000;

/** Whether both would sign the same. Only the expiry and what is shown beside it may differ. */
const signsTheSame = (a: TransactionRequest, b: TransactionRequest): boolean =>
  a.proposalId === b.proposalId && JSON.stringify(a.messages) === JSON.stringify(b.messages);

/** Checks an expired proposal again. It keeps its id, so it can still be sent only once. */
export const renewProposal = async (
  http: HttpTransport,
  auth: WalletAuth,
  identity: WalletIdentity,
  threadId: string,
  expired: TransactionRequest,
  signal?: AbortSignal,
): Promise<ProposalRenewal> => {
  const path = `/session-reviews/${pathSegment(threadId)}/${pathSegment(expired.proposalId)}/renewal`;
  let response;
  try {
    response = asRecord(await auth.withToken(identity, token => http.json(path, { method: 'POST', token, signal }), signal));
  }
  catch (error) {
    // Forgotten by the service, or made by one that cannot renew.
    if (error instanceof AiServiceError && error.status === 404) return { status: 'new_proposal_required' };
    throw error;
  }
  switch (response?.status) {
    case 'new_proposal_required':
    case 'finished':
    case 'refused':
      return { status: response.status };
    // Renewed before, but that answer never arrived.
    case 'not_expired':
    case 'renewed': {
      const reading = readProposalArtifact(asRecord(response.proposal), identity);
      if (reading?.status !== 'valid' || !signsTheSame(reading.request, expired)) throw invalid();
      const left = reading.request.expiresAt - Date.now();
      if (left <= 0 || left > MAX_LIFETIME_MS) throw invalid();
      return { status: 'renewed', request: reading.request, display: reading.display };
    }
    default:
      throw invalid();
  }
};
