import { AiRealmCallExecution, AiSessionProposal, AiSwapProposal, AiSwapToken } from '../domain/ai';
import { isTokenPath } from '../resources';
import { actionArtifactKind } from './ai-action-proposal';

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

// An order or liquidity tool counts only when the proposal it handed over ends with the call that tool prepares.
export const isPreparedProposal = (name: string, content: string, artifact: unknown): boolean => {
  const kind = name === 'prepare_transfer' ? 'transfer' : name === 'prepare_approve' ? 'approval' : actionArtifactKind(name, artifact);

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

const REALM = /^gno\.land\/r\/[a-z0-9_][a-z0-9_-]*(?:\/[a-z0-9_][a-z0-9_-]*)+$/;
const IDENTIFIER = /^[A-Za-z_]\w*$/;

export const parseAiSessionProposal = (
  name: string,
  content: string,
  artifact: unknown,
  chainId: string,
  masterAddress: string,
  execution: AiRealmCallExecution | undefined,
  now: number,
): AiSessionProposal | undefined => {
  if (!isRecord(artifact) || artifact.chain_id !== chainId || artifact.from_address !== masterAddress) {
    return undefined;
  }

  const { kind } = artifact;
  const id = text(artifact.id, 32);
  const expiresAt = typeof artifact.expires_at === 'string' ? Date.parse(artifact.expires_at) : Number.NaN;

  if (!id || !/^[a-f0-9]{32}$/.test(id) || !(now < expiresAt && expiresAt <= now + 360_000)) {
    return undefined;
  }

  try {
    const summary: unknown = JSON.parse(content);

    if (!isRecord(summary) || summary.status !== 'prepared' || summary.proposal_id !== id || summary.kind !== kind) {
      return undefined;
    }
  }
  catch {
    return undefined;
  }

  const base = { id, chainId, masterAddress, expiresAt };

  if (name === 'prepare_session' && kind === 'session_create' && chainId === 'onyx-1') {
    const { allow_realms: realms, spend_limit_ugnot: spendLimit, session_lifetime_seconds: lifetimeSeconds } = artifact;

    if (Array.isArray(realms) && realms.length >= 1 && realms.length <= 4 && new Set(realms).size === realms.length
      && realms.every((realm: unknown) => typeof realm === 'string' && realm.length <= 512 && REALM.test(realm))
      && typeof spendLimit === 'string' && /^[1-9]\d{0,6}$/.test(spendLimit) && Number(spendLimit) <= 1_000_000
      && typeof lifetimeSeconds === 'number' && lifetimeSeconds >= 60 && lifetimeSeconds <= 3600 && lifetimeSeconds % 60 === 0) {
      return { ...base, kind, realms, spendLimit, lifetimeSeconds };
    }

    return undefined;
  }

  if (name !== 'prepare_realm_call' || !((kind === 'realm_call' && execution === 'wallet')
    || (kind === 'session_call' && execution === 'session' && chainId === 'onyx-1'))) {
    return undefined;
  }

  const realm = text(artifact.pkg_path, 512);
  const func = text(artifact.func, 256);

  if (!realm || !REALM.test(realm) || !func || !/^[A-Z]\w*$/.test(func) || artifact.send !== ''
    || !Array.isArray(artifact.args) || !Array.isArray(artifact.messages)
    || !matches(['unreviewed_realm_code', 'raw_integers'], artifact.warnings)) {
    return undefined;
  }

  const args: { name: string; type: string; value: string }[] = [];
  const names = new Set<string>();

  for (const arg of artifact.args as unknown[]) {
    if (!isRecord(arg) || typeof arg.name !== 'string' || !IDENTIFIER.test(arg.name) || names.has(arg.name)
      || typeof arg.type !== 'string' || !IDENTIFIER.test(arg.type)
      || typeof arg.value !== 'string' || arg.value.length > 512 || /[\p{Cc}\p{Cf}]/u.test(arg.value)) {
      return undefined;
    }

    names.add(arg.name);
    args.push({ name: arg.name, type: arg.type, value: arg.value });
  }

  const message = {
    type: '/vm.m_call',
    value: { caller: masterAddress, send: '', max_deposit: '', pkg_path: realm, func, args: args.length ? args.map(arg => arg.value) : null },
  };

  return sameMessages([message], artifact.messages) ? { ...base, kind, realm, func, args } : undefined;
};

const positiveInt64 = (value: unknown): value is string => typeof value === 'string'
  && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9_223_372_036_854_775_807n;

const swapToken = (value: unknown): AiSwapToken | undefined => {
  if (!isRecord(value) || typeof value.key !== 'string' || typeof value.symbol !== 'string'
    || !/^[^\p{C}]{1,32}$/u.test(value.symbol) || typeof value.decimals !== 'number'
    || !Number.isInteger(value.decimals) || value.decimals < 0 || value.decimals > 255) {
    return undefined;
  }

  const { key, symbol, decimals } = value;

  if (value.kind === 'native' ? key !== 'ugnot' || decimals !== 6 : value.kind !== 'grc20' || key.length > 512 || !isTokenPath(key)) {
    return undefined;
  }

  return { key, symbol, decimals };
};

export const parseAiSwapProposal = (content: string, artifact: unknown, chainId: string, address: string, now: number): AiSwapProposal | undefined => {
  if (!isRecord(artifact) || artifact.kind !== 'swap' || artifact.chain_id !== chainId || artifact.from_address !== address
    || typeof artifact.id !== 'string' || !/^[a-f0-9]{32}$/.test(artifact.id)) {
    return undefined;
  }

  const { id, amount_in: amountIn, estimated_amount_out: estimatedOut, side } = artifact;
  const expiresAt = typeof artifact.expires_at === 'string' ? Date.parse(artifact.expires_at) : Number.NaN;
  const input = swapToken(artifact.input_token);
  const output = swapToken(artifact.output_token);

  if (!input || !output || output.key === 'ugnot' || input.key === output.key
    || !(expiresAt > now && expiresAt <= now + 360_000) || artifact.deadline !== expiresAt / 1000
    || !positiveInt64(amountIn) || !positiveInt64(estimatedOut) || artifact.slippage_bps !== 50
    || (side !== undefined && side !== 'exact_in' && side !== 'exact_out')) {
    return undefined;
  }

  try {
    const summary: unknown = JSON.parse(content);

    if (!isRecord(summary) || summary.status !== 'prepared' || summary.kind !== 'swap' || summary.proposal_id !== id) {
      return undefined;
    }
  }
  catch {
    return undefined;
  }

  // The swap screen independently obtains a quote and builds the transaction.
  const common = { id, expiresAt, input, output, amountIn, estimatedOut, canUnwrap: output.key === 'gno.land/r/gnoland/wugnot.wugnot' };
  const slippage = BigInt(side === 'exact_out' ? amountIn : estimatedOut) * 50n / 10_000n;

  if (side === 'exact_out') {
    const { amount_out_target: target, maximum_amount_in: maximumIn, output_rounding_tolerance: tolerance } = artifact;

    // The router allows at most seven routes with three pools each.
    if (target !== estimatedOut || artifact.estimated_amount_in !== amountIn || artifact.minimum_amount_out != null
      || !positiveInt64(maximumIn) || BigInt(maximumIn) !== BigInt(amountIn) + slippage
      || typeof tolerance !== 'number' || !Number.isInteger(tolerance) || tolerance < 1 || tolerance > 21 || BigInt(target) <= BigInt(tolerance)) {
      return undefined;
    }

    return { ...common, minimumOut: (BigInt(target) - BigInt(tolerance)).toString(), exactOut: { maximumIn } };
  }

  const minimumOut = artifact.minimum_amount_out;

  if (!positiveInt64(minimumOut) || BigInt(minimumOut) !== BigInt(estimatedOut) - slippage) {
    return undefined;
  }

  return { ...common, minimumOut };
};
