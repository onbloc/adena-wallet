import type { ProposalDisplay, TransactionMessage, TransactionRequest } from '@adena-wallet/ai-sdk';
import { GNOT_TOKEN } from '@common/constants/token.constant';

import { GNOSWAP_NAMESPACE, ROUTER_ADDRESS, ROUTER_PATH, tokenPath, WRAPPED_GNOT } from './schedule-swap';
import type { TokenLookup } from './transaction-text';

export type SignedCall = Extract<TransactionMessage, { type: '/vm.m_call' }>['value'];
export type CallDisplay = NonNullable<NonNullable<ProposalDisplay['calls']>[number]>;
/** `complete` is false once a token was dropped; then no argument may be left out of view. */
export type SignedCallDisplay = CallDisplay & { complete: boolean };

type Messages = Pick<TransactionRequest, 'messages'>;

const WRAPPER = tokenPath(WRAPPED_GNOT);
/** A collection has the shape of a token, but its number names an item. */
const NFT_COLLECTION = `${GNOSWAP_NAMESPACE}gnft`;

/** The app of a realm the wallet knows itself; null for any other, whatever the service says of it. */
export const knownApp = (path: string): string | null => {
  if (path.startsWith(GNOSWAP_NAMESPACE)) return 'GnoSwap';
  return path === WRAPPER ? 'Gno.land' : null;
};

export const isAmount = (value: string): boolean => /^\d+$/.test(value);
export const isAddressText = (value: string): boolean => /^g1[a-z0-9]{38}$/.test(value);

/** The wrapper counts like GNOT, also before the wallet has loaded its token list. */
export const withWrappedGnot = (tokens: TokenLookup): TokenLookup => path =>
  tokens(path) ?? (path === WRAPPED_GNOT ? { symbol: 'wugnot', decimals: GNOT_TOKEN.decimals } : null);

/** The ugnot a message turns into wugnot; null unless it does exactly that. */
export const wrappedUgnot = ({ type, value }: TransactionMessage): string | null =>
  type === '/vm.m_call' && value.pkg_path === WRAPPER && value.func === 'Deposit' && !value.args?.length
    ? /^(\d+)ugnot$/.exec(value.send)?.[1] ?? null
    : null;

/** What a message lets another address spend, whatever it sends along; null for any other shape. */
export const approvalOf = ({ type, value }: TransactionMessage): { spender: string; amount: string } | null => {
  if (type !== '/vm.m_call' || value.pkg_path === NFT_COLLECTION) return null;
  if (value.func !== 'Approve' || value.args?.length !== 2) return null;
  const [spender, amount] = value.args;
  return isAddressText(spender) && isAmount(amount) ? { spender, amount } : null;
};

/** Who a GRC20 `Transfer(to, amount)` pays, whatever it sends along; null for any other message. */
export const transferRecipient = ({ type, value }: TransactionMessage): string | null =>
  type === '/vm.m_call' && value.func === 'Transfer' && value.args?.length === 2 && isAddressText(value.args[0])
    ? value.args[0]
    : null;

type Role = CallDisplay['args'][number]['role'];

type RouterAmounts = Record<number, { role: Role; token: number } | undefined>;

/** The amounts of the router by position, each in the token of the argument at `token`. Known to the wallet. */
const ROUTER_AMOUNTS = new Map<string, RouterAmounts>([
  ['ExactInSwapRoute', { 2: { role: 'pay', token: 0 }, 5: { role: 'receive_min', token: 1 } }],
  ['ExactOutSwapRoute', { 2: { role: 'receive_min', token: 1 }, 5: { role: null, token: 0 } }],
  ['ExactInSingleSwapRoute', { 2: { role: 'pay', token: 0 }, 4: { role: 'receive_min', token: 1 } }],
  ['ExactOutSingleSwapRoute', { 2: { role: 'receive_min', token: 1 }, 4: { role: null, token: 0 } }],
]);

const routerAmounts = ({ pkg_path, func }: SignedCall): RouterAmounts | null =>
  (pkg_path === ROUTER_PATH ? ROUTER_AMOUNTS.get(func) ?? null : null);

/** A price limit lets a single-hop swap stop early, so its exact amount is only a limit. */
const stopsAtPriceLimit = ({ func, args }: SignedCall): boolean =>
  (func === 'ExactInSingleSwapRoute' || func === 'ExactOutSingleSwapRoute') && !/^0+$/.test(args?.[5] ?? '');

/**
 * The least a router swap gives and the token of it, as signed; the wallet reads both itself.
 * Null when it signs none, also for a fixed output it may stop short of.
 */
export const signedMinimum = (call: SignedCall): { raw: string; path: string } | null => {
  if (call.func === 'ExactOutSingleSwapRoute' && stopsAtPriceLimit(call)) return null;
  const [position, amount] = Object.entries(routerAmounts(call) ?? {})
    .find(([, known]) => known?.role === 'receive_min') ?? [];
  const raw = call.args?.[Number(position)] ?? '';
  const path = amount && call.args?.[amount.token];
  return path && isAmount(raw) ? { raw, path } : null;
};

/** Whether a call is a router swap that gives `token`, as it is signed. */
export const isSwapOutput = (call: SignedCall, token: string): boolean => {
  const output = call.args?.[1];
  if (routerAmounts(call) === null) return false;
  return token === output || (token === GNOT_TOKEN.denom && output === WRAPPED_GNOT);
};

/** False when the service says more or something else about the router's arguments than the wallet knows. */
const fitsRouter = (call: SignedCall, { args: described }: CallDisplay): boolean => {
  const amounts = routerAmounts(call);
  return call.pkg_path !== ROUTER_PATH || described.every(({ role, token }, position) => {
    const known = amounts?.[position];
    if (!known) return role === null && token === null;
    const path = call.args?.[known.token];
    return role === known.role
      && (!token || token.path === path || (token.path === GNOT_TOKEN.denom && path === WRAPPED_GNOT));
  });
};

/** A message that only prepares another one. It always keeps its own words and warning. */
export const isPreparation = (message: TransactionMessage): boolean =>
  wrappedUgnot(message) !== null || (message.type === '/vm.m_call' && message.value.func === 'Approve');

/**
 * Whether a message lets another address spend. An approval of zero takes that back, but only
 * of a token the wallet knows: of anything else zero can name an item.
 */
export const grantsSpending = (
  message: TransactionMessage,
  described: CallDisplay | null,
  tokens: TokenLookup,
): boolean => {
  if (message.type !== '/vm.m_call' || message.value.func !== 'Approve') return false;
  const token = described?.args[1]?.token;
  return !(approvalOf(message)?.amount === '0' && token && tokens(token.path));
};

/** The call that says what the transaction is for: the only one that pays or receives. A swap of the router always does. */
export const mainCallIndex = ({ messages }: Messages, calls: ProposalDisplay['calls']): number | null => {
  if (messages.length === 1) return messages[0].type === '/vm.m_call' ? 0 : null;
  const found = messages.flatMap((message, index) =>
    (message.type === '/vm.m_call' && !isPreparation(message)
      && (routerAmounts(message.value) || calls?.[index]?.args.some(({ role }) => role !== null))
      ? [index]
      : []));
  return found.length === 1 ? found[0] : null;
};

/** GRC20 fixes the order of these arguments, so the wallet names them itself. */
const TOKEN_CALL_NAMES = new Map<string, [string, string]>([
  ['Transfer', ['To', 'Amount']],
  ['Approve', ['Spender', 'Amount']],
]);

const describedTokenCall = (
  { pkg_path, func, args }: SignedCall,
  described: CallDisplay | null | undefined,
): SignedCallDisplay | null => {
  const names = TOKEN_CALL_NAMES.get(func);
  if (!names || pkg_path === NFT_COLLECTION || args?.length !== 2 || !isAddressText(args[0]) || !isAmount(args[1])) return null;
  // The service only picks which token of the called realm; the wallet's own metadata has to know it.
  const picked = described?.args[1]?.token;
  const wrapped = pkg_path === WRAPPER ? { path: WRAPPED_GNOT, symbol: 'wugnot', decimals: GNOT_TOKEN.decimals } : null;
  const token = picked?.path.startsWith(`${pkg_path}.`) ? picked : wrapped;
  return {
    app: null,
    complete: true,
    args: [{ name: names[0], role: null, token: null }, { name: names[1], role: null, token }],
  };
};

/** A declared parameter name has no spaces, so it cannot read as one of the wallet's phrases. */
const PARAMETER_NAME = /^[A-Za-z_]\w*$/;

/**
 * The names of one call's arguments: the wallet's own for a token, else the service's and only
 * for a realm the wallet knows. A token is kept only where the signed messages name it too,
 * so an amount is never shown in another asset than the one it moves.
 */
export const describedCall = (
  { messages }: Messages,
  calls: ProposalDisplay['calls'],
  index: number,
): SignedCallDisplay | null => {
  const message = messages[index];
  const described = calls?.[index];
  if (message.type !== '/vm.m_call') return null;
  const tokenCall = describedTokenCall(message.value, described);
  if (tokenCall) return tokenCall;
  if (!described || knownApp(message.value.pkg_path) === null || !fitsRouter(message.value, described)) return null;
  const { pkg_path, send } = message.value;
  const args = message.value.args ?? [];
  const wrapped = messages.slice(0, index)
    .reduce((sum, earlier) => sum + BigInt(wrappedUgnot(earlier) ?? 0), BigInt(0));
  const isSigned = ({ role, token }: CallDisplay['args'][number], raw: string): boolean => {
    if (!token) return true;
    if (pkg_path === NFT_COLLECTION) return false;
    if (args.includes(token.path) || token.path.startsWith(`${pkg_path}.`)) return true;
    if (token.path !== GNOT_TOKEN.denom || role === 'receive_min' || !isAmount(raw)) return false;
    return send === `${raw}${GNOT_TOKEN.denom}` || (args.includes(WRAPPED_GNOT) && BigInt(raw) === wrapped);
  };
  const signed = described.args.map((arg, position) => isSigned(arg, args[position] ?? ''));
  return {
    ...described,
    args: described.args.map((arg, position) => ({
      name: PARAMETER_NAME.test(arg.name) ? arg.name : `Arg ${position + 1}`,
      // Only of the router does the wallet take that an amount is received.
      role: arg.role === 'receive_min' && pkg_path !== ROUTER_PATH ? null : arg.role,
      token: signed[position] ? arg.token : null,
    })),
    complete: signed.every(Boolean),
  };
};

/** All that is approved in a realm before the main call: it can use up only what it pays, whoever may spend the rest. */
export const approvedBefore = ({ messages }: Messages, main: number, realm: string): string =>
  messages.slice(0, main).reduce((sum, message) => (
    message.type === '/vm.m_call' && message.value.pkg_path === realm ? sum + BigInt(approvalOf(message)?.amount ?? 0) : sum
  ), BigInt(0)).toString();

/** The router is the only spender the wallet can tell for the call that follows. */
export const isWrongSpender = (spender: string, main: SignedCall): boolean =>
  main.pkg_path === ROUTER_PATH && spender !== ROUTER_ADDRESS;

/**
 * How an approval compares with what the main call then takes of the same token. Only of the
 * router does the wallet know that itself; `unknown` for any other call.
 */
export const compareApproval = (
  approval: { realm: string; amount: string },
  main: SignedCall,
): 'covered' | 'more' | 'unmatched' | 'unknown' => {
  const known = routerAmounts(main);
  if (!known) return 'unknown';
  const args = main.args ?? [];
  const paid = args.flatMap((raw, index) => {
    const own = known[index];
    const path = own && args[own.token];
    if (!own || !path || own.role === 'receive_min' || !isAmount(raw)) return [];
    return path.startsWith(`${approval.realm}.`) ? [{ role: own.role, raw: BigInt(raw) }] : [];
  });
  if (paid.length === 0) return 'unmatched';
  const pays = paid.filter(({ role }) => role === 'pay');
  // Without a paid amount it is one of these limits; the smallest never hides a larger approval.
  const most = pays.length > 0
    ? pays.reduce((sum, { raw }) => sum + raw, BigInt(0))
    : paid.reduce((least, { raw }) => (raw < least ? raw : least), paid[0].raw);
  if (BigInt(approval.amount) > most) return 'more';
  // The router takes only what a swap needs, so short of a limit the rest stays approved.
  return pays.length > 0 && !stopsAtPriceLimit(main) ? 'covered' : 'unknown';
};

/** The denom or the token realm of a transaction that is exactly one transfer. */
export const transferAsset = ({ messages }: Messages): string | null => {
  const [message] = messages;
  if (messages.length !== 1) return null;
  if (message.type === '/bank.MsgSend') return /^\d+([^,]+)$/.exec(message.value.amount)?.[1] ?? null;
  const { pkg_path, func, args, send } = message.value;
  const isTransfer = func === 'Transfer' && !send && args?.length === 2 && isAddressText(args[0]) && isAmount(args[1]);
  return isTransfer ? pkg_path : null;
};
