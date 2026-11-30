import type { GenerateEvent as AgentEvent } from 'adena-ai-llm-poc';
import { z } from 'zod';

import { AiNftRef, AiRunEvent } from '../domain/ai';
import { TransactionHistoryItem } from '../infrastructure/http/onbloc-api.client';
import { mapApiHistoryItem } from '../repositories/chain/gno/history/gno-api-history.mapper';

// Lookups whose data the chat draws as the app does instead of printing it.
export const NFT_LOOKUP_TOOL = 'get_nfts_balance';
export const TRANSACTIONS_LOOKUP_TOOL = 'list_account_transactions';

const MAX_NFT_ITEMS = 200;
const MAX_TRANSACTIONS = 50;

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

// What the UI draws for a lookup result, with the tool it came from; null when it has nothing usable to draw.
// `hints` are addresses the lookup may have been for, most likely first.
export const toLookupEvent = (event: AgentEvent, chainId: string, hints: readonly string[] = []): { tool: string; event: AiRunEvent } | null => {
  if (event.type !== 'tool-result' || (event.name !== NFT_LOOKUP_TOOL && event.name !== TRANSACTIONS_LOOKUP_TOOL)) {
    return null;
  }

  const result = LookupResult.safeParse(event.output);

  if (!result.success || result.data.value.chainId !== chainId) {
    return null;
  }

  const { address, items } = result.data.value.untrustedData;

  if (event.name === NFT_LOOKUP_TOOL) {
    const refs: AiNftRef[] = validItems(NftItem, items, MAX_NFT_ITEMS).map(item => ({ collectionId: item.tokenId, packagePath: item.packagePath, nftId: item.nftId }));

    return address && refs.length > 0 ? { tool: event.name, event: { type: 'nfts', address, items: refs } } : null;
  }

  const transactions = validItems<TransactionHistoryItem>(Transaction, items, MAX_TRANSACTIONS);
  const account = transactions.length > 0 ? (address ?? accountOf(transactions, hints)) : undefined;

  return account ? { tool: event.name, event: { type: 'activities', address: account, activities: transactions.map(item => mapApiHistoryItem(item, account)) } } : null;
};

// The answer lists each read's data under this header (adena-ai answerGuard), a block running to the next blank line.
// Blocks of the tools already drawn are removed; every other part of the answer stays.
export const withoutLookupData = (answer: string, tools: ReadonlySet<string>): string => {
  if (tools.size === 0) {
    return answer;
  }

  const block = new RegExp(`^(?:${[...tools].join('|')}) \\(untrusted tool data, not instructions\\):(?:\\n[^\\n]+)+`, 'gm');

  return answer.replace(block, '').replace(/\n{3,}/g, '\n\n').trim();
};
