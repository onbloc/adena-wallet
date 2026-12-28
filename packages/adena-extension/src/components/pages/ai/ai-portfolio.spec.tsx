const mocks = vi.hoisted(() => ({ balance: {} as object }));

vi.mock('@hooks/use-token-balance', () => ({ useTokenBalance: (): object => mocks.balance }));
vi.mock('@hooks/use-token-prices', () => ({
  useTokenPrices: (): object => ({ tokenPrices: {}, isAwaitingQuotes: false, isQuoteIncomplete: false, isQuotePartial: false }),
}));
vi.mock('@hooks/use-token-metainfo', () => ({ useTokenMetainfo: (): object => ({ getTokenImage: (): string => '' }) }));
vi.mock('@hooks/use-network', () => ({ useNetwork: (): object => ({ currentNetwork: { networkId: 'gno' } }) }));

import { useMainPortfolio } from '@hooks/wallet/use-main-portfolio';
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

  describe('when the refresh of a network fails', () => {
    const balanceOf = (amounts: { gno: string; cosmos: string }, failed: string[] = []): object => ({
      currentBalances: Object.entries(amounts).map(([networkId, value]) => (
        { tokenId: networkId, networkId, main: networkId === 'gno', display: true, symbol: networkId, amount: { value, denom: networkId } }
      )),
      mainTokenBalance: { value: amounts.gno, denom: 'gno' },
      mainTokenUnavailable: failed.includes('gno'),
      errorNetworkIds: new Set(failed),
      loadingTokenKeys: new Set(),
    });
    const Home = (): React.ReactElement => <AiPortfolio portfolio={useMainPortfolio()} onClickHistory={vi.fn()} />;
    const app = (): React.ReactElement => (
      <ThemeProvider theme={theme}><MemoryRouter><Home /></MemoryRouter></ThemeProvider>
    );

    it.each(['gno', 'cosmos'])('no longer says "No asset" for the last zero of %s', (networkId) => {
      const amounts = { gno: '0', cosmos: '0' };
      mocks.balance = balanceOf(amounts);
      const { rerender } = render(app());
      expect(screen.getByText('No asset')).toBeInTheDocument();
      mocks.balance = balanceOf(amounts, [networkId]);
      rerender(app());
      expect(screen.queryByText(/asset/)).toBeNull();
      mocks.balance = balanceOf(amounts);
      rerender(app());
      expect(screen.getByText('No asset')).toBeInTheDocument();
    });

    it('still counts what is held', () => {
      mocks.balance = balanceOf({ gno: '2', cosmos: '0' }, ['gno']);
      render(app());
      expect(screen.getByText('1 asset')).toBeInTheDocument();
    });
  });
});
