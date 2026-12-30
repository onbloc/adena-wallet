import { readArtifact } from '../artifact';
import { PromptSuggestion, toSuggestion } from '../client/suggestions';
import { asRecord, isPositiveInteger, isStrictLine, isUnsignedAmount, JsonRecord, parseZonedDate } from '../guards';
import { DisplayToken, isSymbol, isTokenDecimals, readDisplayToken, TOKEN_PATH } from './display-token';
import {
  InvalidRequestError,
  InvalidRequestReason,
  parseTransactionRequest,
  TransactionMessage,
  TransactionRequest,
} from './transaction';

/** The declared name of one argument of a realm call, in its position. */
export interface CallArgument {
  name: string;
  role: 'pay' | 'receive_min' | null;
  /** Set for an amount in base units of a token. */
  token: DisplayToken | null;
}

export interface CallDisplay {
  /** Only for a realm the service has registered. */
  app: string | null;
  args: CallArgument[];
}

/** What the service adds for display. It is not part of the request that is signed. */
export interface ProposalDisplay {
  /**
   * The service simulated exactly these messages with success. Without it nothing is
   * wrong with the proposal: a wallet before its first transaction cannot be simulated.
   */
  verification?: { checkedAt: number; blockHeight: number; gasUsed: number };
  /** An estimate in base units; the guaranteed minimum is in the messages. */
  estimatedOutput?: { token: string; amount: string; decimals: number; symbol?: string };
  /** One entry per message; null for a send or when the names are not verified. */
  calls?: (CallDisplay | null)[];
  /** What to offer once it is confirmed, chosen when it was proposed: none depends on the result. */
  nextActions?: PromptSuggestion[];
}

export type ProposalReading
  = | { status: 'valid'; request: TransactionRequest; display: ProposalDisplay }
    /** `unsupported_version`: made for a newer wallet. */
    | { status: 'invalid'; reason: InvalidRequestReason | 'unsupported_version' };

const PROPOSAL_ARTIFACT = 'unsigned_transaction';
const SCHEMA_VERSION = 1;
const MAX_NAME = 64;
const MAX_NEXT_ACTIONS = 2;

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
  const { token, amount, decimals, symbol } = asRecord(input) ?? {};
  return typeof token === 'string' && TOKEN_PATH.test(token) && isUnsignedAmount(amount) && isTokenDecimals(token, decimals)
    ? { token, amount, decimals, ...(isSymbol(symbol) ? { symbol } : {}) }
    : undefined;
};

const readArgument = (input: unknown): CallArgument | null => {
  const { name, role, token } = asRecord(input) ?? {};
  return isStrictLine(name, MAX_NAME)
    ? { name, role: role === 'pay' || role === 'receive_min' ? role : null, token: readDisplayToken(token) }
    : null;
};

/** Names only fit a call with exactly as many arguments as it signs. */
const readCall = (input: unknown, message: TransactionMessage): CallDisplay | null => {
  const call = asRecord(input);
  if (message.type !== '/vm.m_call' || !call || !Array.isArray(call.args)) return null;
  if (call.args.length !== (message.value.args?.length ?? 0)) return null;
  const args = call.args.map(readArgument).filter((arg): arg is CallArgument => arg !== null);
  return args.length === call.args.length ? { app: isStrictLine(call.app, MAX_NAME) ? call.app : null, args } : null;
};

const readCalls = (input: unknown, messages: readonly TransactionMessage[]): ProposalDisplay['calls'] => {
  if (!Array.isArray(input) || input.length !== messages.length) return undefined;
  const calls = messages.map((message, index) => readCall(input[index], message));
  return calls.some(call => call !== null) ? calls : undefined;
};

const readNextActions = (input: unknown): ProposalDisplay['nextActions'] => {
  if (!Array.isArray(input)) return undefined;
  const actions = input.map(toSuggestion).filter((action): action is PromptSuggestion => action !== null);
  return actions.length > 0 ? actions.slice(0, MAX_NEXT_ACTIONS) : undefined;
};

/** An invalid field is left out: it is only shown, so it must not stop a signature. */
const toDisplay = (artifact: JsonRecord, messages: readonly TransactionMessage[]): ProposalDisplay => {
  const verification = readVerification(artifact.verification);
  const estimatedOutput = readEstimatedOutput(artifact.estimated_output);
  const calls = readCalls(artifact.calls, messages);
  const nextActions = readNextActions(artifact.next_actions);
  return {
    ...(verification ? { verification } : {}),
    ...(estimatedOutput ? { estimatedOutput } : {}),
    ...(calls ? { calls } : {}),
    ...(nextActions ? { nextActions } : {}),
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
    return { status: 'valid', request, display: toDisplay(artifact, request.messages) };
  }
  catch (error) {
    if (error instanceof InvalidRequestError) return { status: 'invalid', reason: error.reason };
    throw error;
  }
};
