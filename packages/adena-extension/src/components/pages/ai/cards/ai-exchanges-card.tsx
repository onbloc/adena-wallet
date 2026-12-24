import type { ExchangesCard } from '@adena-wallet/ai-sdk';
import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import React, { ReactElement, useState } from 'react';
import styled from 'styled-components';

import { AiAccountDeposit } from '../ai-account-deposit';
import { AiIcon } from '../ai-icons';
import { AiCardProps } from './card-context';
import { CardChip, CardNote, CardSection } from './card-parts';

export const AiExchangesCard = ({ card, chainId, answer, onOpenLink }: AiCardProps<ExchangesCard>): ReactElement => {
  // The wallet knows the address itself, so the service is not asked for it.
  const [showAddress, setShowAddress] = useState(false);
  return (
    <Wrapper aria-label='Exchanges'>
      {answer}
      <CardSection as='div'>
        {card.items.map(({ name, url, pair }, index) => (
          <Exchange key={index} type='button' onClick={(): void => onOpenLink(url)}>
            <span>
              <b>{name}</b>
              {pair && <small>{pair}</small>}
              <small className='host'>{new URL(url).host}</small>
            </span>
            <AiIcon name='external' size={13} />
          </Exchange>
        ))}
        {card.sourceChain !== chainId && (
          <CardNote>{`These sell GNOT of ${card.sourceChain}, not of the network you are on.`}</CardNote>
        )}
      </CardSection>
      {showAddress
        ? <AiAccountDeposit chain='gno' symbols={['GNOT']} />
        : <CardChip onClick={(): void => setShowAddress(true)}>Show my deposit address</CardChip>}
    </Wrapper>
  );
};

const Wrapper = styled.section`
  ${mixins.flex({ align: 'stretch' })};
  gap: 10px;
`;

const Exchange = styled.button`
  ${mixins.flex({ direction: 'row', justify: 'space-between' })};
  width: 100%;
  min-height: 34px;
  gap: 10px;
  padding: 6px 12px;
  border-radius: 10px;
  text-align: left;
  color: ${getTheme('neutral', '_1')};
  background-color: ${getTheme('neutral', '_9')};

  &:hover {
    background-color: ${getTheme('neutral', '_7')};
  }

  span {
    ${mixins.flex({ direction: 'row', align: 'baseline', justify: 'flex-start' })};
    flex-wrap: wrap;
    min-width: 0;
    column-gap: 8px;
  }

  b {
    font-size: 13px;
    font-weight: 600;
    line-height: 17px;
    white-space: nowrap;
  }

  small {
    min-width: 0;
    overflow: hidden;
    font-size: 11.5px;
    line-height: 15px;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: ${getTheme('neutral', '_3')};
  }

  // Where the link goes is never cut off: it takes its own line when it does not fit.
  .host {
    overflow: visible;
    white-space: normal;
    overflow-wrap: anywhere;
  }

  svg {
    flex-shrink: 0;
    color: ${getTheme('neutral', '_3')};
  }
`;
