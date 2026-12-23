import { asRecord, JsonRecord } from '../guards';

/** What the AI was asked to prepare. A `wrap` can also hold the swap or order it is for. */
export type ProposalKind = 'transaction' | 'swap' | 'limit' | 'dca' | 'wrap';

// Only labels: a proposal is found by its artifact, so a new service tool needs no release.
const TOOL_KINDS: ReadonlyMap<unknown, ProposalKind> = new Map([
  ['prepare_transaction', 'transaction'],
  ['gnoswap_swap', 'swap'],
  ['gnoswap_limit', 'limit'],
  ['gnoswap_dca', 'dca'],
  ['wrap-gnot', 'wrap'],
]);

const PROPOSAL_ARTIFACT = 'unsigned_transaction';
const SCHEMA_VERSION = 1;
// A date without a zone would be read in the user's own time zone.
const ZONED_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export type NormalizedProposal
  = | { status: 'found'; kind: ProposalKind; knownTool: boolean; request: JsonRecord }
    | { status: 'malformed' }
    /** Made for a newer wallet. */
    | { status: 'unsupported_version' };

const MALFORMED: NormalizedProposal = { status: 'malformed' };

/**
 * Turns the artifact of a successful tool result into one request for
 * `parseTransactionRequest`, which checks the values. Null when the message
 * carries no proposal. Only the artifact's own `kind` counts: the results of
 * other servers are nested below it and are never read.
 */
export const normalizeProposal = (message: unknown): NormalizedProposal | null => {
  const tool = asRecord(message);
  if (tool?.type !== 'tool' || (tool.status !== undefined && tool.status !== 'success')) return null;
  // A proposal tool that refuses to prepare anything sends no artifact.
  if (tool.artifact === undefined || tool.artifact === null) return null;

  const artifact = asRecord(tool.artifact);
  const kind = TOOL_KINDS.get(tool.name);
  if (artifact?.kind !== PROPOSAL_ARTIFACT) return kind ? MALFORMED : null;

  // First, because a later version may change every other field.
  const { schema_version: version = SCHEMA_VERSION } = artifact;
  if (!Number.isInteger(version)) return MALFORMED;
  if (version !== SCHEMA_VERSION) return { status: 'unsupported_version' };

  // Unknown fields beside the messages are dropped here and never reach the wallet.
  const { id, chain_id, from_address, expires_at, messages, storage_deposit } = artifact;
  if (typeof expires_at !== 'string' || !ZONED_DATE.test(expires_at)) return MALFORMED;
  const deposit = asRecord(storage_deposit);
  if (
    storage_deposit !== undefined
    && (deposit?.status !== 'simulated' || deposit.requires_wallet_recheck !== true)
  ) {
    return MALFORMED;
  }
  return {
    status: 'found',
    kind: kind ?? 'transaction',
    knownTool: kind !== undefined,
    request: {
      proposalId: id,
      chainId: chain_id,
      owner: from_address,
      expiresAt: Date.parse(expires_at),
      messages,
      ...(deposit ? { storageDeposit: { grossUgnot: deposit.gross_ugnot } } : {}),
    },
  };
};
