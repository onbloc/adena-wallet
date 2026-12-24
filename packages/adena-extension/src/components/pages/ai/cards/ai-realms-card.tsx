import type { RealmsCard } from '@adena-wallet/ai-sdk';
import React, { FormEvent, ReactElement, useState } from 'react';
import styled from 'styled-components';

import { AiButton, AiCard } from '../ai-button';
import { AiIcon } from '../ai-icons';
import { AiLabel } from '../ai-layout';
import { OwnAnswer, Problem, secretError } from './ai-own-answer';
import { AiCardProps } from './card-context';
import { CardOption, CardOptionText, CardPath, CardSection } from './card-parts';

const REALM_PATH = /^[a-z0-9.-]+\/[rp]\/\S+$/i;

/** Choosing a realm only asks a new question with its full path. */
export const AiRealmsCard = ({ card, latest, canAsk, onAsk }: AiCardProps<RealmsCard>): ReactElement => {
  // Kept here while the answer is on its way: the input returns when it is refused.
  const [answer, setAnswer] = useState('');
  return (
    <CardSection aria-label='Realms'>
      {card.items.map(({ path, app }) => (
        <CardOption key={path} onClick={(): void => onAsk(`Use ${path}`)}>
          <CardOptionText>
            <CardPath>{path}</CardPath>
            {app && <small>{app}</small>}
          </CardOptionText>
          <AiIcon name='right' size={14} />
        </CardOption>
      ))}
      {card.notFound.map((path, index) => (
        <AiCard key={index}>
          <CardOptionText>
            <AiLabel>Not found on this network</AiLabel>
            <CardPath>{path}</CardPath>
          </CardOptionText>
        </AiCard>
      ))}
      {latest && <OtherRealm answer={answer} canAsk={canAsk} onChange={setAnswer} onAsk={onAsk} />}
    </CardSection>
  );
};

const OtherRealm = ({ answer, canAsk, onChange, onAsk }: {
  answer: string;
  canAsk: boolean;
  onChange: (answer: string) => void;
  onAsk: (message: string) => void;
}): ReactElement => {
  const text = answer.trim();
  const error = secretError(text);
  const onSubmit = (event: FormEvent): void => {
    event.preventDefault();
    if (canAsk && text && !error) onAsk(REALM_PATH.test(text) ? `Use ${text}` : text);
  };
  return (
    <Form onSubmit={onSubmit}>
      <OwnAnswer label='Realm' value={answer} invalid={error !== null} onChange={onChange} />
      {error && <Problem role='alert'>{error}</Problem>}
      {text && <SendButton $primary disabled={!canAsk || error !== null}>Continue</SendButton>}
    </Form>
  );
};

const Form = styled(CardSection).attrs({ as: 'form' })``;

const SendButton = styled(AiButton).attrs({ type: 'submit' })``;
