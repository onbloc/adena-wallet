import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import type { SavedAddress } from '@common/ai/saved-addresses';
import theme from '@styles/theme';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import { AiProposalCard } from './ai-proposal-card';
import { AiSavedAddressContext } from './ai-saved-address';

const OWNER = `g1${'q'.repeat(38)}`;
const TO = `g1${'p'.repeat(38)}`;
const send = { type: '/bank.MsgSend', value: { from_address: OWNER, to_address: TO, amount: '1ugnot' } };
const call = {
  type: '/vm.m_call',
  value: { caller: OWNER, pkg_path: 'gno.land/r/gnoswap/gns', func: 'Transfer', args: [TO, '10000000'], send: '', max_deposit: '' },
};

const show = (message: object, saved: Partial<SavedAddress>[]): void => {
  const request = { proposalId: 'p', chainId: 'onyx-1', owner: OWNER, expiresAt: Date.now() + 60_000, messages: [message] };
  render(
    <ThemeProvider theme={theme}>
      <AiSavedAddressContext value={saved.map(entry => ({ name: 'jin', address: TO, source: 'address_book', sendable: true, ...entry }))}>
        <AiProposalCard
          ready
          request={request as unknown as TransactionRequest}
          recipients={[]}
          onSend={async (): Promise<void> => undefined}
          renderEstimate={(_, render): React.ReactElement => render(null, () => undefined)}
          renderReview={(): null => null}
          renderConfirmed={(): null => null}
          renderResult={(): null => null}
          onOpenScanner={vi.fn()}
          onAskAgain={vi.fn()}
          onCheckAgain={async (): Promise<null> => null}
          onEdit={vi.fn()}
        />
      </AiSavedAddressContext>
    </ThemeProvider>,
  );
};

describe('the name of an address before signing', () => {
  it.each([['a send', send], ['a token transfer', call]])('stands beside the full address of %s', (_, message) => {
    show(message, [{}]);
    expect(screen.getByText('jin')).toBeInTheDocument();
    expect(screen.getByText('Address Book')).toBeInTheDocument();
    expect(screen.getByText(TO)).toBeInTheDocument();
  });

  it('is not shown for another address, however similar', () => {
    show(send, [{ address: `${TO.slice(0, -5)}q${TO.slice(-4)}` }]);
    expect(screen.queryByText('jin')).toBeNull();
    expect(screen.getByText(TO)).toBeInTheDocument();
  });

  it('shows hidden characters of a name', () => {
    show(send, [{ name: 'ji\u202en\n' }]);
    expect(screen.getByText('ji\ufffdn\ufffd').tagName).toBe('BDI');
  });
});
