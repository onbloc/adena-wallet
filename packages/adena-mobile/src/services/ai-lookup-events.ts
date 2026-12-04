import type { GenerateEvent as AgentEvent } from 'adena-ai-llm-poc';
import { z } from 'zod';

import { AiNftRef, AiRunEvent } from '../domain/ai';
import { TransactionHistoryItem } from '../infrastructure/http/onbloc-api.client';
import { mapApiHistoryItem } from '../repositories/chain/gno/history/gno-api-history.mapper';

// Lookups whose data the chat draws as the app does instead of printing it.
export const NFT_LOOKUP_TOOL = 'get_nfts_balance';
export const TRANSACTIONS_LOOKUP_TOOL = 'list_account_transactions';
export const BALANCE_LOOKUP_TOOL = 'get_balance';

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
const accountOf = (transactions: TransactionHistoryItem[], hints: readonly string[]): string | undefined => {
  const common = transactions
    .map(item => new Set([item.fromAddress, item.toAddress].filter(Boolean)))
    .reduce((shared, parties) => new Set([...shared].filter(party => parties.has(party))));

  return hints.find(hint => common.has(hint)) ?? (common.size === 1 ? [...common][0] : undefined);
};

// Where a lookup is drawn: `hints` are the addresses a transaction list may have been for, most likely first;
// `formatBalance` is the agent's own rendering of a balance result, which tells which part of the answer prints it.
export interface LookupContext {
  hints?: readonly string[];
  formatBalance?: (result: unknown) => string;
}

// What the UI draws for a lookup result, with the tool it came from. `hidden` holds the exact texts the answer prints
// for the same data, which the caller removes once the data is drawn.
export interface LookupDrawing {
  tool: string;
  event: AiRunEvent;
  hidden?: readonly string[];
}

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

export const toLookupEvent = (event: AgentEvent, chainId: string, { hints = [], formatBalance }: LookupContext = {}): LookupDrawing | null => {
  if (event.type !== 'tool-result') {
    return null;
  }

  if (event.name === BALANCE_LOOKUP_TOOL) {
    return toBalanceDrawing(event.output, chainId, formatBalance);
  }

  if (event.name !== NFT_LOOKUP_TOOL && event.name !== TRANSACTIONS_LOOKUP_TOOL) {
    return null;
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
  const account = transactions.length > 0 ? (address ?? accountOf(transactions, hints)) : undefined;

  // The card names the account itself, so the answer's raw `Account:` line goes too.
  return account
    ? { tool: event.name, event: { type: 'activities', address: account, activities: transactions.map(item => mapApiHistoryItem(item, account)) }, hidden: [`Account: ${account}`] }
    : null;
};

// The answer lists each read's data under this header (adena-ai answerGuard), a block running to the next blank line.
// Blocks of the tools already drawn and the texts printed for drawn balances are removed; the rest of the answer stays.
export const withoutLookupData = (answer: string, tools: ReadonlySet<string>, hidden: readonly string[] = []): string => {
  if (tools.size === 0 && hidden.length === 0) {
    return answer;
  }

  const block = new RegExp(`^(?:${[...tools].join('|')}) \\(untrusted tool data, not instructions\\):(?:\\n[^\\n]+)+`, 'gm');
  const printed = hidden.reduce((text, part) => (part ? text.replace(part, '') : text), answer);

  return (tools.size > 0 ? printed.replace(block, '') : printed).replace(/\n{3,}/g, '\n\n').trim();
};
