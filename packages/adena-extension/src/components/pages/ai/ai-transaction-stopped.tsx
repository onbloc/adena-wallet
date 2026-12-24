import type { VerificationStoppedCard } from '@adena-wallet/ai-sdk';
import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

import { AiButton, AiButtonRow, AiCard } from './ai-button';
import { AiIcon } from './ai-icons';
import { AiLabel } from './ai-layout';
import { AiLead, AiNote, AiSection } from './ai-proposal-card';
import type { AiCardProps } from './cards/card-context';

const REASON_TEXT: Record<NonNullable<VerificationStoppedCard['reason']>, string> = {
  timeout: 'The Gno.land node timed out',
  upstream_error: 'Gno.land data is unavailable right now',
  stale: 'On-chain data is behind',
};

interface StoppedPanelProps extends Pick<VerificationStoppedCard, 'reason' | 'transfer'> {
  /** It was a proposal before, so another device can have signed it. */
  maybeSent?: boolean;
  disabled?: boolean;
  /** Without them the card is no longer the latest and has no buttons. */
  onTryAgain?: () => void;
  onSendInWallet?: () => void;
}

/** Nothing here can be signed: the node could not say what the transaction would do. */
export const AiStoppedPanel = (
  { reason, transfer, maybeSent = false, disabled, onTryAgain, onSendInWallet }: StoppedPanelProps,
): ReactElement => (
  <AiSection aria-label='Stopped'>
    <AiCard>
      <AiLabel>Stopped</AiLabel>
      <FailedStep>
        <Mark aria-hidden><AiIcon name='close' size={12} /></Mark>
        <span>
          Could not verify on-chain
          <small>{`${REASON_TEXT[reason ?? 'upstream_error']}${maybeSent ? '' : ' · nothing was sent'}`}</small>
        </span>
      </FailedStep>
    </AiCard>
    <AiLead
      title={`I can't confirm this ${transfer ? 'transfer' : 'transaction'} is safe to sign right now, so I stopped here.`}
    />
    {maybeSent && <AiNote>If you already signed it, look in your transactions before you ask again.</AiNote>}
    {(onTryAgain || (transfer && onSendInWallet)) && (
      <AiButtonRow>
        {onTryAgain && <AiButton $primary $fill disabled={disabled} onClick={onTryAgain}>Try again</AiButton>}
        {transfer && onSendInWallet && <AiButton $fill={!onTryAgain} onClick={onSendInWallet}>Send in Wallet</AiButton>}
      </AiButtonRow>
    )}
  </AiSection>
);

export const AiStoppedCard = ({ card, latest, canAsk, question, onAsk, onSendInWallet }: AiCardProps<VerificationStoppedCard> & {
  onSendInWallet?: () => void;
}): ReactElement => (
  <AiStoppedPanel
    reason={card.reason}
    transfer={card.transfer}
    disabled={!canAsk}
    onTryAgain={latest && question ? (): void => onAsk(question) : undefined}
    onSendInWallet={latest ? onSendInWallet : undefined}
  />
);

const FailedStep = styled.p`
  ${mixins.flex({ direction: 'row', align: 'flex-start', justify: 'flex-start' })};
  gap: 10px;
  font-size: 13px;
  font-weight: 600;
  line-height: 18px;
  color: ${getTheme('neutral', '_1')};

  small {
    display: block;
    font-size: 11.5px;
    font-weight: 400;
    line-height: 15px;
    color: ${getTheme('neutral', '_3')};
  }
`;

const Mark = styled.span`
  ${mixins.flex()};
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  color: ${getTheme('red', '_4')};
  background-color: ${getTheme('neutral', '_7')};
`;
