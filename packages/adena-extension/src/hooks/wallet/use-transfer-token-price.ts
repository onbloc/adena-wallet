import { getPriceTokenId } from '@common/utils/price-utils';
import { FeeTokenQuote, useFeeTokenPrice } from '@hooks/wallet/use-fee-token-price';
import { TokenModel } from '@types';
import { useMemo } from 'react';

/** USD quote for the token being sent, identified like the wallet main's rows. No token, no quote. */
export const useTransferTokenPrice = (token: TokenModel | null | undefined): FeeTokenQuote => {
  const priceTokenId = token ? getPriceTokenId(token) : null;
  const networkId = token?.networkId;
  const decimals = token?.decimals;
  const request = useMemo(
    () =>
      priceTokenId !== null && networkId !== undefined
        ? { tokenId: priceTokenId, networkId, decimals }
        : null,
    [priceTokenId, networkId, decimals],
  );

  // With an explicit request the denom is never consulted; an empty one keeps a
  // missing token from falling back to GNOT's price.
  return useFeeTokenPrice('', request);
};
