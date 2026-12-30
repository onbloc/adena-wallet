import type { TokenPriceHistory } from '@adena-wallet/ai-sdk';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

const SIZES = {
  small: { width: 96, height: 34, top: 6, bottom: 27 },
  /** As wide as the card it stands in. */
  large: { width: 290, height: 96, top: 8, bottom: 88 },
};

/** The line of a price over the days the service gives. */
export const AiSparkline = ({ history, symbol, large = false }: {
  history: TokenPriceHistory;
  symbol: string;
  large?: boolean;
}): ReactElement => {
  const { width, height, top, bottom } = SIZES[large ? 'large' : 'small'];
  const prices = history.points.map(({ price }) => Number(price));
  const low = Math.min(...prices);
  const span = Math.max(...prices) - low;
  const points = prices.map((price, index) => {
    const x = 1 + (index * (width - 2)) / (prices.length - 1);
    const y = span > 0 ? bottom - ((price - low) / span) * (bottom - top) : height / 2;
    return [Number(x.toFixed(2)), Number(y.toFixed(2))];
  });
  const rising = prices[prices.length - 1] >= prices[0];
  const [lastX, lastY] = points[points.length - 1];
  return (
    <Chart
      $rising={rising}
      role='img'
      aria-label={`${symbol} price, last ${history.days} days, trending ${rising ? 'up' : 'down'}`}
      width={large ? '100%' : width}
      height={large ? undefined : height}
      viewBox={`0 0 ${width} ${height}`}
      fill='none'
    >
      <title>{`${history.days}-day price · ${history.source}`}</title>
      <path
        d={points.map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${x} ${y}`).join(' ')}
        stroke='currentColor'
        strokeWidth='2'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
      <circle cx={lastX} cy={lastY} r='2.5' fill='currentColor' />
    </Chart>
  );
};

const Chart = styled.svg<{ $rising: boolean }>`
  flex-shrink: 0;
  overflow: visible;
  color: ${({ $rising, theme }): string => ($rising ? theme.green._5 : theme.red._5)};
`;
