import '@testing-library/jest-dom/vitest';

import type { BalanceShortfallCard } from '@adena-wallet/ai-sdk';
import theme from '@styles/theme';
import { render, screen } from '@testing-library/react';
import React, { ReactElement } from 'react';
import { ThemeProvider } from 'styled-components';

import { AiAnswerCard } from '.';
import { AiShortfallCard } from './ai-balance-card';

const TO = `g1${'p'.repeat(38)}`;
const shortfall: BalanceShortfallCard = {
  kind: 'balance_shortfall',
  recipient: TO,
  asset: { path: 'ugnot', symbol: 'GNOT', decimals: 6 },
  required: '500000000',
  available: '412000000',
  shortfall: '88000000',
  reason: 'amount',
};

const show = (card: Parameters<typeof AiAnswerCard>[0]['card'], latest = true): void => {
  render(
    <ThemeProvider theme={theme}>
      <AiAnswerCard
        card={card}
        chainId='onyx-1'
        latest={latest}
        canAsk
        onAsk={vi.fn()}
        onOpenLink={vi.fn()}
        renderSendMax={(): ReactElement => <button type='button'>Send max instead</button>}
      />
    </ThemeProvider>,
  );
};

describe('the card of a balance that is too low', () => {
  it('shows what was asked, what is there and what is missing', () => {
    show(shortfall);
    expect(screen.getByText('You asked to send 500 GNOT, but this account holds less than that.')).toBeInTheDocument();
    expect(screen.getByText(TO)).toBeInTheDocument();
    expect(screen.getByText('412 GNOT')).toBeInTheDocument();
    expect(screen.getByText('88 GNOT')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send max instead' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Deposit' })).toBeInTheDocument();
  });

  it('says the fee is what is missing', () => {
    show({ ...shortfall, available: '500000000', shortfall: '0', reason: 'fee' });
    expect(screen.getByText('You asked to send 500 GNOT, but nothing would be left for the network fee.')).toBeInTheDocument();
    expect(screen.queryByText('Short by')).toBeNull();
  });

  describe('with the network fee', () => {
    const withFee = (card: BalanceShortfallCard, fee: string | null = '1000'): void => {
      render(
        <ThemeProvider theme={theme}>
          <AiShortfallCard card={card} fee={fee} chainId='onyx-1' latest canAsk onAsk={vi.fn()} onOpenLink={vi.fn()} />
        </ThemeProvider>,
      );
    };
    const shortBy = (): HTMLElement | null => screen.queryByText('Short by')?.parentElement ?? null;

    it('adds it to what is missing and says so', () => {
      withFee({ ...shortfall, available: '412523340', shortfall: '87476660' });
      expect(shortBy()).toHaveTextContent('87.47766 GNOTNetwork fee included');
      expect(screen.getByText('Network fee').parentElement).toHaveTextContent('est.0.001 GNOT');
    });

    it('says how much is missing when only the fee is', () => {
      withFee({ ...shortfall, available: '500000400', shortfall: '0', reason: 'fee' });
      expect(shortBy()).toHaveTextContent('0.0006 GNOT');
    });

    it('leaves out an estimate that would fit, as the card says the fee does not', () => {
      withFee({ ...shortfall, available: '500002000', shortfall: '0', reason: 'fee' });
      expect(shortBy()).toBeNull();
      expect(screen.queryByText('Network fee')).toBeNull();
    });

    it.each([
      ['no estimate', shortfall, null],
      ['no recipient', { ...shortfall, recipient: null }, '1000'],
      ['another token', { ...shortfall, asset: { path: 'gno.land/r/demo/foo.FOO', symbol: 'FOO', decimals: 6 } }, '1000'],
    ])('shows the number of the service with %s', (_, card, fee) => {
      withFee(card, fee);
      expect(screen.queryByText('Network fee')).toBeNull();
      expect(shortBy()).toHaveTextContent(/^Short by88(,000,000 base units| GNOT)$/);
    });
  });

  it.each([
    ['without a recipient', { ...shortfall, recipient: null }],
    ['of another token', { ...shortfall, asset: { path: 'gno.land/r/demo/foo.FOO', symbol: 'FOO', decimals: 6 } }],
    ['of the older kind', { kind: 'insufficient_balance' as const, requiredUgnot: '5000000', availableUgnot: '1000000', shortfallUgnot: '4000000' }],
  ])('offers no send %s', (_, card) => {
    show(card);
    expect(screen.queryByRole('button', { name: 'Send max instead' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Deposit' })).toBeInTheDocument();
  });

  it('offers nothing once the chat has gone on', () => {
    show(shortfall, false);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
