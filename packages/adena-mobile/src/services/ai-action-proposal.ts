import { AiActionKind, AiActionRow } from '../domain/ai';
import { Token } from '../domain/token';
import { GnoMessage, GnoMessageType } from '../repositories/chain/gno/gno-messages';
import { isTokenPath } from '../resources';
import { formatTokenAmount } from '../utils/amount';
import { BigNumber } from '../utils/big-number';
import { isRecord, Json } from './ai-json';

// GnoSwap orders and liquidity as the agent server prepares them. Only the call a proposal ends with is read, and only for
// the values the user chose; every message, including the optional approve and wrap, is rebuilt from those values so that
// the wallet signs its own transaction, never the server's. Anything outside the lists below is refused.
export const LIMIT = { path: 'gno.land/r/gnoswap/order/limit', address: 'g18ntft4q6hf9pzjcp0aupgdyku0lcdgqcrcq4se' };
export const DCA = { path: 'gno.land/r/gnoswap/order/dca', address: 'g1t2am5k2200zr0nyqnc2hc6hd0ye50l52pngam3' };
export const STAKER = { path: 'gno.land/r/gnoswap/staker', address: 'g1q6d4ns7zkr492rgl0pcgf5ajaf2dlz0nnptky3' };
export const POOL = { path: 'gno.land/r/gnoswap/pool', address: 'g1dexaf6aqkkyr9yfy9d5up69lsn7ra80af34g5v' };
export const POSITION_PATH = 'gno.land/r/gnoswap/position';
const GNFT_PATH = 'gno.land/r/gnoswap/gnft';

export const WUGNOT_PATH = 'gno.land/r/gnoland/wugnot';
export const WUGNOT_KEY = `${WUGNOT_PATH}.wugnot`;

const SPENDERS: Record<string, string> = { [LIMIT.address]: 'limit orders', [DCA.address]: 'DCA orders', [POOL.address]: 'liquidity positions' };

const MAX_INT64 = 9_223_372_036_854_775_807n;
const MAX_UINT64 = 18_446_744_073_709_551_615n;
const MAX_UINT32 = 4_294_967_295n;
// The liquidity of one call: 2^127 - 1.
const MAX_LIQUIDITY = 170_141_183_460_469_231_731_687_303_715_884_105_727n;
const MAX_TICK = 887_272n;
// The smallest amount wugnot accepts for a deposit.
const MIN_DEPOSIT = 1000n;
// Year 9999: an order that expires later is not a date.
const MAX_EXPIRY = 253_402_300_799n;

// An increase names the position, not its pool: the pool's tokens and fee come from the node, not from the proposal.
type LpIncrease = { action: 'lp_increase'; positionId: bigint; amount0: bigint; amount1: bigint; min0: bigint; min1: bigint; deadline: bigint };

export type ActionIntent
  = | { action: 'limit_order'; tokenIn: string; tokenOut: string; making: bigint; taking: bigint; slippageBps: bigint; expiry: bigint; baseToken: string }
    | { action: 'dca_order'; tokenIn: string; tokenOut: string; interval: bigint; slotOffset: bigint; amount: bigint; count: bigint }
    | { action: 'order_cancel'; path: string; orderId: bigint }
    | { action: 'dca_claim'; orderId: bigint }
    | { action: 'lp_open'; token0: string; token1: string; fee: bigint; tickLower: bigint; tickUpper: bigint; amount0: bigint; amount1: bigint; min0: bigint; min1: bigint; deadline: bigint }
    | (LpIncrease & { token0: string; token1: string; fee: bigint })
    | { action: 'lp_remove'; positionId: bigint; liquidity: bigint; min0: bigint; min1: bigint; deadline: bigint }
    | { action: 'lp_stake' | 'lp_unstake' | 'lp_collect_fees' | 'lp_claim_rewards'; positionId: bigint };

// What the proposal's call says, before an increase has its pool.
export type ParsedIntent = Exclude<ActionIntent, { action: 'lp_increase' }> | LpIncrease;

const isKey = (value: string): boolean => value.length <= 512 && isTokenPath(value);

// Canonical decimal text only: no sign on zero, no leading zeros, no spaces or exponent.
const INTEGER = /^(?:0|-?[1-9]\d{0,38})$/;

const integer = (value: string, min: bigint, max: bigint): bigint | undefined => {
  if (!INTEGER.test(value)) {
    return undefined;
  }

  const parsed = BigInt(value);

  return parsed >= min && parsed <= max ? parsed : undefined;
};

// Two int64 amounts of which at least one is positive.
const pair = (first: string, second: string): [bigint, bigint] | undefined => {
  const a = integer(first, 0n, MAX_INT64);
  const b = integer(second, 0n, MAX_INT64);

  return a === undefined || b === undefined || a + b === 0n ? undefined : [a, b];
};

const parseLimit = (args: string[]): ActionIntent | undefined => {
  const [tokenIn, tokenOut, , , , , baseToken] = args;
  const making = integer(args[2], 1n, MAX_INT64);
  const taking = integer(args[3], 1n, MAX_INT64);
  const slippageBps = integer(args[4], 0n, 10_000n);
  const expiry = integer(args[5], 1n, MAX_EXPIRY);

  if (!isKey(tokenIn) || !isKey(tokenOut) || tokenIn === tokenOut || (baseToken !== tokenIn && baseToken !== tokenOut)
    || making === undefined || taking === undefined || slippageBps === undefined || expiry === undefined) {
    return undefined;
  }

  return { action: 'limit_order', tokenIn, tokenOut, making, taking, slippageBps, expiry, baseToken };
};

const parseDca = (args: string[]): ActionIntent | undefined => {
  const [tokenIn, tokenOut] = args;
  const interval = integer(args[2], 1n, MAX_INT64);
  const slotOffset = integer(args[3], 0n, MAX_INT64);
  const amount = integer(args[4], 1n, MAX_INT64);
  const count = integer(args[5], 1n, MAX_INT64);

  if (!isKey(tokenIn) || !isKey(tokenOut) || tokenIn === tokenOut || interval === undefined || slotOffset === undefined
    || amount === undefined || count === undefined || slotOffset >= interval || amount * count > MAX_INT64) {
    return undefined;
  }

  return { action: 'dca_order', tokenIn, tokenOut, interval, slotOffset, amount, count };
};

const parseCancel = (path: string) => (args: string[]): ActionIntent | undefined => {
  const orderId = integer(args[0], 0n, MAX_UINT64);

  return orderId === undefined ? undefined : { action: 'order_cancel', path, orderId };
};

const parseClaim = (args: string[]): ActionIntent | undefined => {
  const orderId = integer(args[0], 0n, MAX_UINT64);

  return orderId === undefined ? undefined : { action: 'dca_claim', orderId };
};

const parseOpen = (args: string[]): ActionIntent | undefined => {
  const [token0, token1] = args;
  const fee = integer(args[2], 1n, MAX_UINT32);
  const tickLower = integer(args[3], -MAX_TICK, MAX_TICK);
  const tickUpper = integer(args[4], -MAX_TICK, MAX_TICK);
  const amounts = pair(args[5], args[6]);
  const mins = pair(args[7], args[8]);
  const deadline = integer(args[9], 1n, MAX_INT64);

  // The pool orders its tokens by key.
  if (!isKey(token0) || !isKey(token1) || token0 >= token1 || fee === undefined || tickLower === undefined || tickUpper === undefined
    || tickLower >= tickUpper || !amounts || !mins || mins[0] > amounts[0] || mins[1] > amounts[1] || deadline === undefined) {
    return undefined;
  }

  return { action: 'lp_open', token0, token1, fee, tickLower, tickUpper, amount0: amounts[0], amount1: amounts[1], min0: mins[0], min1: mins[1], deadline };
};

const parseIncrease = (args: string[]): LpIncrease | undefined => {
  const positionId = integer(args[0], 0n, MAX_UINT64);
  const amounts = pair(args[1], args[2]);
  const mins = pair(args[3], args[4]);
  const deadline = integer(args[5], 1n, MAX_INT64);

  if (positionId === undefined || !amounts || !mins || mins[0] > amounts[0] || mins[1] > amounts[1] || deadline === undefined) {
    return undefined;
  }

  return { action: 'lp_increase', positionId, amount0: amounts[0], amount1: amounts[1], min0: mins[0], min1: mins[1], deadline };
};

const parseRemove = (args: string[]): ActionIntent | undefined => {
  const positionId = integer(args[0], 0n, MAX_UINT64);
  const liquidity = integer(args[1], 1n, MAX_LIQUIDITY);
  const mins = pair(args[2], args[3]);
  const deadline = integer(args[4], 1n, MAX_INT64);

  return positionId === undefined || liquidity === undefined || !mins || deadline === undefined
    ? undefined
    : { action: 'lp_remove', positionId, liquidity, min0: mins[0], min1: mins[1], deadline };
};

const parsePosition = (action: 'lp_stake' | 'lp_unstake' | 'lp_collect_fees' | 'lp_claim_rewards') => (args: string[]): ActionIntent | undefined => {
  const positionId = integer(args[0], 0n, MAX_UINT64);

  return positionId === undefined ? undefined : { action, positionId };
};

// The staker takes a second argument, the referrer, which is always empty.
const parseStake = (args: string[]): ActionIntent | undefined => (args[1] === '' ? parsePosition('lp_stake')(args) : undefined);

type ArtifactKind = 'limit_order' | 'dca_order' | 'lp_position';

interface CallSpec {
  kind: ArtifactKind;
  action: AiActionKind;
  // The proposal's own `action` field; only liquidity proposals have one.
  lp?: string;
  args: number;
  parse: (args: string[]) => ParsedIntent | undefined;
}

// The call each proposal ends with, by realm and function. A key holds a space, so no inherited property can match it.
const SPECS: Partial<Record<string, CallSpec>> = {
  [`${LIMIT.path} CreateOrder`]: { kind: 'limit_order', action: 'limit_order', args: 7, parse: parseLimit },
  [`${DCA.path} CreateOrder`]: { kind: 'dca_order', action: 'dca_order', args: 6, parse: parseDca },
  [`${LIMIT.path} CancelOrder`]: { kind: 'limit_order', action: 'order_cancel', args: 1, parse: parseCancel(LIMIT.path) },
  [`${DCA.path} CancelOrder`]: { kind: 'dca_order', action: 'order_cancel', args: 1, parse: parseCancel(DCA.path) },
  [`${DCA.path} Claim`]: { kind: 'dca_order', action: 'dca_claim', args: 1, parse: parseClaim },
  [`${POSITION_PATH} Mint`]: { kind: 'lp_position', action: 'lp_open', lp: 'open', args: 12, parse: parseOpen },
  [`${POSITION_PATH} IncreaseLiquidity`]: { kind: 'lp_position', action: 'lp_increase', lp: 'increase', args: 6, parse: parseIncrease },
  [`${POSITION_PATH} DecreaseLiquidity`]: { kind: 'lp_position', action: 'lp_remove', lp: 'remove', args: 5, parse: parseRemove },
  [`${STAKER.path} StakeToken`]: { kind: 'lp_position', action: 'lp_stake', lp: 'stake', args: 2, parse: parseStake },
  [`${STAKER.path} UnStakeToken`]: { kind: 'lp_position', action: 'lp_unstake', lp: 'unstake', args: 1, parse: parsePosition('lp_unstake') },
  [`${POSITION_PATH} CollectFee`]: { kind: 'lp_position', action: 'lp_collect_fees', lp: 'collect_fees', args: 1, parse: parsePosition('lp_collect_fees') },
  [`${STAKER.path} CollectReward`]: { kind: 'lp_position', action: 'lp_claim_rewards', lp: 'claim_rewards', args: 1, parse: parsePosition('lp_claim_rewards') },
};

const TOOL_ACTIONS: Partial<Record<string, AiActionKind>> = {
  prepare_limit_order: 'limit_order',
  prepare_dca_order: 'dca_order',
  prepare_cancel_order: 'order_cancel',
  prepare_claim_dca: 'dca_claim',
  prepare_add_liquidity: 'lp_open',
  prepare_increase_liquidity: 'lp_increase',
  prepare_remove_liquidity: 'lp_remove',
  prepare_stake_lp: 'lp_stake',
  prepare_unstake_lp: 'lp_unstake',
  prepare_collect_lp_fees: 'lp_collect_fees',
  prepare_claim_staking_rewards: 'lp_claim_rewards',
};

export const isActionArtifact = (artifact: unknown): boolean =>
  isRecord(artifact) && (artifact.kind === 'limit_order' || artifact.kind === 'dca_order' || artifact.kind === 'lp_position');

interface Call { pkgPath: string; func: string; args: string[] | null }

const readCall = (message: unknown): Call | undefined => {
  if (!isRecord(message) || message.type !== GnoMessageType.VM_CALL || !isRecord(message.value)) {
    return undefined;
  }

  const { pkg_path: pkgPath, func, args } = message.value;

  if (typeof pkgPath !== 'string' || typeof func !== 'string'
    || (args !== null && !(Array.isArray(args) && args.every((arg: unknown) => typeof arg === 'string')))) {
    return undefined;
  }

  return { pkgPath, func, args };
};

// What the proposal's last call is, provided the proposal says the same.
const classify = (artifact: unknown): { artifact: Json; spec: CallSpec; args: string[] } | undefined => {
  if (!isRecord(artifact) || !Array.isArray(artifact.messages)) {
    return undefined;
  }

  const call = readCall(artifact.messages[artifact.messages.length - 1]);
  const spec = call && SPECS[`${call.pkgPath} ${call.func}`];

  return call?.args && spec && artifact.kind === spec.kind && artifact.action === spec.lp && call.args.length === spec.args
    ? { artifact, spec, args: call.args }
    : undefined;
};

// The artifact kind a prepare tool may hand over, when the proposal really is the call that tool prepares.
export const actionArtifactKind = (name: string, artifact: unknown): ArtifactKind | undefined => {
  const found = classify(artifact);

  return found && TOOL_ACTIONS[name] === found.spec.action ? found.spec.kind : undefined;
};

export interface ActionProposal {
  id: string;
  chainId: string;
  fromAddress: string;
  // Epoch milliseconds.
  expiresAt: number;
  messages: unknown[];
  intent: ParsedIntent;
}

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|\+00:00)$/;

// Reads a proposal, or nothing when it does not have the expected shape or its values are out of bounds.
export const parseActionProposal = (artifact: unknown): ActionProposal | undefined => {
  const found = classify(artifact);

  if (!found) {
    return undefined;
  }

  const { artifact: record, spec, args } = found;
  const { id, chain_id: chainId, from_address: fromAddress, expires_at: expiresText } = record;
  const expiresAt = typeof expiresText === 'string' && ISO_UTC.test(expiresText) ? Date.parse(expiresText) : Number.NaN;
  const intent = spec.parse(args);

  if (!intent || typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id) || typeof chainId !== 'string' || typeof fromAddress !== 'string'
    || Number.isNaN(expiresAt) || !Array.isArray(record.messages)) {
    return undefined;
  }

  // A liquidity proposal names the position it acts on, except one that opens a position.
  if (spec.kind === 'lp_position' && (record.position_id ?? null) !== ('positionId' in intent ? intent.positionId.toString() : null)) {
    return undefined;
  }

  // The deadline is the proposal's own expiry; a limit order outlives the proposal that creates it.
  const expiresMs = BigInt(expiresAt);

  if (('deadline' in intent && intent.deadline * 1000n !== expiresMs) || (intent.action === 'limit_order' && intent.expiry * 1000n < expiresMs)) {
    return undefined;
  }

  return { id, chainId, fromAddress, expiresAt, messages: record.messages, intent };
};

const call = (caller: string, pkgPath: string, func: string, args: string[] | null, send = ''): GnoMessage => ({
  type: GnoMessageType.VM_CALL,
  value: { caller, send, max_deposit: '', pkg_path: pkgPath, func, args },
});

// wugnot's own Approve, which swaps and orders use for wrapped GNOT whether or not the token list names a route.
export const wugnotApprove = (caller: string, spender: string, amount: bigint): GnoMessage => call(caller, WUGNOT_PATH, 'Approve', [spender, amount.toString()]);

// What a message list of the transaction is made of, with the line the review shows for it.
export interface Piece {
  message: unknown;
  step: string;
  // Raw ugnot the message sends.
  send?: bigint;
}

export type TokenInfo = Pick<Token, 'id' | 'symbol' | 'decimals'>;
export type Tokens = Readonly<Record<string, TokenInfo>>;

const amountText = (token: TokenInfo, amount: bigint): string => `${formatTokenAmount(amount.toString(), token.decimals)} ${token.symbol}`;

// The token keys whose symbol and decimals the review needs.
export const tokenKeys = (intent: ActionIntent): string[] => {
  switch (intent.action) {
    case 'limit_order':
    case 'dca_order':
      return [intent.tokenIn, intent.tokenOut];
    case 'lp_open':
    case 'lp_increase':
      return [intent.token0, intent.token1];
    default:
      return [];
  }
};

// What the call has to be funded with before it runs, in order.
export interface Funding { key: string; amount: bigint; spender: string }

export const fundingOf = (intent: ActionIntent): Funding[] => {
  switch (intent.action) {
    case 'limit_order':
      return [{ key: intent.tokenIn, amount: intent.making, spender: LIMIT.address }];
    case 'dca_order':
      return [{ key: intent.tokenIn, amount: intent.amount * intent.count, spender: DCA.address }];
    // The pool takes token0 and token1 in the order of its key; a side of zero is skipped.
    case 'lp_open':
    case 'lp_increase':
      return [{ key: intent.token0, amount: intent.amount0, spender: POOL.address }, { key: intent.token1, amount: intent.amount1, spender: POOL.address }]
        .filter(step => step.amount > 0n);
    default:
      return [];
  }
};

export const approvePieces = (messages: unknown[], token: TokenInfo, funding: Funding): Piece[] => {
  const step = `Approve ${amountText(token, funding.amount)} for ${SPENDERS[funding.spender]}`;

  return messages.map(message => ({ message, step }));
};

// Wrapping is the one message that sends the account's own coins: at least the minimum, and only into wugnot.
export const wrapPiece = (caller: string, funding: Funding, native: TokenInfo, wrapped: TokenInfo): Piece | undefined => (
  funding.key === WUGNOT_KEY && funding.amount >= MIN_DEPOSIT
    ? {
        message: call(caller, WUGNOT_PATH, 'Deposit', null, `${funding.amount}ugnot`),
        step: `Wrap ${amountText(native, funding.amount)} into ${wrapped.symbol}`,
        send: funding.amount,
      }
    : undefined
);

const SECONDS = [['day', 86_400n], ['hour', 3600n], ['minute', 60n]] as const;

const duration = (seconds: bigint): string => {
  const [name, size] = seconds === 0n ? ['second', 1n] : (SECONDS.find(([, unit]) => seconds % unit === 0n) ?? ['second', 1n]);
  const count = seconds / size;

  return `${count} ${name}${count === 1n ? '' : 's'}`;
};

const percent = (basisPoints: bigint, base: number): string => `${Number(basisPoints) / base}%`;

const utc = (seconds: bigint): string => `${new Date(Number(seconds) * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

// How much of `quote` one `base` is worth in this order.
const price = (quoteAmount: bigint, quote: TokenInfo, baseAmount: bigint, base: TokenInfo): string =>
  new BigNumber(quoteAmount.toString()).shiftedBy(-quote.decimals).dividedBy(new BigNumber(baseAmount.toString()).shiftedBy(-base.decimals)).precision(6).toFixed();

// A token and its amount with the key that identifies it; `native` when the transaction wraps the coin it pays with.
const tokenRow = (label: string, tokens: Tokens, key: string, amount: bigint, native?: TokenInfo): AiActionRow => ({
  label,
  value: native ? `${amountText(native, amount)}, wrapped into ${tokens[key].symbol}\n${key}` : `${amountText(tokens[key], amount)}\n${key}`,
  multiline: true,
});

const rawAmounts = (label: string, first: bigint, second: bigint): AiActionRow[] => [
  { label: `${label} token 0 (base units)`, value: first.toString() },
  { label: `${label} token 1 (base units)`, value: second.toString() },
];

const positionRow = (positionId: bigint): AiActionRow => ({ label: 'Position', value: `#${positionId}` });

const UNKNOWN_TOKENS = 'The proposal does not name the position\'s tokens, so the amounts are shown in their smallest units.';

export interface ActionReview { title: string; rows: AiActionRow[]; notices: string[] }

// What the user agrees to, from the values the wallet checked. `wrapped` is the native coin when the transaction wraps it.
export const describeAction = (intent: ActionIntent, tokens: Tokens, wrapped?: TokenInfo): ActionReview => {
  const wrapNotice = wrapped ? ['Your GNOT is wrapped into WGNOT by this transaction.'] : [];
  const unusedNotice = wrapped ? [...wrapNotice, 'Wrapped GNOT the pool does not use stays in your account as WGNOT.'] : [];

  switch (intent.action) {
    case 'limit_order': {
      const [input, output] = [tokens[intent.tokenIn], tokens[intent.tokenOut]];
      const sell = intent.baseToken === intent.tokenIn;
      const [base, quote] = sell ? [input, output] : [output, input];
      const [quoteAmount, baseAmount] = sell ? [intent.taking, intent.making] : [intent.making, intent.taking];

      return {
        title: 'Create limit order',
        rows: [
          { label: 'Order', value: `${sell ? 'Sell' : 'Buy'} ${base.symbol}` },
          tokenRow('You pay', tokens, intent.tokenIn, intent.making, wrapped),
          tokenRow('Target receive', tokens, intent.tokenOut, intent.taking),
          { label: 'Limit price', value: `1 ${base.symbol} = ${price(quoteAmount, quote, baseAmount, base)} ${quote.symbol}` },
          { label: 'Slippage', value: percent(intent.slippageBps, 100) },
          { label: 'Order expires', value: utc(intent.expiry) },
        ],
        notices: ['What you pay is held in escrow until the order fills, expires or you cancel it.', 'The order may fill in part, or not at all.', ...wrapNotice],
      };
    }

    case 'dca_order': {
      const total = intent.amount * intent.count;

      return {
        title: 'Create DCA order',
        rows: [
          tokenRow('Sell each round', tokens, intent.tokenIn, intent.amount, wrapped),
          { label: 'Buy', value: `${tokens[intent.tokenOut].symbol}\n${intent.tokenOut}`, multiline: true },
          { label: 'Rounds', value: intent.count.toString() },
          { label: 'Every', value: duration(intent.interval) },
          { label: 'Slot offset (UTC)', value: duration(intent.slotOffset) },
          { label: 'Total escrowed', value: amountText(tokens[intent.tokenIn], total) },
        ],
        notices: ['The total for every round is held in escrow when the order is created.', 'Later rounds trade at the market price of their time; it is not guaranteed.', ...wrapNotice],
      };
    }

    case 'order_cancel': {
      const limit = intent.path === LIMIT.path;

      return {
        title: limit ? 'Cancel limit order' : 'Cancel DCA order',
        rows: [{ label: 'Type', value: limit ? 'Limit order' : 'DCA order' }, { label: 'Order ID', value: intent.orderId.toString() }],
        notices: ['What is still held in escrow for the order comes back to your account.'],
      };
    }

    case 'dca_claim':
      return {
        title: 'Claim DCA order',
        rows: [{ label: 'Type', value: 'DCA order' }, { label: 'Order ID', value: intent.orderId.toString() }],
        notices: ['The output claimed is what the executed rounds have produced so far; it is not known until the transaction runs.'],
      };
    case 'lp_open':
    case 'lp_increase': {
      const [token0, token1] = [tokens[intent.token0], tokens[intent.token1]];

      return {
        title: intent.action === 'lp_open' ? 'Add liquidity' : 'Increase liquidity',
        rows: [
          ...(intent.action === 'lp_increase' ? [positionRow(intent.positionId)] : []),
          { label: 'Pool', value: `${token0.symbol} / ${token1.symbol}, ${percent(intent.fee, 10_000)} fee` },
          tokenRow('Up to', tokens, intent.token0, intent.amount0, intent.token0 === WUGNOT_KEY ? wrapped : undefined),
          tokenRow('And up to', tokens, intent.token1, intent.amount1, intent.token1 === WUGNOT_KEY ? wrapped : undefined),
          { label: `Minimum ${token0.symbol}`, value: amountText(token0, intent.min0) },
          { label: `Minimum ${token1.symbol}`, value: amountText(token1, intent.min1) },
          ...(intent.action === 'lp_open' ? [{ label: 'Ticks', value: `${intent.tickLower} to ${intent.tickUpper}` }] : []),
        ],
        notices: ['The pool takes only what the range needs, up to the amounts above; the rest stays in your account.', 'Token approvals can remain after the transaction.', ...unusedNotice],
      };
    }

    case 'lp_remove':
      return {
        title: 'Remove liquidity',
        rows: [positionRow(intent.positionId), { label: 'Liquidity to remove', value: intent.liquidity.toString() }, ...rawAmounts('Minimum', intent.min0, intent.min1)],
        notices: [UNKNOWN_TOKENS],
      };
    case 'lp_stake':
      return {
        title: 'Stake position',
        rows: [positionRow(intent.positionId)],
        notices: ['The position\'s NFT moves to the staker and cannot be transferred until you unstake it.'],
      };
    case 'lp_unstake':
      return {
        title: 'Unstake position',
        rows: [positionRow(intent.positionId)],
        notices: ['The position\'s NFT returns to your account. Rewards are not paid by this transaction.'],
      };
    case 'lp_collect_fees':
      return { title: 'Collect fees', rows: [positionRow(intent.positionId)], notices: ['What you receive depends on the fees the position has earned.'] };
    case 'lp_claim_rewards':
      return {
        title: 'Claim staking rewards',
        rows: [positionRow(intent.positionId)],
        notices: ['Rewards can be reduced by warm-up penalties and a staking reward fee.'],
      };
  }
};

// The messages of the call itself with the line the review shows for each, built from the values the wallet checked.
export const actionPieces = (intent: ActionIntent, caller: string, tokens: Tokens): Piece[] => {
  const one = (message: GnoMessage, step: string): Piece[] => [{ message, step }];

  switch (intent.action) {
    case 'limit_order':
      return one(
        call(caller, LIMIT.path, 'CreateOrder', [intent.tokenIn, intent.tokenOut, intent.making, intent.taking, intent.slippageBps, intent.expiry, intent.baseToken].map(String)),
        `Create limit order: pay ${amountText(tokens[intent.tokenIn], intent.making)} for ${amountText(tokens[intent.tokenOut], intent.taking)}`,
      );
    case 'dca_order':
      return one(
        call(caller, DCA.path, 'CreateOrder', [intent.tokenIn, intent.tokenOut, intent.interval, intent.slotOffset, intent.amount, intent.count].map(String)),
        `Create DCA order: ${amountText(tokens[intent.tokenIn], intent.amount)} every ${duration(intent.interval)}, ${intent.count} rounds`,
      );
    case 'order_cancel':
      return one(call(caller, intent.path, 'CancelOrder', [intent.orderId.toString()]), `Cancel ${intent.path === LIMIT.path ? 'limit' : 'DCA'} order ${intent.orderId}`);
    case 'dca_claim':
      return one(call(caller, DCA.path, 'Claim', [intent.orderId.toString()]), `Claim DCA order ${intent.orderId}`);
    case 'lp_open':
      return one(
        call(caller, POSITION_PATH, 'Mint', [
          intent.token0, intent.token1, intent.fee, intent.tickLower, intent.tickUpper, intent.amount0, intent.amount1, intent.min0, intent.min1, intent.deadline, caller, '',
        ].map(String)),
        `Add liquidity to the ${tokens[intent.token0].symbol} / ${tokens[intent.token1].symbol} pool`,
      );
    case 'lp_increase':
      return one(
        call(caller, POSITION_PATH, 'IncreaseLiquidity', [intent.positionId, intent.amount0, intent.amount1, intent.min0, intent.min1, intent.deadline].map(String)),
        `Increase liquidity of position #${intent.positionId}`,
      );
    case 'lp_remove':
      return one(
        call(caller, POSITION_PATH, 'DecreaseLiquidity', [intent.positionId, intent.liquidity, intent.min0, intent.min1, intent.deadline].map(String)),
        `Remove liquidity from position #${intent.positionId}`,
      );
    case 'lp_stake':
      return [
        { message: call(caller, GNFT_PATH, 'Approve', [STAKER.address, intent.positionId.toString()]), step: `Approve position #${intent.positionId} for the staker` },
        ...one(call(caller, STAKER.path, 'StakeToken', [intent.positionId.toString(), '']), `Stake position #${intent.positionId}`),
      ];
    case 'lp_unstake':
      return one(call(caller, STAKER.path, 'UnStakeToken', [intent.positionId.toString()]), `Unstake position #${intent.positionId}`);
    case 'lp_collect_fees':
      return one(call(caller, POSITION_PATH, 'CollectFee', [intent.positionId.toString()]), `Collect fees of position #${intent.positionId}`);
    case 'lp_claim_rewards':
      return one(call(caller, STAKER.path, 'CollectReward', [intent.positionId.toString()]), `Claim staking rewards of position #${intent.positionId}`);
  }
};
