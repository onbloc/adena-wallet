import { ChatRankingRowView, ChatRankingView, Trend } from '../components/view-models';
import { AiNftMint, AiRankedCollection, AiRankedToken, AiRanking } from '../domain/ai';
import { Token, TokenPrice } from '../domain/token';
import { formatAddress } from '../utils/address';
import { BigNumber } from '../utils/big-number';
import { changeTrend, formatChangeRate, formatTokenPriceUSD } from '../utils/price';
import { formatShortDateTime } from './activity.presenter';

const TOKEN_TITLES = { active: 'Most active tokens', recent: 'Newest tokens', holders: 'Top tokens by holders' } as const;
const COLLECTION_TITLES = { active: 'Most active NFT collections', top: 'Top NFT collections', recent: 'Newest NFT collections' } as const;

// "1,234 holders", "1 holder"; a count may be an exact integer text.
const plural = (value: number | string, noun: string): string => `${new BigNumber(value).toFormat()} ${Number(value) === 1 ? noun : `${noun}s`}`;

const join = (parts: (string | undefined)[]): string | undefined => parts.filter(Boolean).join(' · ') || undefined;

export interface RankedTokenPricing {
  tokenOf: (item: AiRankedToken) => Token;
  priceOf: (token: Token) => TokenPrice | undefined;
  priceLoading: boolean;
}

const tokenRow = (item: AiRankedToken, rank: number, sort: 'active' | 'recent' | 'holders', pricing: RankedTokenPricing): ChatRankingRowView => {
  const token = pricing.tokenOf(item);
  const price = pricing.priceOf(token);
  const created = formatShortDateTime(item.createdAt);
  const metric = {
    active: plural(item.transactions24h, 'tx') + ' (24h)',
    holders: item.holders === null ? undefined : plural(item.holders, 'holder'),
    recent: created && `${item.creationConfirmed ? 'Created' : 'Indexed'} ${created}`,
  }[sort];

  return {
    key: `${rank}:${item.path}`,
    rank,
    name: item.name || item.symbol,
    caption: join([item.symbol, metric]),
    value: price ? formatTokenPriceUSD(price.usd) : undefined,
    detail: price?.change24h === null || price?.change24h === undefined ? undefined : formatChangeRate(price.change24h),
    trend: changeTrend(price?.change24h),
    token: { symbol: token.symbol, localIcon: token.localIcon, imageUrl: token.imageUrl },
    valueLoading: !price && pricing.priceLoading,
  };
};

const collectionRow = (item: AiRankedCollection, rank: number, sort: 'active' | 'top' | 'recent'): ChatRankingRowView => {
  const holders = item.holders === null ? undefined : plural(item.holders, 'holder');
  const base = { key: `${rank}:${item.id}`, rank, name: item.name || item.symbol, trend: Trend.NEUTRAL };

  if (sort === 'active' && item.activity) {
    const { mints, transfers, burns, events } = item.activity;

    return {
      ...base,
      caption: join([item.symbol, holders]),
      value: plural(events, 'event'),
      detail: join([mints > 0 ? plural(mints, 'mint') : undefined, transfers > 0 ? plural(transfers, 'transfer') : undefined, burns > 0 ? plural(burns, 'burn') : undefined]),
    };
  }

  if (sort === 'top') {
    return { ...base, caption: join([item.symbol, item.totalSupply === null ? undefined : plural(item.totalSupply, 'NFT')]), value: holders };
  }

  return { ...base, caption: join([item.symbol, holders]), value: formatShortDateTime(item.createdAt) };
};

const mintRow = (item: AiNftMint, rank: number): ChatRankingRowView => ({
  key: `${rank}:${item.blockHeight}:${item.nftId}`,
  rank,
  name: `${item.collectionName || item.collectionSymbol} #${item.nftId}`,
  caption: join([item.collectionSymbol, `to ${formatAddress(item.to)}`]),
  value: formatShortDateTime(item.mintedAt),
  trend: Trend.NEUTRAL,
});

// Rows are ranked first to last as the lookup returned them; ranks are one-based.
export const toRankingView = (ranking: AiRanking, pricing: RankedTokenPricing): ChatRankingView => {
  const rows = ranking.kind === 'tokens'
    ? ranking.items.map((item, index) => tokenRow(item, index + 1, ranking.sort, pricing))
    : ranking.kind === 'collections'
      ? ranking.items.map((item, index) => collectionRow(item, index + 1, ranking.sort))
      : ranking.items.map((item, index) => mintRow(item, index + 1));

  const title = ranking.kind === 'tokens' ? TOKEN_TITLES[ranking.sort] : ranking.kind === 'collections' ? COLLECTION_TITLES[ranking.sort] : 'Latest NFT mints';

  return { title, rows, truncated: ranking.truncated };
};
