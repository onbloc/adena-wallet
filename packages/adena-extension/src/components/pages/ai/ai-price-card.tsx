import { formatUSD } from '@common/utils/price-utils';
import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

import { AiButton, AiButtonRow, AiCard } from './ai-button';
import { AiChangeChip } from './ai-change-chip';
import { AiLabel } from './ai-layout';

export interface AiPriceCardProps {
  price: number;
  change24h: number | null;
  /** Rendered GNOT balance; null while unknown. */
  balance: string | null;
  worth: number | null;
  onClickSwap: () => void;
  onClickSend: () => void;
  onClickScan: () => void;
}

export const formatUnitPrice = (price: number): string =>
  price > 0 && price < 1 ? `$${price.toPrecision(4)}` : formatUSD(price);

export const AiPriceCard = ({
  price,
  change24h,
  balance,
  worth,
  onClickSwap,
  onClickSend,
  onClickScan,
}: AiPriceCardProps): ReactElement => (
  <Wrapper>
    <AiCard>
      <Column>
        <AiLabel>GNOT price · 24h</AiLabel>
        <PriceRow>
          <Price>{formatUnitPrice(price)}</Price>
          {change24h !== null && <AiChangeChip rate={change24h} />}
        </PriceRow>
      </Column>
      <Divider />
      <Details>
        <Column>
          <AiLabel>You hold</AiLabel>
          <Value>{balance === null ? '-' : `${balance} GNOT`}</Value>
        </Column>
        <Column>
          <AiLabel>Worth</AiLabel>
          <Value>{worth === null ? '-' : formatUSD(worth)}</Value>
        </Column>
      </Details>
    </AiCard>
    <AiButtonRow>
      <AiButton $primary $fill $height={38} onClick={onClickSwap}>Swap GNOT</AiButton>
      <AiButton $fill $height={38} onClick={onClickSend}>Send</AiButton>
      <AiButton $fill $height={38} onClick={onClickScan}>GnoScan ↗</AiButton>
    </AiButtonRow>
  </Wrapper>
);

const Wrapper = styled.section`
  ${mixins.flex({ align: 'stretch' })};
  gap: 10px;
`;

const Column = styled.div`
  ${mixins.flex({ align: 'flex-start' })};
  gap: 4px;
  min-width: 0;
`;

const PriceRow = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  gap: 8px;
`;

const Price = styled.span`
  font-size: 26px;
  font-weight: 700;
  line-height: 30px;
  letter-spacing: -0.6px;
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
