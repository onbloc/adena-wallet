import type { ExchangesCard } from '@adena-wallet/ai-sdk';
import React, { ReactElement } from 'react';

import { AiCardProps } from './card-context';
import { CardNote, CardOption, CardOptionText, CardSection } from './card-parts';

export const AiExchangesCard = ({ card, chainId, onOpenLink }: AiCardProps<ExchangesCard>): ReactElement => (
  <CardSection aria-label='Exchanges'>
    {card.items.map(({ name, url }, index) => (
      <CardOption key={index} onClick={(): void => onOpenLink(url)}>
        <CardOptionText>
          {name}
          <small>{new URL(url).host}</small>
        </CardOptionText>
        <span aria-hidden>↗</span>
      </CardOption>
    ))}
    {card.sourceChain !== chainId && (
      <CardNote>{`These sell GNOT of ${card.sourceChain}, not of the network you are on.`}</CardNote>
    )}
  </CardSection>
);
