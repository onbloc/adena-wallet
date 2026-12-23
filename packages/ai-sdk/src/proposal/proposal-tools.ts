import { asRecord, hasExactKeys, JsonRecord } from '../guards';

/** What the AI was asked to prepare. A `wrap` can also hold the swap or order it is for. */
export type ProposalKind = 'transaction' | 'swap' | 'limit' | 'dca' | 'wrap';

// Every service tool whose result may become a proposal.
const PROPOSAL_TOOLS: ReadonlyMap<unknown, ProposalKind> = new Map([
  ['prepare_transaction', 'transaction'],
  ['gnoswap_swap', 'swap'],
  ['gnoswap_limit', 'limit'],
  ['gnoswap_dca', 'dca'],
  ['wrap-gnot', 'wrap'],
]);

const PROPOSAL_KIND = 'unsigned_transaction';
const ARTIFACT_KEYS = ['id', 'kind', 'chain_id', 'from_address', 'expires_at', 'messages'];
const DEPOSIT_KEYS = ['status', 'gross_ugnot', 'requires_wallet_recheck'];
// A date without a zone would be read in the user's own time zone.
const ZONED_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export type NormalizedProposal
  = | { status: 'found'; kind: ProposalKind; request: JsonRecord }
    | { status: 'malformed' }
    /** A tool outside the list proposed a transaction. */
    | { status: 'unsupported' };

const toDeposit = (input: unknown): JsonRecord | null => {
  const deposit = asRecord(input);
  return deposit && hasExactKeys(deposit, DEPOSIT_KEYS) && deposit.status === 'simulated'
    && deposit.requires_wallet_recheck === true
    ? { grossUgnot: deposit.gross_ugnot }
    : null;
};

/**
 * Turns the result of any proposal tool into one request for
 * `parseTransactionRequest`, which checks its values. Null when the message
 * carries no proposal.
 */
export const normalizeProposal = (message: unknown): NormalizedProposal | null => {
  const tool = asRecord(message);
  if (tool?.type !== 'tool' || (tool.status !== undefined && tool.status !== 'success')) return null;
  if (tool.artifact === undefined || tool.artifact === null) return null;

  // The summary is the server's own text. Never read: cards are drawn from the messages.
  const { card_summary: _summary, storage_deposit, ...artifact } = asRecord(tool.artifact) ?? {};
  const kind = PROPOSAL_TOOLS.get(tool.name);
  if (!kind) return artifact.kind === PROPOSAL_KIND ? { status: 'unsupported' } : null;

  const deposit = storage_deposit === undefined ? undefined : toDeposit(storage_deposit);
  if (
    artifact.kind !== PROPOSAL_KIND || !hasExactKeys(artifact, ARTIFACT_KEYS) || deposit === null
    || typeof artifact.expires_at !== 'string' || !ZONED_DATE.test(artifact.expires_at)
  ) {
    return { status: 'malformed' };
  }
  return {
    status: 'found',
    kind,
    request: {
      proposalId: artifact.id,
      chainId: artifact.chain_id,
      owner: artifact.from_address,
      expiresAt: Date.parse(artifact.expires_at),
      messages: artifact.messages,
      ...(deposit ? { storageDeposit: deposit } : {}),
    },
  };
};
