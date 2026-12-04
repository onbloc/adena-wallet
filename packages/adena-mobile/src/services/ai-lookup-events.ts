import type { GenerateEvent as AgentEvent } from 'adena-ai-llm-poc';
import { z } from 'zod';

import { Activity, ActivityDirection, ActivityStatus, ActivityType } from '../domain/activity';
import { AiBalanceAsset, AiNftRef, AiRunEvent } from '../domain/ai';
import { TransactionHistoryItem } from '../infrastructure/http/onbloc-api.client';
import { stripTokenSequence } from '../repositories/chain/gno/gno-token-key';
import { mapApiHistoryItem, toHexHash } from '../repositories/chain/gno/history/gno-api-history.mapper';
import { formatAddress } from '../utils/address';
import { formatTokenAmount } from '../utils/amount';

// Lookups whose data the chat draws as the app does instead of printing it.
export const NFT_LOOKUP_TOOL = 'get_nfts_balance';
export const TRANSACTIONS_LOOKUP_TOOL = 'list_account_transactions';
export const BALANCE_LOOKUP_TOOL = 'get_balance';
export const NATIVE_BALANCE_TOOL = 'get_native_balance';
export const TOKEN_BALANCES_TOOL = 'get_token_balances';
export const NATIVE_TRANSFERS_TOOL = 'list_native_transfers';
export const TOKEN_TRANSFERS_TOOL = 'list_token_transfers';
export const TOKEN_INFO_TOOL = 'get_token_info';
export const TRANSACTION_LOOKUP_TOOL = 'get_transaction';

const NATIVE_DENOM = 'ugnot';
const NATIVE_SYMBOL = 'GNOT';
const NATIVE_DECIMALS = 6;
const MAX_SUMMARY_ROWS = 10;
const OTHER_LOOKUP_TOOLS: ReadonlySet<string> = new Set([NATIVE_BALANCE_TOOL, TOKEN_BALANCES_TOOL, NATIVE_TRANSFERS_TOOL, TOKEN_TRANSFERS_TOOL, TOKEN_INFO_TOOL, TRANSACTION_LOOKUP_TOOL]);

const MAX_NFT_ITEMS = 200;
const MAX_TRANSACTIONS = 50;

// The agent's own balance read: a validated result, so account and chain come from it, not from a tool's data.
const BalanceLookup = z.object({
  kind: z.literal('result'),
  value: z.looseObject({
    account: z.string().min(1).max(256),
    chainId: z.string(),
    status: z.literal('complete'),
    assets: z.array(z.object({
      kind: z.enum(['native', 'token']),
      assetId: z.string().min(1).max(256),
      symbol: z.string().min(1).max(64),
      amount: z.string().regex(/^\d{1,78}$/),
      decimals: z.number().int().min(0).max(255),
    })).max(500),
  }),
});

// The lookups' data is untrusted: only a result for the chain that was asked, with items checked one by one.
const LookupResult = z.object({
  kind: z.literal('result'),
  value: z.object({
    chainId: z.string(),
    untrustedData: z.object({ address: z.string().max(64).optional(), items: z.array(z.unknown()) }),
  }),
});

const BaseAmount = z.string().regex(/^\d{1,78}$/);
const Decimals = z.number().int().min(0).max(255);

// An indexer listing: the account it is for (when named) and its items, each checked on its own.
const Listing = z.object({ address: z.string().max(64).optional(), items: z.array(z.unknown()) });
const Untrusted = z.object({ kind: z.literal('result'), value: z.object({ chainId: z.string(), untrustedData: z.unknown() }) });

const NativeBalance = z.object({ address: z.string().min(1).max(256), balance: BaseAmount, denom: z.literal(NATIVE_DENOM) });
const TokenBalance = z.object({ packagePath: z.string().min(1).max(256), symbol: z.string().min(1).max(64), amount: BaseAmount, decimals: Decimals });
const Transfer = z.object({
  amount: z.object({ denom: z.string().max(300), value: BaseAmount, symbol: z.string().max(64).optional(), decimals: Decimals.optional() }),
  fromAddress: z.string().max(64),
  toAddress: z.string().max(64),
  fromLabel: z.string().max(200).optional(),
  toLabel: z.string().max(200).optional(),
});
const TransferItem = z.object({
  txHash: z.string().min(1).max(128),
  blockHeight: z.number().int(),
  timestamp: z.string().max(64),
  transfers: z.array(Transfer).max(200),
});

type TransferItem = z.infer<typeof TransferItem>;
const TokenInfo = z.object({
  name: z.string().max(200),
  symbol: z.string().max(64),
  decimals: Decimals.optional(),
  path: z.string().max(300).optional(),
  tokenType: z.string().max(32).optional(),
});
const TransactionDetail = z.object({
  txHash: z.string().min(1).max(128).optional(),
  timestamp: z.string().max(64).optional(),
  transactionFee: z.object({ denom: z.string().max(300), value: BaseAmount }).optional(),
  success: z.boolean(),
  blockHeight: z.number().int(),
  errorLog: z.string().max(2000).optional(),
  gas: z.object({ used: z.number(), wanted: z.number() }).optional(),
  summary: z.object({
    types: z.array(z.string().max(100)).max(50).optional(),
    transfers: z.array(z.object({
      amount: z.object({ denom: z.string().max(300), value: BaseAmount }),
      from: z.string().max(64),
      to: z.string().max(64),
    })).max(50),
  }).optional(),
});

type TransactionDetail = z.infer<typeof TransactionDetail>;

const NftItem = z.object({
  tokenId: z.string().max(300),
  nftId: z.string().regex(/^[\w.:-]{1,128}$/),
  packagePath: z.string().regex(/^gno\.land\/[\w./-]{1,240}$/),
});

// A missing amount reads as empty, like the API the app's own history uses.
const Amount = z.object({ denom: z.string().max(300), value: z.string().max(100) }).nullish().transform(amount => amount ?? { denom: '', value: '' });

// The indexer's transaction: the shape the app's history already maps.
const Transaction = z.object({
  amountIn: Amount,
  amountOut: Amount,
  fee: Amount,
  func: z.array(z.object({ funcType: z.string().max(200), messageType: z.string().max(200), pkgPath: z.string().max(300) })).max(10),
  txHash: z.string().min(1).max(128),
  fromAddress: z.string().max(64),
  toAddress: z.string().max(64),
  timestamp: z.string().max(64),
  successYn: z.boolean(),
  isGRC20Transfer: z.boolean(),
  isGRC721Transfer: z.boolean(),
  messageCount: z.number().int(),
  blockHeight: z.number().int(),
});

// Items that do not fit the shape are dropped, the rest kept.
const validItems = <T>(schema: z.ZodType<T>, items: unknown[], max: number): T[] =>
  items.slice(0, max).flatMap((item) => {
    const parsed = schema.safeParse(item);

    return parsed.success ? [parsed.data] : [];
  });

// Addresses a text names, in order.
export const addressesIn = (text: string): string[] => text.match(/g1[0-9a-z]{38}/g) ?? [];

// A transaction list does not name its account, but every transaction involves it. The first hint (an address the
// user typed, then the wallet's own) that is a party of every transaction wins; a lone common party works without one.
const accountOf = (parties: Set<string>[], hints: readonly string[]): string | undefined => {
  const common = parties.reduce((shared, next) => new Set([...shared].filter(party => next.has(party))));

  return hints.find(hint => common.has(hint)) ?? (common.size === 1 ? [...common][0] : undefined);
};

// Where a lookup is drawn: `hints` are the addresses a transaction list may have been for, most likely first;
// `formatBalance` is the agent's own rendering of a balance result, which tells which part of the answer prints it.
export interface LookupContext {
  hints?: readonly string[];
  // What the user asked: names a token to narrow the wallet's token transfers to.
  prompt?: string;
  formatBalance?: (result: unknown) => string;
}

// What the UI draws for a lookup result, with the tool it came from. `hidden` holds the exact texts the answer prints
// for the same data, which the caller removes once the data is drawn.
export interface LookupDrawing {
  tool: string;
  event?: AiRunEvent;
  hidden?: readonly string[];
  // A short text that takes the place of the tool's raw data block when there is no card for it.
  summary?: string;
}

const accountLines = (addresses: readonly (string | undefined)[]): string[] =>
  [...new Set(addresses.filter((address): address is string => !!address))].map(address => `Account: ${address}`);

const nativeAsset = (amount: string): AiBalanceAsset => ({ kind: 'native', assetId: NATIVE_DENOM, symbol: NATIVE_SYMBOL, amount, decimals: NATIVE_DECIMALS });

// Amounts as the user reads them: the lookup's own symbol and decimals, else GNOT's, else the raw units.
const amountText = (value: string, denom: string, symbol?: string, decimals?: number): string => {
  if (symbol && decimals !== undefined) {
    return `${formatTokenAmount(value, decimals)} ${symbol}`;
  }

  return denom === NATIVE_DENOM ? `${formatTokenAmount(value, NATIVE_DECIMALS)} ${NATIVE_SYMBOL}` : `${value} ${stripTokenSequence(denom)}`;
};

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A wallet's token transfers cover every token it moved; a request that names one of them ("my GNS transfers") asks for
// that token only. Without a named token the list stays whole.
const onlyMentionedTokens = (items: TransferItem[], prompt: string | undefined): TransferItem[] => {
  const symbols = new Set(items.flatMap(item => item.transfers.map(transfer => transfer.amount.symbol)).filter((symbol): symbol is string =>
    !!symbol && new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(symbol)}(?![\\p{L}\\p{N}_])`, 'iu').test(prompt ?? '')));

  if (symbols.size === 0) {
    return items;
  }

  return items
    .map(item => ({ ...item, transfers: item.transfers.filter(transfer => transfer.amount.symbol && symbols.has(transfer.amount.symbol)) }))
    .filter(item => item.transfers.length > 0);
};

const transferActivities = (items: TransferItem[], viewer: string): Activity[] => items.flatMap((item) => {
  const transfer = item.transfers.find(candidate => candidate.fromAddress === viewer || candidate.toAddress === viewer);

  if (!transfer) {
    return [];
  }

  const received = transfer.toAddress === viewer;
  const title = received ? 'Receive' : 'Send';

  return [{
    hash: toHexHash(item.txHash),
    height: item.blockHeight,
    type: ActivityType.TRANSFER,
    typeName: title,
    title,
    status: ActivityStatus.SUCCESS,
    direction: received ? ActivityDirection.IN : ActivityDirection.OUT,
    amount: { value: transfer.amount.value, denom: stripTokenSequence(transfer.amount.denom) },
    from: transfer.fromAddress || undefined,
    to: transfer.toAddress || undefined,
    timestamp: item.timestamp,
  }];
});

const partyText = (address: string, label?: string): string => label || (address ? formatAddress(address) : 'mint');

// Transfers of a token across accounts: no account to draw them for, so one line each.
const transferSummary = (items: TransferItem[]): string => {
  const rows = items.flatMap(item => item.transfers.map(transfer =>
    `${item.timestamp.slice(0, 10)} · ${amountText(transfer.amount.value, transfer.amount.denom, transfer.amount.symbol, transfer.amount.decimals)} · ${partyText(transfer.fromAddress, transfer.fromLabel)} → ${partyText(transfer.toAddress, transfer.toLabel)}`));

  return rows.slice(0, MAX_SUMMARY_ROWS).concat(rows.length > MAX_SUMMARY_ROWS ? [`+${rows.length - MAX_SUMMARY_ROWS} more`] : []).join('\n');
};

const tokenInfoSummary = (token: z.infer<typeof TokenInfo>): string => [
  `${token.name} (${token.symbol})`,
  [token.tokenType, token.decimals !== undefined && `${token.decimals} decimals`].filter(Boolean).join(' · '),
  token.path,
].filter(Boolean).join('\n');

// "collectEmissionReward" -> "Collect Emission Reward"
const typeTitle = (type: string): string => type.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, first => first.toUpperCase());

// The transaction as the Activity tab draws it, seen from the first of `hints` that is a party of its one transfer.
const transactionActivity = (detail: TransactionDetail, hints: readonly string[]): Activity | null => {
  if (!detail.txHash || !detail.timestamp) {
    return null;
  }

  const types = detail.summary?.types ?? [];
  const transfers = detail.summary?.transfers ?? [];
  const base = {
    hash: toHexHash(detail.txHash),
    height: detail.blockHeight,
    status: detail.success ? ActivityStatus.SUCCESS : ActivityStatus.FAIL,
    networkFee: detail.transactionFee && { value: detail.transactionFee.value, denom: stripTokenSequence(detail.transactionFee.denom) },
    timestamp: detail.timestamp,
  };

  if (transfers.length === 1 && types.every(type => type === 'transfer')) {
    const [transfer] = transfers;
    const viewer = hints.find(hint => hint === transfer.from || hint === transfer.to);
    const received = viewer !== undefined && transfer.to === viewer;
    const title = viewer === undefined ? 'Transfer' : received ? 'Receive' : 'Send';

    return {
      ...base,
      type: ActivityType.TRANSFER,
      typeName: title,
      title,
      direction: viewer === undefined ? ActivityDirection.NONE : received ? ActivityDirection.IN : ActivityDirection.OUT,
      amount: { value: transfer.amount.value, denom: stripTokenSequence(transfer.amount.denom) },
      from: transfer.from || undefined,
      to: transfer.to || undefined,
    };
  }

  const title = types.length > 0 ? typeTitle(types[0]) : 'Contract Interaction';

  return {
    ...base,
    type: types.length > 1 ? ActivityType.MULTI_CONTRACT_CALL : ActivityType.CONTRACT_CALL,
    typeName: types.length > 1 ? title : 'Contract Interaction',
    title,
    direction: ActivityDirection.NONE,
    extraInfo: types.length > 1 ? `+${types.length - 1}` : undefined,
  };
};

const transactionSummary = (detail: TransactionDetail): string => [
  [detail.success ? 'Success' : 'Failed', `block ${detail.blockHeight}`, detail.gas && `gas used ${detail.gas.used} of ${detail.gas.wanted}`].filter(Boolean).join(' · '),
  ...(detail.summary?.transfers.slice(0, MAX_SUMMARY_ROWS).map(transfer => `${amountText(transfer.amount.value, transfer.amount.denom)} · ${partyText(transfer.from)} → ${partyText(transfer.to)}`) ?? []),
  !detail.success && detail.errorLog ? detail.errorLog : undefined,
].filter(Boolean).join('\n');

// The lookups without a card of their own: drawn as the cards above where they fit, otherwise reduced to a few lines.
const toOtherDrawing = (name: string, data: unknown, hints: readonly string[], prompt?: string): LookupDrawing | null => {
  if (name === NATIVE_BALANCE_TOOL) {
    const balance = NativeBalance.safeParse(data);

    return balance.success
      ? { tool: name, event: { type: 'balances', account: balance.data.address, assets: [nativeAsset(balance.data.balance)] }, hidden: accountLines([balance.data.address, ...hints]) }
      : null;
  }

  if (name === TOKEN_INFO_TOOL || name === TRANSACTION_LOOKUP_TOOL) {
    const parsed = name === TOKEN_INFO_TOOL ? TokenInfo.safeParse(data) : TransactionDetail.safeParse(data);

    if (!parsed.success) {
      return null;
    }

    if (name === TRANSACTION_LOOKUP_TOOL) {
      const activity = transactionActivity(parsed.data as TransactionDetail, hints);

      return activity
        ? { tool: name, event: { type: 'activities', activities: [activity] }, hidden: accountLines(hints) }
        : { tool: name, summary: transactionSummary(parsed.data as TransactionDetail), hidden: accountLines(hints) };
    }

    return { tool: name, summary: tokenInfoSummary(parsed.data as z.infer<typeof TokenInfo>), hidden: accountLines(hints) };
  }

  const listing = Listing.safeParse(data);

  if (!listing.success) {
    return null;
  }

  const { address, items } = listing.data;

  if (name === TOKEN_BALANCES_TOOL) {
    const tokens = validItems(TokenBalance, items, 500);

    if (!address || (items.length > 0 && tokens.length === 0)) {
      return null;
    }

    return tokens.length > 0
      ? {
          tool: name,
          event: { type: 'balances', account: address, assets: tokens.map(token => ({ kind: 'token', assetId: token.packagePath, symbol: token.symbol, amount: token.amount, decimals: token.decimals })) },
          hidden: accountLines([address, ...hints]),
        }
      : { tool: name, summary: 'No token balances.', hidden: accountLines([address, ...hints]) };
  }

  // The transfer lists of one account or of one token.
  const listed = validItems(TransferItem, items, MAX_TRANSACTIONS);
  const transfers = name === TOKEN_TRANSFERS_TOOL ? onlyMentionedTokens(listed, prompt) : listed;

  if (items.length > 0 && listed.length === 0) {
    return null;
  }

  if (transfers.length === 0) {
    return { tool: name, summary: 'No transfers found.', hidden: accountLines([address, ...hints]) };
  }

  const account = address ?? accountOf(transfers.map(item => new Set(item.transfers.flatMap(transfer => [transfer.fromAddress, transfer.toAddress]).filter(Boolean))), hints);

  return account
    ? { tool: name, event: { type: 'activities', address: account, activities: transferActivities(transfers, account) }, hidden: accountLines([account, ...hints]) }
    : { tool: name, summary: transferSummary(transfers), hidden: accountLines(hints) };
};

const toBalanceDrawing = (output: unknown, chainId: string, formatBalance: LookupContext['formatBalance']): LookupDrawing | null => {
  const result = BalanceLookup.safeParse(output);

  if (!result.success || result.data.value.chainId !== chainId || result.data.value.assets.length === 0 || !formatBalance) {
    return null;
  }

  const { account, assets } = result.data.value;

  try {
    // The loose schema keeps the whole result, which the formatter validates again itself.
    // The card names the account itself, so the answer's raw `Account:` line goes too.
    return { tool: BALANCE_LOOKUP_TOOL, event: { type: 'balances', account, assets }, hidden: [`Account: ${account}`, formatBalance(result.data.value)] };
  }
  catch {
    return null;
  }
};

export const toLookupEvent = (event: AgentEvent, chainId: string, { hints = [], prompt, formatBalance }: LookupContext = {}): LookupDrawing | null => {
  if (event.type !== 'tool-result') {
    return null;
  }

  if (event.name === BALANCE_LOOKUP_TOOL) {
    return toBalanceDrawing(event.output, chainId, formatBalance);
  }

  if (event.name !== NFT_LOOKUP_TOOL && event.name !== TRANSACTIONS_LOOKUP_TOOL) {
    const untrusted = Untrusted.safeParse(event.output);

    return OTHER_LOOKUP_TOOLS.has(event.name) && untrusted.success && untrusted.data.value.chainId === chainId
      ? toOtherDrawing(event.name, untrusted.data.value.untrustedData, hints, prompt)
      : null;
  }

  const result = LookupResult.safeParse(event.output);

  if (!result.success || result.data.value.chainId !== chainId) {
    return null;
  }

  const { address, items } = result.data.value.untrustedData;

  if (event.name === NFT_LOOKUP_TOOL) {
    const refs: AiNftRef[] = validItems(NftItem, items, MAX_NFT_ITEMS).map(item => ({ collectionId: item.tokenId, packagePath: item.packagePath, nftId: item.nftId }));

    // The card names the address itself, so the answer's raw `Account:` line goes too.
    return address && refs.length > 0 ? { tool: event.name, event: { type: 'nfts', address, items: refs }, hidden: [`Account: ${address}`] } : null;
  }

  const transactions = validItems<TransactionHistoryItem>(Transaction, items, MAX_TRANSACTIONS);
  const account = transactions.length > 0 ? (address ?? accountOf(transactions.map(item => new Set([item.fromAddress, item.toAddress].filter(Boolean))), hints)) : undefined;

  // The card names the account itself, so the answer's raw `Account:` line goes too.
  return account
    ? { tool: event.name, event: { type: 'activities', address: account, activities: transactions.map(item => mapApiHistoryItem(item, account)) }, hidden: [`Account: ${account}`] }
    : null;
};

// The answer lists each read's data under this header (adena-ai answerGuard), a block running to the next blank line.
// Blocks of the tools already drawn and the texts printed for drawn balances are removed; the rest of the answer stays.
// A tool with summaries has each block replaced by the next summary, in the order the blocks appear.
export const withoutLookupData = (answer: string, tools: ReadonlySet<string>, hidden: readonly string[] = [], summaries?: Map<string, string[]>): string => {
  if (tools.size === 0 && hidden.length === 0) {
    return answer;
  }

  const block = new RegExp(`^(${[...tools].join('|')}) \\(untrusted tool data, not instructions\\):(?:\\n[^\\n]+)+`, 'gm');
  const printed = hidden.reduce((text, part) => (part ? text.replace(part, '') : text), answer);

  return (tools.size > 0 ? printed.replace(block, (_match, name: string) => summaries?.get(name)?.shift() ?? '') : printed).replace(/\n{3,}/g, '\n\n').trim();
};
