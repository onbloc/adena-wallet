// What the agent server hands over when the assistant prepares a transaction: the unsigned proposal that travels as the
// tool message's artifact. It is checked field by field and only read for what the user asked for; the wallet then builds
// the transaction itself and signs only if its own messages are exactly the proposal's.
export interface AiProposal {
  kind: 'transfer' | 'approval';
  id: string;
  chainId: string;
  fromAddress: string;
  token: { kind: 'native' | 'grc20'; key: string; symbol: string; decimals: number };
  // Raw integer amount in the token's smallest unit, greater than zero.
  amount: string;
  messages: unknown[];
  // Epoch milliseconds.
  expiresAt: number;
  // The recipient of a transfer, or the spender of an approval.
  counterparty: string;
}

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown, max: number): string | undefined => (typeof value === 'string' && value.length > 0 && value.length <= max ? value : undefined);

export const isPreparedProposal = (name: string, content: string, artifact: unknown): boolean => {
  const kind = name === 'prepare_transfer' ? 'transfer' : name === 'prepare_approve' ? 'approval' : undefined;

  if (!kind || !isRecord(artifact) || artifact.kind !== kind || typeof artifact.id !== 'string') {
    return false;
  }

  try {
    const summary: unknown = JSON.parse(content);

    return isRecord(summary) && summary.status === 'prepared' && summary.kind === kind && summary.proposal_id === artifact.id;
  }
  catch {
    return false;
  }
};

// Reads a proposal, or nothing when it does not have the expected shape.
export const parseProposal = (artifact: unknown): AiProposal | undefined => {
  if (!isRecord(artifact) || !isRecord(artifact.token) || !Array.isArray(artifact.messages)) {
    return undefined;
  }

  const { kind, token } = { kind: artifact.kind, token: artifact.token };
  const id = text(artifact.id, 128);
  const chainId = text(artifact.chain_id, 128);
  const fromAddress = text(artifact.from_address, 128);
  const counterparty = text(kind === 'transfer' ? artifact.to : artifact.spender, 128);
  const key = text(token.key, 512);
  const symbol = text(token.symbol, 256);
  const { decimals } = token;
  const expiresAt = typeof artifact.expires_at === 'string' ? Date.parse(artifact.expires_at) : Number.NaN;

  if ((kind !== 'transfer' && kind !== 'approval') || (token.kind !== 'native' && token.kind !== 'grc20')
    || !id || !chainId || !fromAddress || !counterparty || !key || !symbol
    || typeof decimals !== 'number' || !Number.isInteger(decimals) || decimals < 0 || decimals > 255
    || typeof artifact.amount !== 'string' || !/^[1-9]\d{0,18}$/.test(artifact.amount)
    || BigInt(artifact.amount) > 9_223_372_036_854_775_807n
    || Number.isNaN(expiresAt)) {
    return undefined;
  }

  return { kind, id, chainId, fromAddress, token: { kind: token.kind, key, symbol, decimals }, amount: artifact.amount, messages: artifact.messages, expiresAt, counterparty };
};

// Walk only the wallet-built structure; unexpected fields or array entries fail verification.
const matches = (built: unknown, proposed: unknown): boolean => {
  if (Array.isArray(built)) {
    return Array.isArray(proposed) && built.length === proposed.length && built.every((item, i) => matches(item, proposed[i]));
  }

  if (isRecord(built)) {
    if (!isRecord(proposed)) {
      return false;
    }

    const keys = Object.keys(built);

    return keys.length === Object.keys(proposed).length
      && keys.every(key => Object.prototype.hasOwnProperty.call(proposed, key) && matches(built[key], proposed[key]));
  }

  return built === proposed;
};

export const sameMessages = (built: readonly unknown[], proposed: readonly unknown[]): boolean => matches(built, proposed);
