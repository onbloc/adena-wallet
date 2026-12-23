import { formatUSD } from '@common/utils/price-utils';
import { TokenChangeRate } from '@components/molecules';
import useAppNavigate from '@hooks/use-app-navigate';
import { MainPortfolio } from '@hooks/wallet/use-main-portfolio';
import mixins from '@styles/mixins';
import { fonts, getTheme } from '@styles/theme';
import { RoutePath } from '@types';
import React, { ReactElement, useState } from 'react';
import styled from 'styled-components';

import { AiIcon } from './ai-icons';

export interface AiPortfolioProps {
  portfolio: Pick<
    MainPortfolio,
    'balance' | 'tokens' | 'portfolioValue' | 'headline' | 'mainBalanceValue'
  >;
  historyDisabled?: boolean;
  onClickHistory: () => void;
}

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
          {changeRate !== null && <TokenChangeRate rate={changeRate} variant='badge' />}
          <Count>{`${tokens.length} ${tokens.length === 1 ? 'asset' : 'assets'}`}</Count>
          <AiIcon name={open ? 'up' : 'down'} size={12} />
        </Summary>
        <HistoryButton
          type='button'
          aria-label='History'
          title='History'
          disabled={historyDisabled}
          onClick={onClickHistory}
        >
          <AiIcon name='history' />
        </HistoryButton>
      </TopRow>
      {open && tokens.map(token => (
        <Asset key={token.tokenId} type='button' onClick={(): void => onClickToken(token.tokenId)}>
          <img src={token.logo} alt='' />
          <b>{token.balanceAmount.denom}</b>
          <Amount>{token.balanceAmount.value || '-'}</Amount>
          <Usd>{token.tokenValue ? formatUSD(token.tokenValue.usdValue) : '-'}</Usd>
          <AiIcon name='right' size={10} />
        </Asset>
      ))}
    </Wrapper>
  );
};

const Wrapper = styled.div`
  ${mixins.flex({ align: 'stretch' })};
  gap: 6px;
`;

const TopRow = styled.div`
  ${mixins.flex({ direction: 'row', align: 'stretch' })};
  gap: 8px;
`;

const Summary = styled.button`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  flex: 1;
  min-width: 0;
  height: 40px;
  gap: 8px;
  padding: 0 14px;
  border-radius: 14px;
  color: ${getTheme('neutral', '_1')};
  background-color: ${getTheme('neutral', '_7')};
`;

const Total = styled.span`
  ${fonts.body1Bold};
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const Count = styled.span`
  ${fonts.body3Reg};
  flex-shrink: 0;
  margin-left: auto;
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
  ${fonts.body3Reg};
  height: 32px;
  gap: 8px;
  padding: 0 12px;
  border-radius: 10px;
  color: ${getTheme('neutral', '_1')};
  background-color: ${getTheme('neutral', '_9')};

  img {
    width: 18px;
    height: 18px;
    border-radius: 9px;
  }

  b {
    font-weight: 700;
  }
`;

const Amount = styled.span`
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-align: right;
  text-overflow: ellipsis;
`;

const Usd = styled.span`
  min-width: 48px;
  text-align: right;
  color: ${getTheme('neutral', '_3')};
`;
