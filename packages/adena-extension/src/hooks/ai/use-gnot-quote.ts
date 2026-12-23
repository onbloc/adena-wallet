import { getTokenPriceKeyOf, makeTokenValue } from '@common/utils/price-utils';
import { useNetwork } from '@hooks/use-network';
import { MainPortfolio } from '@hooks/wallet/use-main-portfolio';
import { TokenBalanceType, TokenPrice } from '@types';
import BigNumber from 'bignumber.js';

export interface GnotQuote {
  token: TokenBalanceType | null;
  price: TokenPrice | null;
  /** Rendered balance; null while unknown. */
  balance: string | null;
  worth: number | null;
}

/** GNOT's balance and price out of the home portfolio. */
export const useGnotQuote = ({ balance: source, tokenPrices }: MainPortfolio): GnotQuote => {
  const { currentNetwork } = useNetwork();
  const token = source.currentBalances.find(
    ({ main, networkId }) => main && networkId === currentNetwork.networkId,
  ) ?? null;
  const price = token ? tokenPrices[getTokenPriceKeyOf(token)] ?? null : null;
  const amount = token && token.amount.value !== '' ? BigNumber(token.amount.value) : null;
  const known = amount?.isFinite() && !source.errorNetworkIds.has(currentNetwork.networkId);
  const balance = known ? amount?.toFormat() ?? null : null;
  const worth = balance !== null && price ? makeTokenValue(balance, price)?.usdValue ?? null : null;
  return { token, price, balance, worth };
};
