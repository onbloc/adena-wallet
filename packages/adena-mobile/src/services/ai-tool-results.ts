import { Activity, ActivityAmount, ActivityDirection, ActivityStatus, ActivityType } from '../domain/activity';
import { AiBalanceAsset, AiCardEvent, AiNftRef, AiRunEvent } from '../domain/ai';
import { nftItemKey } from '../domain/nft';
import { AgentStreamEvent } from '../infrastructure/ai/agent-server.client';
import { stripTokenSequence } from '../repositories/chain/gno/gno-token-key';
import { toHexHash } from '../repositories/chain/gno/history/gno-api-history.mapper';
import { normalizeAddress } from '../utils/address';
import { GNOSWAP_DRAWERS } from './ai-gnoswap-results';
import { isRecord, Json, list, text, units } from './ai-json';
import { RANKING_DRAWERS } from './ai-ranking-results';

// The agent server's tool results are JSON texts built for the model, not the indexer's records. Each lookup that the
// chat draws as the app does is checked here shape by shape; anything that does not fit is not drawn.
const NATIVE_DENOM = 'ugnot';
const MAX_NFT_REFS = 200;
const MAX_ACTIVITIES = 50;
const MAX_ASSETS = 500;

const amountOf = (value: unknown): ActivityAmount | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }

  const amount = units(value.value);
  const denom = text(value.denom, 512);

  return amount !== undefined && denom ? { value: amount, denom: stripTokenSequence(denom) } : undefined;
};

const isPositive = (amount?: ActivityAmount): amount is ActivityAmount => amount !== undefined && amount.value.replace(/^0+/, '') !== '';

export const parseToolResult = (content: string): Json | undefined => {
  try {
    const parsed = JSON.parse(content) as unknown;

    return isRecord(parsed) ? parsed : undefined;
  }
  catch {
    return undefined;
  }
};

// A read the server could not finish answers with an `error` code instead of data; a text result (a skill) is no failure.
export const isToolFailure = (content: string): boolean => typeof parseToolResult(content)?.error === 'string';

const toBalances = (data: Json, account: string): AiCardEvent | null => {
  const assets = list(data.assets, MAX_ASSETS).flatMap((item): AiBalanceAsset[] => {
    if (!isRecord(item)) {
      return [];
    }

    const assetId = text(item.asset_id);
    const symbol = text(item.symbol, 256);
    const amount = units(item.amount);
    const decimals = item.decimals;

    if (!assetId || symbol === undefined || amount === undefined || typeof decimals !== 'number' || !Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
      return [];
    }

    const vesting = isRecord(item.vesting) ? { endTime: text(item.vesting.end_time, 64) } : undefined;

    return [{ kind: assetId === NATIVE_DENOM ? 'native' : 'token', assetId, symbol, amount, decimals, vesting }];
  });

  return assets.length > 0 ? { type: 'balances', account, assets, partial: data.complete === false || undefined } : null;
};

const toNfts = (data: Json, account: string): AiCardEvent | null => {
  const items = list(data.collections, MAX_NFT_REFS).flatMap((collection): AiNftRef[] => {
    if (!isRecord(collection)) {
      return [];
    }

    const collectionId = text(collection.token_key);
    const packagePath = text(collection.path);

    return collectionId && packagePath
      ? list(collection.nft_ids, MAX_NFT_REFS).flatMap(nftId => typeof nftId === 'string' && /^[\w.:-]{1,64}$/.test(nftId) ? [{ collectionId, packagePath, nftId }] : [])
      : [];
  }).slice(0, MAX_NFT_REFS);

  // Some collections are not listed, or some of a collection's ids.
  const partial = data.complete === false || list(data.collections, MAX_NFT_REFS).some(collection => isRecord(collection) && collection.ids_complete === false);

  return items.length > 0 ? { type: 'nfts', address: account, items, partial: partial || undefined } : null;
};

// The indexer's list names calls, not message types, so a transaction without a call is a coin transfer and one with
// calls is drawn as a contract interaction.
const toTransactionActivity = (item: Json): Activity | undefined => {
  const hash = text(item.hash, 128);

  if (!hash) {
    return undefined;
  }

  const calls = list(item.calls, 10).flatMap(call => isRecord(call) && text(call.func, 200) ? [text(call.func, 200) as string] : []);
  const received = amountOf(item.amount_in);
  const sent = amountOf(item.amount_out);
  const base = {
    hash: toHexHash(hash),
    height: typeof item.height === 'number' ? item.height : undefined,
    status: item.success === false ? ActivityStatus.FAIL : ActivityStatus.SUCCESS,
    networkFee: amountOf(item.fee),
    timestamp: text(item.timestamp, 64),
  };

  if (calls.length === 0) {
    const incoming = isPositive(received) && !isPositive(sent);
    const title = incoming ? 'Received' : 'Sent';

    return {
      ...base,
      type: ActivityType.TRANSFER,
      typeName: title,
      title,
      direction: incoming ? ActivityDirection.IN : ActivityDirection.OUT,
      amount: incoming ? received : sent,
    };
  }

  return {
    ...base,
    type: calls.length > 1 ? ActivityType.MULTI_CONTRACT_CALL : ActivityType.CONTRACT_CALL,
    typeName: calls[0],
    title: calls[0],
    direction: ActivityDirection.NONE,
    amount: isPositive(sent) ? sent : undefined,
    extraInfo: calls.length > 1 ? `+${calls.length - 1}` : undefined,
  };
};

const toTransactions = (data: Json, account: string): AiCardEvent | null => {
  const activities = list(data.items, MAX_ACTIVITIES).flatMap(item => isRecord(item) ? [toTransactionActivity(item)] : []).filter((item): item is Activity => item !== undefined);

  return activities.length > 0 ? { type: 'activities', address: account, activities, partial: data.next_cursor ? true : undefined } : null;
};

// One line per transaction: the first transfer the account took part in.
const toTransfers = (data: Json, account: string): AiCardEvent | null => {
  const activities = list(data.items, MAX_ACTIVITIES).flatMap((item): Activity[] => {
    if (!isRecord(item)) {
      return [];
    }

    const hash = text(item.hash, 128);
    const transfer = list(item.transfers, 200).find((candidate): candidate is Json => isRecord(candidate) && (candidate.direction === 'in' || candidate.direction === 'out' || candidate.direction === 'self'));
    const amount = transfer ? amountOf(transfer.amount) : undefined;

    if (!hash || !transfer || !amount) {
      return [];
    }

    const received = transfer.direction === 'in';
    const title = received ? 'Received' : 'Sent';
    const isNft = isRecord(transfer.amount) && Array.isArray(transfer.amount.token_ids) && transfer.amount.token_ids.length > 0;

    return [{
      hash: toHexHash(hash),
      height: typeof item.height === 'number' ? item.height : undefined,
      type: isNft ? ActivityType.TRANSFER_GRC721 : ActivityType.TRANSFER,
      typeName: title,
      title,
      status: ActivityStatus.SUCCESS,
      direction: received ? ActivityDirection.IN : ActivityDirection.OUT,
      amount,
      from: text(transfer.from_address, 64) || undefined,
      to: text(transfer.to_address, 64) || undefined,
      timestamp: text(item.timestamp, 64),
    }];
  });

  return activities.length > 0 ? { type: 'activities', address: account, activities, partial: data.has_next === true || data.truncated === true || undefined } : null;
};

// A transaction looked up by its hash: a plain transfer of the account says what it was; anything else, only that it
// was an interaction, since the indexer names what a call did and not the function it called.
const toTransaction = (data: Json, account: string): AiCardEvent | null => {
  const hash = text(data.hash, 128);

  if (!hash) {
    return null;
  }

  const types = list(data.types, 50).filter((type): type is string => typeof type === 'string');
  const own = list(data.net_transfers, 50).find((item): item is Json => isRecord(item) && item.address === account);
  const amount = own ? amountOf(own.amount) : undefined;
  const base = {
    hash: toHexHash(hash),
    height: typeof data.height === 'number' ? data.height : undefined,
    status: data.success === false ? ActivityStatus.FAIL : ActivityStatus.SUCCESS,
    networkFee: amountOf(data.fee),
    timestamp: text(data.timestamp, 64),
  };

  if (own && amount && types.length > 0 && types.every(type => type === 'transfer')) {
    const received = own.direction === 'received';
    const title = received ? 'Received' : 'Sent';

    return {
      type: 'transaction',
      activity: { ...base, type: ActivityType.TRANSFER, typeName: title, title, direction: received ? ActivityDirection.IN : ActivityDirection.OUT, amount },
    };
  }

  // A transfer between other accounts is still a transfer, just not one that moved this wallet's funds.
  const transfers = list(data.net_transfers, 50).filter(isRecord);
  const sender = transfers.find(item => item.direction === 'sent' && amountOf(item.amount));
  const recipient = transfers.find(item => item.direction === 'received');

  if (!own && sender && types.length > 0 && types.every(type => type === 'transfer')) {
    return {
      type: 'transaction',
      activity: {
        ...base,
        type: ActivityType.TRANSFER,
        typeName: 'Transfer',
        title: 'Transfer',
        direction: ActivityDirection.NONE,
        amount: amountOf(sender.amount),
        from: text(sender.address, 64) || undefined,
        to: recipient ? text(recipient.address, 64) || undefined : undefined,
      },
    };
  }

  return {
    type: 'transaction',
    activity: { ...base, type: ActivityType.CONTRACT_CALL, typeName: 'Contract Interaction', title: 'Contract Interaction', direction: ActivityDirection.NONE },
  };
};

type BalanceSet = Pick<Extract<AiRunEvent, { type: 'balances' }>, 'account' | 'assets' | 'partial'>;

export type ActivitySet = { address?: string; activities: Activity[]; partial?: boolean };

export const mergeChatBalances = (current: BalanceSet | undefined, account: string, assets: AiBalanceAsset[], partial?: boolean): BalanceSet =>
  current?.account !== account
    ? { account, assets, partial }
    : { account, assets: [...current.assets, ...assets.filter(asset => !current.assets.some(known => known.assetId === asset.assetId))], partial: current.partial || partial };

// The newest page decides whether older transactions are left out.
export const mergeChatActivities = (current: ActivitySet | undefined, address: string | undefined, activities: Activity[], partial?: boolean): ActivitySet => {
  if (!current || current.address !== address) {
    return { address, activities, partial };
  }

  const added = activities.filter(activity => !current.activities.some(known => known.hash === activity.hash));

  return { address, activities: [...current.activities, ...added].sort((a, b) => (b.timestamp ?? '').localeCompare(a.timestamp ?? '')), partial };
};

const cardTarget = (card: AiCardEvent): string => {
  switch (card.type) {
    case 'balances':
      return card.account;
    case 'transaction':
      return card.activity.hash;
    case 'orders':
      return `${card.address}:${card.orderKind}:${card.status}`;
    case 'order':
      return `${card.order.packagePath}:${card.order.orderId}`;
    case 'order-fills':
      return `${card.packagePath}:${card.orderId}`;
    case 'reference-price':
      return `${card.orderKind}:${card.tokenIn}:${card.tokenOut}`;
    case 'position':
      return `${card.address}:${card.position.id}`;
    case 'reward-summary':
      return `${card.address}:${card.poolPath ?? ''}:${card.positionId ?? ''}`;
    case 'pools':
      return `${card.tokenA}:${card.tokenB}`;
    case 'ranking':
      // One card per ranking tool; a later read of the same ranking replaces it.
      return card.ranking.kind === 'mints' ? 'mints' : `${card.ranking.kind}:${card.ranking.sort}`;
    default:
      return card.address ?? '';
  }
};

// Lookups of the same reply about the same target (one account's balances, one hash) share a card.
export const cardKey = (replyId: string, card: AiCardEvent): string => `${replyId}:${card.type}:${cardTarget(card).toLowerCase()}`;

// What a later page or lookup adds to the entries a card already has.
const withNew = <T>(current: T[], added: T[], same: (a: T, b: T) => boolean): T[] => [...current, ...added.filter(item => !current.some(known => same(known, item)))];

export const mergeCard = (current: AiCardEvent | undefined, card: AiCardEvent): AiCardEvent => {
  if (current?.type === 'balances' && card.type === 'balances') {
    const merged = mergeChatBalances(current, card.account, card.assets, card.partial);

    return { ...card, assets: merged.assets, partial: merged.partial };
  }

  if (current?.type === 'activities' && card.type === 'activities') {
    return { ...card, activities: mergeChatActivities(current, card.address, card.activities).activities };
  }

  if (current?.type === 'nfts' && card.type === 'nfts') {
    return { ...card, items: withNew(current.items, card.items, (a, b) => nftItemKey(a) === nftItemKey(b)), partial: current.partial || card.partial };
  }

  if (current?.type === 'orders' && card.type === 'orders') {
    const orders = withNew(current.orders, card.orders, (a, b) => a.orderId === b.orderId && a.packagePath === b.packagePath);

    return { ...card, orders, total: Math.max(current.total, card.total, orders.length) };
  }

  if (current?.type === 'order-fills' && card.type === 'order-fills') {
    const fills = withNew(current.fills, card.fills, (a, b) => a.txHash === b.txHash);

    return { ...card, fills, total: Math.max(current.total, card.total, fills.length) };
  }

  if (current?.type === 'positions' && card.type === 'positions') {
    const positions = withNew(current.positions, card.positions, (a, b) => a.id === b.id);

    return { ...card, positions, total: Math.max(current.total, card.total, positions.length) };
  }

  if (current?.type === 'position' && card.type === 'position') {
    return { ...card, rewards: card.rewards ?? current.rewards };
  }

  if (current?.type === 'pools' && card.type === 'pools') {
    return { ...card, pools: withNew(current.pools, card.pools, (a, b) => a.poolPath === b.poolPath) };
  }

  return card;
};

export const shouldDrawLookup = (
  lookup: Extract<AgentStreamEvent, { type: 'tool-result' }>['lookup'],
  prompt: string,
  address: string,
): boolean => lookup !== null && !(lookup && !lookup.address && prompt.match(/\bg1[0-9a-z]{38}\b/gi)?.some((candidate) => {
  const target = normalizeAddress(candidate);

  return target !== null && target !== address;
}));

const DRAWERS: Readonly<Partial<Record<string, (data: Json, account: string) => AiCardEvent | null>>> = {
  get_balance: toBalances,
  get_nfts: toNfts,
  list_transactions: toTransactions,
  list_transfers: toTransfers,
  get_transaction: toTransaction,
  ...GNOSWAP_DRAWERS,
  ...RANKING_DRAWERS,
};

// Account-scoped cards use the address the tool queried. A hash lookup uses the active wallet for direction.
export const toToolResultEvent = (name: string, content: string, account: string): AiCardEvent | null => {
  const draw = DRAWERS[name];
  const data = draw ? parseToolResult(content) : undefined;

  return draw && data && typeof data.error !== 'string' ? draw(data, account) : null;
};
