import '@testing-library/jest-dom/vitest';

import type { VerificationStoppedCard } from '@adena-wallet/ai-sdk';
import theme from '@styles/theme';
import { fireEvent, render, screen } from '@testing-library/react';
import React, { ComponentProps } from 'react';
import { ThemeProvider } from 'styled-components';

import { AiStoppedCard } from './ai-transaction-stopped';

const stopped: VerificationStoppedCard = { kind: 'verification_stopped', reason: 'timeout', transfer: true };
const onAsk = vi.fn();
const show = (props: Partial<ComponentProps<typeof AiStoppedCard>> = {}): void => {
  render(
    <ThemeProvider theme={theme}>
      <AiStoppedCard
        card={stopped}
        chainId='onyx-1'
        latest
        canAsk
        question='Send 1 GNOT to Jin'
        onAsk={onAsk}
        onOpenLink={vi.fn()}
        onSendInWallet={vi.fn()}
        {...props}
      />
    </ThemeProvider>,
  );
};

describe('the card of a check that could not run', () => {
  it.each([
    ['timeout', 'The Gno.land node timed out · nothing was sent'],
    ['upstream_error', 'Gno.land data is unavailable right now · nothing was sent'],
    ['stale', 'On-chain data is behind · nothing was sent'],
    [null, 'Gno.land data is unavailable right now · nothing was sent'],
  ] as const)('says why for %s', (reason, text) => {
    show({ card: { ...stopped, reason } });
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('asks again only for a click', () => {
    show();
    expect(onAsk).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onAsk.mock.calls).toEqual([['Send 1 GNOT to Jin']]);
  });

  it('offers the transfer screen only for a transfer', () => {
    show({ card: { ...stopped, transfer: false } });
    expect(screen.getByText(/this transaction is safe to sign/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send in Wallet' })).toBeNull();
  });

  it('has no buttons once the chat has gone on', () => {
    show({ latest: false });
    expect(screen.queryByRole('button')).toBeNull();
  });
});
