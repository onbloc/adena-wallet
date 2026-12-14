import { SwapToken } from '../domain/swap';
import { tokenPriceKey } from '../domain/token';
import { TokenPriceMap } from '../services/price.service';
import { changeTrend, formatCompactUSD, formatTokenChange, formatTokenPriceUSD, Trend } from '../utils/price';

export interface TopTokenView {
  key: string;
  token: SwapToken;
  name: string;
  symbol: string;
  imageUrl?: string;
  localIcon?: SwapToken['localIcon'];
  // e.g. "$1.02B Vol"; undefined without volume data.
  volumeLabel?: string;
  priceLabel?: string;
  changeLabel?: string;
  trend: Trend;
}

// Verified DEX tokens by 24h volume (unknown volume last). The wallet's price feed leads for price and change,
// with the DEX price as a fallback.
export const toTopTokens = (tokens: SwapToken[], prices: TokenPriceMap | undefined, limit: number): TopTokenView[] =>
  tokens
    .filter(token => token.verified)
    .sort((a, b) => (b.volume24hUsd ?? -1) - (a.volume24hUsd ?? -1) || a.symbol.localeCompare(b.symbol))
    .slice(0, limit)
    .map((token) => {
      const price = prices?.[tokenPriceKey(token.id, token.networkId)];
      const usd = price?.usd ?? token.priceUsd;
      const change = price?.change24h ?? null;

      return {
        key: token.id,
        token,
        name: token.name,
        symbol: token.symbol,
        imageUrl: token.imageUrl,
        localIcon: token.localIcon,
        volumeLabel: token.volume24hUsd === undefined ? undefined : `${formatCompactUSD(token.volume24hUsd)} Vol`,
        priceLabel: usd === undefined ? undefined : formatTokenPriceUSD(usd),
        changeLabel: change === null ? undefined : formatTokenChange(change),
        trend: changeTrend(change),
      };
    });
