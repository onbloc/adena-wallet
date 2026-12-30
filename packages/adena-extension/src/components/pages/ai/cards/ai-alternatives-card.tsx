import type { Alternative, AlternativesCard } from '@adena-wallet/ai-sdk';
import { BUY_GNOT_MESSAGE, CAPABILITIES_MESSAGE } from '@common/ai/suggestions';
import React, { ReactElement, useState } from 'react';

import { AiAccountDeposit } from '../ai-account-deposit';
import { AiIconName } from '../ai-icons';
import { AiRow } from '../ai-row';
import { AiCardProps } from './card-context';
import { CardSection } from './card-parts';

/** `message`: what the choice asks the AI; without one the wallet answers itself. */
const CHOICES: Record<Alternative, { icon: AiIconName; title: string; description: string; message?: string }> = {
  exchanges: {
    icon: 'cart',
    title: 'Buy GNOT on an exchange',
    description: 'See where GNOT is listed',
    message: BUY_GNOT_MESSAGE,
  },
  deposit_address: {
    icon: 'deposit',
    title: 'Show my deposit address',
    description: 'Receive GNOT from another wallet',
  },
  capabilities: {
    icon: 'app',
    title: CAPABILITIES_MESSAGE,
    description: 'See supported requests',
    message: CAPABILITIES_MESSAGE,
  },
};

export const AiAlternativesCard = ({ card, canAsk, onAsk }: AiCardProps<AlternativesCard>): ReactElement => {
  const [showAddress, setShowAddress] = useState(false);
  return (
    <CardSection aria-label='Alternatives'>
      {card.items.map((id) => {
        const { icon, title, description, message } = CHOICES[id];
        if (!message && showAddress) return <AiAccountDeposit key={id} chain='gno' symbols={['GNOT']} />;
        return (
          <AiRow
            key={id}
            icon={icon}
            title={title}
            description={description}
            disabled={!!message && !canAsk}
            onClick={(): void => (message ? onAsk(message) : setShowAddress(true))}
          />
        );
      })}
    </CardSection>
  );
};
