import type { ChatMessage, TransactionRequest } from '@adena-wallet/ai-sdk';
import { fireEvent, render, screen } from '@testing-library/react';
import React, { ReactElement, useState } from 'react';

import { AiTurn } from './ai-messages';

const Card = ({ request }: { request: TransactionRequest }): ReactElement => {
  const [checked, setChecked] = useState(false);
  return <button onClick={() => setChecked(true)}>{`${request.proposalId} ${checked ? 'checked' : 'open'}`}</button>;
};

const turn = (amount: string): ReactElement => {
  const request = {
    proposalId: 'p1',
    messages: [{ type: '/bank.MsgSend', value: { from_address: 'g1a', to_address: 'g1b', amount } }],
  };
  const message = { id: 'm1', kind: 'proposal', proposal: { status: 'valid', request, display: {} } };
  return (
    <AiTurn
      messages={[message as unknown as ChatMessage]}
      renderProposal={value => <Card request={value} />}
      renderCard={() => null}
    />
  );
};

it('forgets what the user checked when the transaction under the same id changes', () => {
  const { rerender } = render(turn('1ugnot'));
  fireEvent.click(screen.getByRole('button'));
  rerender(turn('1ugnot'));
  expect(screen.getByText('p1 checked')).toBeInTheDocument();
  rerender(turn('2ugnot'));
  expect(screen.getByText('p1 open')).toBeInTheDocument();
});
