import { formatUSD } from '@common/utils/price-utils';
import useAppNavigate from '@hooks/use-app-navigate';
import { MainPortfolio } from '@hooks/wallet/use-main-portfolio';
import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import { RoutePath } from '@types';
import BigNumber from 'bignumber.js';
import React, { ReactElement, useState } from 'react';
import styled from 'styled-components';

import { AiChangeChip } from './ai-change-chip';
import { AiIcon } from './ai-icons';

export interface AiPortfolioProps {
  portfolio: Pick<
    MainPortfolio,
    'balance' | 'tokens' | 'portfolioValue' | 'headline' | 'mainBalanceValue'
  >;
  historyDisabled?: boolean;
  onClickHistory: () => void;
}

/** Counts what is held; empty while a missing balance could still be one. */
const assetCountText = ({ tokens, headline, balance }: AiPortfolioProps['portfolio']): string => {
  const amounts = tokens.map(({ balanceAmount }) => BigNumber(balanceAmount.value.replace(/,/g, '')));
  const held = amounts.filter(amount => amount.gt(0)).length;
  if (held > 0) return `${held} ${held === 1 ? 'asset' : 'assets'}`;
  // A failed network keeps its last balances, so a zero there says nothing.
  const failed = balance.currentBalances.some(({ display, networkId }) =>
    display && balance.errorNetworkIds.has(networkId));
  return failed || headline.loading || amounts.some(amount => amount.isNaN()) ? '' : 'No asset';
};

export const AiPortfolio = ({
  portfolio,
  historyDisabled,
  onClickHistory,
}: AiPortfolioProps): ReactElement => {
  const { balance, tokens, portfolioValue, headline, mainBalanceValue } = portfolio;
  const { navigate } = useAppNavigate();
  const [open, setOpen] = useState(false);

  const total = ((): string => {
    if (headline.loading) return '...';
    if (headline.mode === 'usd') {
      return headline.unavailable || !portfolioValue ? '-' : formatUSD(portfolioValue.totalUSDValue);
    }
    return `${mainBalanceValue} ${balance.mainTokenBalance?.denom ?? ''}`.trim();
  })();
  const changeRate = headline.mode === 'usd' && !headline.loading && !headline.unavailable
    ? portfolioValue?.changeRate ?? null
    : null;

  const onClickToken = (tokenId: string): void => {
    const tokenBalance = balance.currentBalances.find(token => token.tokenId === tokenId);
    if (tokenBalance) navigate(RoutePath.TokenDetails, { state: { tokenBalance } });
  };

  return (
    <Wrapper>
      <TopRow>
        <Summary type='button' aria-expanded={open} onClick={(): void => setOpen(!open)}>
          <Total>{total}</Total>
          {changeRate !== null && <AiChangeChip rate={changeRate} />}
          <Count>{assetCountText(portfolio)}</Count>
          <AiIcon name={open ? 'up' : 'down'} size={16} />
        </Summary>
        <HistoryButton
          type='button'
          aria-label='History'
          title='History'
          disabled={historyDisabled}
          onClick={onClickHistory}
        >
          <AiIcon name='history' size={17} />
        </HistoryButton>
      </TopRow>
      {open && tokens.map(token => (
        <Asset key={token.tokenId} type='button' onClick={(): void => onClickToken(token.tokenId)}>
          <img src={token.logo} alt='' />
          <b>{token.balanceAmount.denom}</b>
          <Amount>{token.balanceAmount.value || '-'}</Amount>
          <Usd>{token.tokenValue ? formatUSD(token.tokenValue.usdValue) : '-'}</Usd>
          <AiIcon name='right' size={12} />
        </Asset>
      ))}
    </Wrapper>
  );
};

const Wrapper = styled.div`
  ${mixins.flex({ align: 'stretch' })};
  gap: 4px;
`;

const TopRow = styled.div`
  ${mixins.flex({ direction: 'row', align: 'stretch' })};
  gap: 6px;
`;

const Summary = styled.button`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  flex: 1;
  min-width: 0;
  height: 40px;
  gap: 8px;
  padding: 0 12px 0 14px;
  border-radius: 14px;
  color: ${getTheme('neutral', '_1')};
  background-color: ${getTheme('neutral', '_7')};
`;

const Total = styled.span`
  overflow: hidden;
  font-size: 16px;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const Count = styled.span`
  flex-shrink: 0;
  margin-left: auto;
  font-size: 12.5px;
  color: ${getTheme('neutral', '_3')};
`;

const HistoryButton = styled.button`
  ${mixins.flex()};
  flex-shrink: 0;
  width: 40px;
  border-radius: 14px;
  color: ${getTheme('neutral', '_1')};
  background-color: ${getTheme('neutral', '_7')};

  &:disabled {
    opacity: 0.4;
  }
`;

const Asset = styled.button`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  height: 30px;
  gap: 8px;
  padding: 0 10px;
  border-radius: 10px;
  font-size: 12px;
  color: ${getTheme('neutral', '_2')};
  background-color: ${getTheme('neutral', '_9')};

  img {
    width: 16px;
    height: 16px;
    border-radius: 8px;
  }

  b {
    font-weight: 600;
  }

  svg {
    color: ${getTheme('neutral', '_4')};
  }

  &:hover {
    background-color: ${getTheme('neutral', '_7')};
  }
`;

const Amount = styled.span`
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-align: right;
  text-overflow: ellipsis;
  color: ${getTheme('neutral', '_3')};
`;

const Usd = styled.span`
  min-width: 46px;
  font-weight: 600;
  text-align: right;
`;
