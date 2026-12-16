import { AiCardEvent, AiNftMint, AiRankedCollection, AiRankedToken, AiRanking } from '../domain/ai';
import { integer, isRecord, Json, list, text, units } from './ai-json';

// The chain trend rankings: tokens and NFT collections by activity, holders or age, and the latest NFT mints. Rows are
// checked one by one, so a row the indexer got wrong does not take the others with it.
// The ranking tools return at most 20 rows.
const MAX_RANKED = 20;

// A count the indexer may not have yet: null is no state, which is not 0; undefined is not a count at all.
const countOrNull = (value: unknown): number | null | undefined => (value === null ? null : integer(value));

const toRankedToken = (item: Json): AiRankedToken | undefined => {
  const path = text(item.path);
  const symbol = text(item.symbol, 256);
  const name = text(item.name, 256);
  const holders = countOrNull(item.holders);
  const transactions24h = integer(item.transaction_count_24h);
  const { decimals } = item;

  if (!path || symbol === undefined || name === undefined || holders === undefined || transactions24h === undefined
    || typeof decimals !== 'number' || !Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
    return undefined;
  }

  return {
    path,
    symbol,
    name,
    decimals,
    holders,
    transactions24h,
    creationConfirmed: item.creation_source === 'newTokenEvent',
    createdAt: text(item.created_at, 64),
  };
};

const toRankedCollection = (item: Json, withActivity: boolean): AiRankedCollection | undefined => {
  const id = text(item.token_id);
  const symbol = text(item.symbol, 256);
  const name = text(item.name, 256);
  const holders = countOrNull(item.holders);
  const totalSupply = item.total_supply === null ? null : units(item.total_supply);
  const [mints, transfers, burns, events] = [item.mints, item.transfers, item.burns, item.events].map(value => integer(value));

  if (!id || symbol === undefined || name === undefined || holders === undefined || totalSupply === undefined) {
    return undefined;
  }

  if (withActivity && (mints === undefined || transfers === undefined || burns === undefined || events === undefined)) {
    return undefined;
  }

  return {
    id,
    symbol,
    name,
    holders,
    totalSupply,
    createdAt: text(item.created_at, 64),
    activity: withActivity ? { mints: mints!, transfers: transfers!, burns: burns!, events: events! } : undefined,
  };
};

const toNftMint = (item: Json): AiNftMint | undefined => {
  const collectionName = text(item.collection_name, 256);
  const collectionSymbol = text(item.collection_symbol, 256);
  const nftId = text(item.nft_id, 1024);
  const to = text(item.to, 64);
  const mintedAt = text(item.minted_at, 64);
  const blockHeight = integer(item.block_height);

  return collectionName === undefined || collectionSymbol === undefined || !nftId || !to || !mintedAt || blockHeight === undefined
    ? undefined
    : { collectionName, collectionSymbol, nftId, to, mintedAt, blockHeight };
};

const rankingDrawer = <Row>(parse: (item: Json) => Row | undefined, build: (items: Row[], truncated: boolean) => AiRanking) =>
  (data: Json): AiCardEvent | null => {
    const items = list(data.items, MAX_RANKED).flatMap((item): Row[] => {
      const row = isRecord(item) ? parse(item) : undefined;

      return row === undefined ? [] : [row];
    });

    return items.length > 0 ? { type: 'ranking', ranking: build(items, data.truncated === true) } : null;
  };

export const RANKING_DRAWERS: Readonly<Record<string, (data: Json) => AiCardEvent | null>> = {
  list_active_tokens: rankingDrawer(toRankedToken, (items, truncated) => ({ kind: 'tokens', sort: 'active', items, truncated })),
  list_recent_tokens: rankingDrawer(toRankedToken, (items, truncated) => ({ kind: 'tokens', sort: 'recent', items, truncated })),
  list_top_holder_tokens: rankingDrawer(toRankedToken, (items, truncated) => ({ kind: 'tokens', sort: 'holders', items, truncated })),
  list_active_nft_collections: rankingDrawer(item => toRankedCollection(item, true), (items, truncated) => ({ kind: 'collections', sort: 'active', items, truncated })),
  list_top_nft_collections: rankingDrawer(item => toRankedCollection(item, false), (items, truncated) => ({ kind: 'collections', sort: 'top', items, truncated })),
  list_recent_nft_collections: rankingDrawer(item => toRankedCollection(item, false), (items, truncated) => ({ kind: 'collections', sort: 'recent', items, truncated })),
  list_recent_nft_mints: rankingDrawer(toNftMint, (items, truncated) => ({ kind: 'mints', items, truncated })),
};
