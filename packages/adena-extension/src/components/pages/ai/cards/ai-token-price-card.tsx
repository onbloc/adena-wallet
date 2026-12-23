import type { TokenPriceCard } from '@adena-wallet/ai-sdk';
import mixins from '@styles/mixins';
import BigNumber from 'bignumber.js';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

import { AiCard } from '../ai-button';
import { AiChangeChip } from '../ai-change-chip';
import { AiLabel } from '../ai-layout';
import { AiCardProps } from './card-context';
import { CardNote, CardPath, CardSection } from './card-parts';

/** How the AI service names native GNOT. */
export const NATIVE_ASSET = 'gno-land';

/** Keeps the first digits of a small price, never as an exponent. */
export const formatPriceText = (price: string): string => {
  const value = BigNumber(price);
  return `$${value.isLessThan(1) ? value.precision(4).toFormat() : value.toFormat(2, BigNumber.ROUND_DOWN)}`;
};

const formatTime = (time: number): string =>
  new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(time);

export const AiTokenPriceCard = ({ card, chainId }: AiCardProps<TokenPriceCard>): ReactElement => {
  const isNative = card.asset === NATIVE_ASSET;
  const notes = [
    card.stale && 'This price may be out of date.',
    card.priceAt === null ? 'The time of this price is unknown.' : `As of ${formatTime(card.priceAt)}`,
    `Source: ${card.provider}`,
    card.sourceChain !== chainId && `Price on ${card.sourceChain}, not on this network`,
  ].filter(Boolean);
  return (
    <CardSection aria-label='Price'>
      <AiCard>
        <Column>
          <AiLabel>
            {[card.symbol ?? (isNative ? 'GNOT' : 'Token'), 'price', card.change24hPercent !== null && '· 24h']
              .filter(Boolean).join(' ')}
          </AiLabel>
          <Row>
            <Price>{formatPriceText(card.price)}</Price>
            {card.change24hPercent !== null && <AiChangeChip rate={card.change24hPercent} />}
          </Row>
          {/* Anyone can make a token with a known symbol. */}
          {!isNative && <CardPath>{card.asset}</CardPath>}
        </Column>
      </AiCard>
      {notes.map(note => <CardNote key={String(note)}>{note}</CardNote>)}
    </CardSection>
  );
};

const Column = styled.div`
  ${mixins.flex({ align: 'flex-start' })};
  gap: 4px;
  min-width: 0;
`;

const Row = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  flex-wrap: wrap;
  gap: 8px;
`;

const Price = styled.span`
  font-size: 26px;
  font-weight: 700;
  line-height: 30px;
  letter-spacing: -0.6px;
  overflow-wrap: anywhere;
`;
