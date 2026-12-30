import type { AnswerCard, ChatMessage, TransactionRequest } from '@adena-wallet/ai-sdk';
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

const Stateful = ({ label }: { label: string }): ReactElement => {
  const [checked, setChecked] = useState(false);
  return <button onClick={() => setChecked(true)}>{`${label} ${checked ? 'checked' : 'open'}`}</button>;
};

const cardTurn = (card: object): ReactElement => (
  <AiTurn
    messages={[{ kind: 'card', id: 'm1', card } as unknown as ChatMessage]}
    renderProposal={() => null}
    renderCard={(value: AnswerCard) => <Stateful label={value.kind} />}
  />
);

it('forgets what the user checked when the schedule under the same id changes', () => {
  const { rerender } = render(cardTurn({ kind: 'schedule', id: 'd1', maxRuns: 2 }));
  fireEvent.click(screen.getByRole('button'));
  rerender(cardTurn({ kind: 'schedule', id: 'd1', maxRuns: 2 }));
  expect(screen.getByText('schedule checked')).toBeInTheDocument();
  rerender(cardTurn({ kind: 'schedule', id: 'd1', maxRuns: 3 }));
  expect(screen.getByText('schedule open')).toBeInTheDocument();
});

it('keeps what the user typed into a form when its card changes', () => {
  const { rerender } = render(cardTurn({ kind: 'input_request', question: 'How much?' }));
  fireEvent.click(screen.getByRole('button'));
  rerender(cardTurn({ kind: 'input_request', question: 'How much GNOT?' }));
  expect(screen.getByText('input_request checked')).toBeInTheDocument();
});
