import type { RealmsCard } from '@adena-wallet/ai-sdk';
import React, { ReactElement } from 'react';

import { AiCard } from '../ai-button';
import { AiIcon } from '../ai-icons';
import { AiLabel } from '../ai-layout';
import { AiCardProps } from './card-context';
import { CardOption, CardOptionText, CardPath, CardSection } from './card-parts';

/** Choosing a realm only asks a new question with its full path. */
export const AiRealmsCard = ({ card, onAsk }: AiCardProps<RealmsCard>): ReactElement => (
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
  </CardSection>
);
