import type { TokenPriceCard } from '@adena-wallet/ai-sdk';
import { BUY_GNOT_MESSAGE, SEND_GNOT_MESSAGE, SWAP_GNOT_MESSAGE } from '@common/ai/suggestions';
import { useGnotQuote } from '@hooks/ai/use-gnot-quote';
import useLink from '@hooks/use-link';
import { useNetwork } from '@hooks/use-network';
import { useMainPortfolio } from '@hooks/wallet/use-main-portfolio';
import BigNumber from 'bignumber.js';
import React, { ReactElement } from 'react';

import { AiTokenPriceCard, NATIVE_ASSET, PriceCardWallet } from './cards/ai-token-price-card';
import { AiCardProps } from './cards/card-context';

/** The buttons of the GNOT price. Each sends a request or opens a page; none signs. */
export const useGnotPriceActions = (
  canAsk: boolean,
  onAsk: (message: string) => void,
): NonNullable<PriceCardWallet['actions']> => {
  const { openScannerLink } = useLink();
  return {
    disabled: !canAsk,
    onClickSwap: (): void => onAsk(SWAP_GNOT_MESSAGE),
    onClickBuy: (): void => onAsk(BUY_GNOT_MESSAGE),
    onClickSend: (): void => onAsk(SEND_GNOT_MESSAGE),
    onClickScan: (): void => openScannerLink(''),
  };
};

/** A price of the service with what the wallet holds of the token. */
export const AiWalletPriceCard = (props: AiCardProps<TokenPriceCard>): ReactElement => {
  const { card, canAsk, onAsk } = props;
  const { currentNetwork } = useNetwork();
  const portfolio = useMainPortfolio();
  const gnot = useGnotQuote(portfolio);
  const actions = useGnotPriceActions(canAsk, onAsk);
  const isNative = card.asset === NATIVE_ASSET;
  const { currentBalances, errorNetworkIds } = portfolio.balance;
  const held = currentBalances.find(
    ({ tokenId, networkId }) => tokenId === card.asset && networkId === currentNetwork.networkId,
  );
  const token = isNative ? gnot.token : held;
  const value = token && token.amount.value !== '' ? BigNumber(token.amount.value) : null;
  const amount = value?.isFinite() && !errorNetworkIds.has(currentNetwork.networkId) ? value.toFixed() : null;
  return (
    <AiTokenPriceCard
      {...props}
      wallet={{ amount, symbol: token?.symbol, actions: isNative ? actions : undefined }}
    />
  );
};
