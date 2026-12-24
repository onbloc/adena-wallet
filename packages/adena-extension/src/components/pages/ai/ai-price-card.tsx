import type { TokenPriceHistory } from '@adena-wallet/ai-sdk';
import { formatUSD } from '@common/utils/price-utils';
import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import BigNumber from 'bignumber.js';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

import { AiButton, AiCard } from './ai-button';
import { AiChangeChip } from './ai-change-chip';
import { AiIcon } from './ai-icons';
import { AiLabel } from './ai-layout';
import { AiSparkline } from './ai-sparkline';
import { CardNote, CardPath } from './cards/card-parts';

export interface AiPriceCardProps {
  /** A number of the wallet, or the decimal text of the AI service. */
  price: number | string;
  change24h: number | null;
  /** Rendered balance; null while unknown. */
  balance: string | null;
  worth: number | null;
  symbol?: string;
  /** The wallet's own symbol of the balance. */
  balanceSymbol?: string;
  history?: TokenPriceHistory;
  /** The token's path, for anything but the native coin. */
  assetPath?: string;
  notes?: string[];
  /** Where the price is from, shown on hover. */
  source?: string;
  /** Turns off the buttons that send a message. */
  disabled?: boolean;
  onClickSwap?: () => void;
  onClickBuy?: () => void;
  onClickSend?: () => void;
  onClickScan?: () => void;
}

export const formatUnitPrice = (price: number): string =>
  price > 0 && price < 1 ? `$${price.toPrecision(4)}` : formatUSD(price);

/** Keeps the first digits of a small price, never as an exponent. */
export const formatPriceText = (price: string): string => {
  const value = BigNumber(price);
  return `$${value.isLessThan(1) ? value.precision(4).toFormat() : value.toFormat(2, BigNumber.ROUND_DOWN)}`;
};

export const AiPriceCard = ({
  price,
  change24h,
  balance,
  worth,
  symbol = 'GNOT',
  balanceSymbol = symbol,
  history,
  assetPath,
  notes = [],
  source,
  disabled,
  onClickSwap,
  onClickBuy,
  onClickSend,
  onClickScan,
}: AiPriceCardProps): ReactElement => (
  <Wrapper aria-label='Price'>
    <AiCard>
      <Top>
        <Column>
          <AiLabel>{[symbol, 'price', change24h !== null && '· 24h'].filter(Boolean).join(' ')}</AiLabel>
          <PriceRow>
            <Price title={source}>
              {typeof price === 'number' ? formatUnitPrice(price) : formatPriceText(price)}
            </Price>
            {change24h !== null && <ChangeChip rate={change24h} />}
          </PriceRow>
          {/* Anyone can make a token with a known symbol. */}
          {assetPath && <CardPath>{assetPath}</CardPath>}
        </Column>
        {history && <AiSparkline history={history} symbol={symbol} />}
      </Top>
      <Divider />
      <Details>
        <Column $gap={2}>
          <AiLabel>You hold</AiLabel>
          <Value>{balance === null ? '-' : `${balance} ${balanceSymbol}`}</Value>
        </Column>
        <Column $gap={2}>
          <AiLabel>Worth</AiLabel>
          <Value>{worth === null ? '-' : formatUSD(worth)}</Value>
        </Column>
      </Details>
    </AiCard>
    {notes.map(note => <CardNote key={note}>{note}</CardNote>)}
    {(onClickSwap || onClickBuy || onClickSend || onClickScan) && (
      <Actions>
        {onClickSwap && <Action $primary $height={38} disabled={disabled} onClick={onClickSwap}>Swap GNOT</Action>}
        {onClickBuy && <Action $height={38} disabled={disabled} onClick={onClickBuy}>Buy GNOT</Action>}
        {onClickSend && <Action $height={38} disabled={disabled} onClick={onClickSend}>Send</Action>}
        {onClickScan && (
          <Action $height={38} onClick={onClickScan}>
            GnoScan
            <AiIcon name='external' size={11} />
          </Action>
        )}
      </Actions>
    )}
  </Wrapper>
);

const Wrapper = styled.section`
  ${mixins.flex({ align: 'stretch' })};
  gap: 10px;
`;

const Top = styled.div`
  ${mixins.flex({ direction: 'row', align: 'flex-end', justify: 'space-between' })};
  gap: 8px;
`;

const Column = styled.div<{ $gap?: number }>`
  ${mixins.flex({ align: 'flex-start' })};
  gap: ${({ $gap = 4 }): number => $gap}px;
  min-width: 0;
`;

const PriceRow = styled.div`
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

const ChangeChip = styled(AiChangeChip)`
  padding: 1px 6px;
  border-radius: 6px;
  background-color: ${getTheme('neutral', '_7')};

  > span {
    font-weight: 600;
  }
`;

const Divider = styled.div`
  height: 1px;
  background-color: ${getTheme('neutral', '_7')};
`;

const Details = styled.div`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
`;

const Value = styled.span`
  font-size: 14px;
  font-weight: 600;
  line-height: 18px;
  overflow-wrap: anywhere;
`;

const Actions = styled.div`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
`;

const Action = styled(AiButton)`
  gap: 5px;
  font-size: 13px;
`;
