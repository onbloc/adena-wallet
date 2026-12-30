import type { TokenPriceCard } from '@adena-wallet/ai-sdk';
import BigNumber from 'bignumber.js';
import React, { ReactElement } from 'react';

import { AiPriceCard, AiPriceCardProps } from '../ai-price-card';
import { AiCardProps } from './card-context';

/** How the AI service names native GNOT. */
export const NATIVE_ASSET = 'gno-land';

const formatTime = (time: number): string =>
  new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(time);

/** What only the wallet knows of the token; the service is never asked for it. */
export interface PriceCardWallet {
  /** In the token's own unit; null while unknown. */
  amount: string | null;
  symbol?: string;
  actions?: Pick<AiPriceCardProps, 'disabled' | 'onClickSwap' | 'onClickBuy' | 'onClickSend' | 'onClickScan'>;
}

export const AiTokenPriceCard = ({
  card,
  chainId,
  wallet,
}: AiCardProps<TokenPriceCard> & { wallet?: PriceCardWallet }): ReactElement => {
  const isNative = card.asset === NATIVE_ASSET;
  const otherChain = card.sourceChain !== chainId;
  const asOf = card.priceAt === null ? null : `As of ${formatTime(card.priceAt)}`;
  const notes = [
    card.stale && 'This price may be out of date.',
    card.priceAt === null ? 'The time of this price is unknown.' : card.stale && asOf,
    otherChain && `Price on ${card.sourceChain}, not on this network`,
  ].filter((note): note is string => !!note);
  const amount = wallet?.amount ?? null;
  return (
    <AiPriceCard
      price={card.price}
      change24h={card.change24hPercent}
      symbol={card.symbol ?? (isNative ? 'GNOT' : 'Token')}
      balanceSymbol={wallet?.symbol}
      balance={amount === null ? null : BigNumber(amount).toFormat()}
      // A price of another chain says nothing about the worth of this balance.
      worth={amount === null || otherChain ? null : BigNumber(amount).times(card.price).toNumber()}
      history={card.history}
      assetPath={isNative ? undefined : card.asset}
      notes={notes}
      source={[`Source: ${card.provider}`, asOf].filter(Boolean).join(' · ')}
      {...wallet?.actions}
    />
  );
};
