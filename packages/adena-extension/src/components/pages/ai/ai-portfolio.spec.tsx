import theme from '@styles/theme';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from 'styled-components';

import { AiPortfolio, AiPortfolioProps } from './ai-portfolio';

const renderPortfolio = (amounts: string[], loading = false): void => {
  const portfolio = {
    balance: { currentBalances: [], mainTokenBalance: null },
    tokens: amounts.map((value, index) => ({
      tokenId: `t${index}`, logo: '', name: '', balanceAmount: { value, denom: `T${index}` }, tokenValue: null,
    })),
    portfolioValue: null,
    headline: { mode: 'native', loading, unavailable: false },
    mainBalanceValue: '0',
  } as unknown as AiPortfolioProps['portfolio'];
  render(
    <ThemeProvider theme={theme}>
      <MemoryRouter><AiPortfolio portfolio={portfolio} onClickHistory={vi.fn()} /></MemoryRouter>
    </ThemeProvider>,
  );
};

describe('the asset count', () => {
  it.each([
    [['0', '0', '0'], 'No asset'],
    [[], 'No asset'],
    [['0', '0.000001', '0'], '1 asset'],
    [['1,234.5', '2', '0'], '2 assets'],
    [['3', '', '-'], '1 asset'],
  ])('of the balances %j is %s', (amounts, text) => {
    renderPortfolio(amounts);
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it.each([
    ['is not read', ['0', ''], false],
    ['cannot be read', ['0', '-'], false],
    ['is loading', [], true],
  ])('says nothing while a balance %s', (_name, amounts, loading) => {
    renderPortfolio(amounts, loading);
    expect(screen.queryByText(/asset/)).toBeNull();
  });
});
