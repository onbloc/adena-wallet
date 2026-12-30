import UnknownTokenIcon from '@assets/common-unknown-token.svg';
import { CHAIN_ICON_MAP, COSMOS_TOKEN_ICON_MAP } from '@assets/icons/cosmos-icons';
import {
  aggregateTokenValues,
  getTokenPriceKeyOf,
  makeTokenValue,
  PortfolioValue,
  toTokenPriceRequest,
} from '@common/utils/price-utils';
import { getMainHeadlineState, MainHeadlineState } from '@hooks/helpers/main-headline-state';
import { getPortfolioBalanceState } from '@hooks/helpers/portfolio-balance-state';
import { useNetwork } from '@hooks/use-network';
import { useTokenBalance } from '@hooks/use-token-balance';
import { useTokenMetainfo } from '@hooks/use-token-metainfo';
import { useTokenPrices } from '@hooks/use-token-prices';
import { MainToken, TokenPriceMap, TokenPriceRequest, TokenValue } from '@types';
import BigNumber from 'bignumber.js';
import { useMemo } from 'react';

export interface MainPortfolio {
  balance: ReturnType<typeof useTokenBalance>;
  tokens: MainToken[];
  tokenPrices: TokenPriceMap;
  isAwaitingQuotes: boolean;
  isQuotePartial: boolean;
  /** Null when nothing on screen is quoted. */
  portfolioValue: PortfolioValue | null;
  usdDisplayMode: boolean;
  mainBalanceValue: string;
  headline: MainHeadlineState;
}

/** Balances, quotes and the total shown by both the wallet home and the AI home. */
export const useMainPortfolio = (vestingInfo: MainToken['vesting'] = null): MainPortfolio => {
  const balance = useTokenBalance();
  const { mainTokenBalance, mainTokenUnavailable, currentBalances, loadingTokenKeys, errorNetworkIds }
    = balance;
  const { currentNetwork } = useNetwork();
  const { getTokenImage } = useTokenMetainfo();

  const displayedBalances = useMemo(
    () => currentBalances.filter(tokenBalance => tokenBalance.display),
    [currentBalances],
  );

  // Only rows on screen are quoted; hidden tokens are not part of the total.
  // `decimals` rides along because a token quoted under another asset (wugnot
  // under GNOT) needs it to restate that asset's price in its own unit.
  const priceRequests = useMemo<TokenPriceRequest[]>(
    () => displayedBalances.map(toTokenPriceRequest),
    [displayedBalances],
  );

  // Until the first quotes land, the screen cannot tell whether it is in USD
  // mode, so the headline and rows stay on skeletons instead of flipping.
  // Quotes reused from before a remount may miss a holding; the total and that
  // row wait for the current answer, and past the wait limit the total is
  // withheld rather than shown as a partial sum.
  const { tokenPrices, isAwaitingQuotes, isQuoteIncomplete, isQuotePartial }
    = useTokenPrices(priceRequests);

  const tokens = useMemo<MainToken[]>(() => {
    return displayedBalances.map((tokenBalance) => {
      const isCosmos = tokenBalance.networkId !== currentNetwork.networkId;
      const hasAmount = tokenBalance.amount.value !== '';
      const parsed = hasAmount ? BigNumber(tokenBalance.amount.value) : null;
      // Treat non-finite values as a load failure — a malformed balance
      // string would otherwise stringify to "NaN" and leak into the row.
      const displayValue = !parsed ? '' : parsed.isFinite() ? parsed.toFormat() : '-';
      // No usable balance means no USD value either.
      const tokenValue = parsed?.isFinite()
        ? makeTokenValue(
            displayValue,
            tokenPrices[getTokenPriceKeyOf(tokenBalance)],
          )
        : null;
      return {
        tokenId: tokenBalance.tokenId,
        logo:
          getTokenImage(tokenBalance)
          || COSMOS_TOKEN_ICON_MAP[tokenBalance.tokenId]
          // Last resort before the placeholder: whatever the token's own
          // contract data carried, since gno-token-resource describes only the
          // tokens someone has curated.
          || tokenBalance.image
          || `${UnknownTokenIcon}`,
        name: tokenBalance.name,
        balanceAmount: {
          value: displayValue,
          // When fetch errored the row's amount is EMPTY_AMOUNT (denom='').
          // Fall back to the token's own symbol so the error state can read
          // "⚠ - ATONE" instead of dropping the unit entirely.
          denom: tokenBalance.amount.denom || tokenBalance.symbol,
        },
        chainIconUrl: isCosmos ? CHAIN_ICON_MAP[tokenBalance.networkId] : undefined,
        tokenValue,
        // A grant lives on the Gno account, so only the native row can show it.
        vesting: !isCosmos && tokenBalance.main ? vestingInfo : null,
      };
    });
  }, [displayedBalances, tokenPrices, getTokenImage, currentNetwork, vestingInfo]);

  // Null when nothing on screen is quoted: keep the native-balance headline.
  const portfolioValue = useMemo<PortfolioValue | null>(() => {
    const values = tokens
      .map(token => token.tokenValue)
      .filter((tokenValue): tokenValue is TokenValue => !!tokenValue);

    return values.length === 0 ? null : aggregateTokenValues(values);
  }, [tokens]);

  // What the headline can honestly claim about the balances feeding it: a
  // failed refresh makes the total stale, and a balance that has not arrived
  // makes it partial. The row-level "-" and skeleton already say which holding
  // is affected; this says whether the total itself can be trusted.
  const { unavailable: portfolioUnavailable, incomplete: portfolioIncomplete } = useMemo(
    () =>
      getPortfolioBalanceState(displayedBalances, tokenPrices, errorNetworkIds, loadingTokenKeys),
    [displayedBalances, tokenPrices, errorNetworkIds, loadingTokenKeys],
  );

  // One quoted token switches the whole screen into USD display mode. The list
  // must not mix two row shapes, so unquoted rows keep the USD layout and read
  // "-" where their value would be.
  const usdDisplayMode = portfolioValue !== null;

  // keepPreviousData keeps the last good figure on screen when a fetch fails or
  // pauses, rendered identically to a confirmed one. The token rows already
  // respect errorNetworkIds; this headline read the cached amount directly.
  const gnoBalanceUnavailable = mainTokenUnavailable;
  const isMainBalanceLoading = mainTokenBalance === null && !gnoBalanceUnavailable;
  // Same NaN guard as the row mapping above — a malformed numeric string
  // would otherwise render as the literal "NaN" in the headline balance.
  const mainBalanceValue = ((): string => {
    if (gnoBalanceUnavailable) return '-';
    if (mainTokenBalance === null) return '';
    const parsed = BigNumber(mainTokenBalance.value);
    return parsed.isFinite() ? parsed.toFormat() : '-';
  })();

  const headline = getMainHeadlineState({
    hasPortfolioValue: portfolioValue !== null,
    portfolioUnavailable,
    portfolioIncomplete,
    isAwaitingQuotes,
    isQuotePartial,
    isQuoteIncomplete,
    isMainBalanceLoading,
    mainBalanceUnavailable: gnoBalanceUnavailable,
  });

  return {
    balance,
    tokens,
    tokenPrices,
    isAwaitingQuotes,
    isQuotePartial,
    portfolioValue,
    usdDisplayMode,
    mainBalanceValue,
    headline,
  };
};
