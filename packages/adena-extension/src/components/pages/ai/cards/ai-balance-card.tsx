import type { InsufficientBalanceCard } from '@adena-wallet/ai-sdk';
import { formatCoins } from '@common/ai/transaction-text';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

import { AiCard } from '../ai-button';
import { AiIcon } from '../ai-icons';
import { AiCardProps } from './card-context';
import { CardNote, CardSection } from './card-parts';

const gnot = (amount: string): string => formatCoins(`${amount}${GNOT_TOKEN.denom}`);

export const AiBalanceCard = ({ card }: AiCardProps<InsufficientBalanceCard>): ReactElement => (
  <CardSection aria-label='Balance too low'>
    <AiCard>
      <Title>
        <AiIcon name='close' size={14} />
        Balance too low
      </Title>
      <Rows>
        <div>
          <dt>Needed</dt>
          <dd>{gnot(card.requiredUgnot)}</dd>
        </div>
        <div>
          <dt>Available</dt>
          <dd>{gnot(card.availableUgnot)}</dd>
        </div>
        <div className='short'>
          <dt>Short by</dt>
          <dd>{gnot(card.shortfallUgnot)}</dd>
        </div>
      </Rows>
    </AiCard>
    <CardNote>No transaction was prepared. The network fee is not included.</CardNote>
  </CardSection>
);

const Title = styled.p`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  line-height: 18px;

  svg {
    color: ${getTheme('red', '_4')};
  }
`;

const Rows = styled.dl`
  ${mixins.flex({ align: 'stretch' })};
  gap: 8px;
  font-size: 13px;
  line-height: 18px;

  > div {
    ${mixins.flex({ direction: 'row', align: 'flex-start', justify: 'space-between' })};
    gap: 12px;
  }

  dt {
    flex-shrink: 0;
    color: ${getTheme('neutral', '_3')};
  }

  dd {
    min-width: 0;
    font-weight: 600;
    text-align: right;
    overflow-wrap: anywhere;
  }

  .short dd {
    color: ${getTheme('red', '_4')};
  }
`;
