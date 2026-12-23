import { formatUSD } from '@common/utils/price-utils';
import { TokenChangeRate } from '@components/molecules';
import mixins from '@styles/mixins';
import { fonts, getTheme } from '@styles/theme';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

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
    <Card>
      <Label>GNOT PRICE · 24H</Label>
      <PriceRow>
        <Price>{formatUnitPrice(price)}</Price>
        {change24h !== null && <TokenChangeRate rate={change24h} variant='badge' />}
      </PriceRow>
      <Details>
        <div>
          <Label>YOU HOLD</Label>
          <Value>{balance === null ? '-' : `${balance} GNOT`}</Value>
        </div>
        <div>
          <Label>WORTH</Label>
          <Value>{worth === null ? '-' : formatUSD(worth)}</Value>
        </div>
      </Details>
    </Card>
    <Buttons>
      <CardButton type='button' className='primary' onClick={onClickSwap}>Swap GNOT</CardButton>
      <CardButton type='button' onClick={onClickSend}>Send</CardButton>
      <CardButton type='button' onClick={onClickScan}>GnoScan ↗</CardButton>
    </Buttons>
  </Wrapper>
);

const Wrapper = styled.section`
  ${mixins.flex({ align: 'stretch' })};
  gap: 8px;
  margin-bottom: 14px;
`;

const Card = styled.div`
  padding: 14px;
  border: 1px solid ${getTheme('neutral', '_7')};
  border-radius: 14px;
  background-color: ${getTheme('neutral', '_9')};
`;

const Label = styled.p`
  ${fonts.captionReg};
  color: ${getTheme('neutral', '_3')};
`;

const PriceRow = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  gap: 8px;
`;

const Price = styled.span`
  ${fonts.header4};
`;

const Details = styled.div`
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid ${getTheme('neutral', '_7')};
`;

const Value = styled.p`
  ${fonts.body2Bold};
  overflow-wrap: anywhere;
`;

const Buttons = styled.div`
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
`;

const CardButton = styled.button`
  ${fonts.body3Bold};
  height: 34px;
  border-radius: 10px;
  background-color: ${getTheme('neutral', '_7')};

  &:hover {
    background-color: ${getTheme('neutral', 'b')};
  }

  &.primary {
    background-color: ${getTheme('primary', '_6')};
  }
`;
