import { WalletAuth } from '../auth/wallet-auth';
import { asRecord } from '../guards';
import { WalletIdentity } from '../identity';
import { HttpTransport, pathSegment } from '../transport/http';

/** How a proposal ended. The hash is 64 hex characters. */
export type ProposalResult
  = | { status: 'rejected' }
    | { status: 'confirmed'; txHash: string }
    | { status: 'failed'; txHash?: string };

export interface ProposalReference {
  threadId: string;
  proposalId: string;
}

export interface RecordedResult {
  /** Whether `chat.followUp` may go on from it. A service without that would start the old request again. */
  canFollowUp: boolean;
}

/**
 * Tells the service how a proposal ended. Repeating a result is safe. `rejected`
 * can still become `confirmed` or `failed`; any other change is refused with 409.
 */
export const reportProposalResult = async (
  http: HttpTransport,
  auth: WalletAuth,
  identity: WalletIdentity,
  { threadId, proposalId }: ProposalReference,
  result: ProposalResult,
  signal?: AbortSignal,
): Promise<RecordedResult> => {
  const txHash = result.status === 'rejected' ? undefined : result.txHash;
  const path = `/session-reviews/${pathSegment(threadId)}/${pathSegment(proposalId)}`;
  const recorded = asRecord(await auth.withToken(
    identity,
    token => http.json(path, {
      method: 'PUT',
      body: { status: result.status, ...(txHash === undefined ? {} : { tx_hash: txHash }) },
      token,
      signal,
    }),
    signal,
  ));
  return { canFollowUp: recorded?.can_continue === true };
};
