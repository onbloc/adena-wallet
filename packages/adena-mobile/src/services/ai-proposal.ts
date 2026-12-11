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
  const symbol = typeof token.symbol === 'string' && token.symbol.length <= 256 ? token.symbol : undefined;
  const { decimals } = token;
  const expiresAt = typeof artifact.expires_at === 'string' ? Date.parse(artifact.expires_at) : Number.NaN;

  if ((kind !== 'transfer' && kind !== 'approval') || (token.kind !== 'native' && token.kind !== 'grc20')
    || !id || !chainId || !fromAddress || !counterparty || !key || symbol === undefined
    || typeof decimals !== 'number' || !Number.isInteger(decimals) || decimals < 0 || decimals > 255
    || typeof artifact.amount !== 'string' || !/^[1-9]\d{0,77}$/.test(artifact.amount)
    || Number.isNaN(expiresAt)) {
    return undefined;
  }

  return { kind, id, chainId, fromAddress, token: { kind: token.kind, key, symbol, decimals }, amount: artifact.amount, messages: artifact.messages, expiresAt, counterparty };
};

// JSON with object keys in a fixed order, so two messages are equal when they say the same thing.
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(',')}]`;
  }

  if (isRecord(value)) {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }

  return JSON.stringify(value) ?? 'null';
};

// Whether two lists of messages are the same, down to every argument and every line of a MsgRun's source.
export const sameMessages = (left: readonly unknown[], right: readonly unknown[]): boolean => canonical(left) === canonical(right);
