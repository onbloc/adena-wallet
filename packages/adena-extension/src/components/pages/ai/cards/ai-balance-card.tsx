import type { BalanceShortfallCard, InsufficientBalanceCard } from '@adena-wallet/ai-sdk';
import { formatCoins, formatTokenAmount } from '@common/ai/transaction-text';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import { getTheme } from '@styles/theme';
import React, { ReactElement, ReactNode, useState } from 'react';
import styled from 'styled-components';

import { AiAccountDeposit } from '../ai-account-deposit';
import { AiButton, AiButtonRow } from '../ai-button';
import { AiBadge, AiLead, AiLongRow, AiSection, AiToRow } from '../ai-proposal-card';
import { AiValueRow, AiValueRows } from '../ai-transaction-facts';
import { AiCardProps } from './card-context';

const gnot = (amount: string): string => formatCoins(`${amount}${GNOT_TOKEN.denom}`);

/** The older card, which names no recipient, so there is no amount to send instead. */
export const AiBalanceCard = ({ card, latest }: AiCardProps<InsufficientBalanceCard>): ReactElement => (
  <Shortfall
    title={`This needs ${gnot(card.requiredUgnot)}, but this account holds less than that.`}
    amount={gnot(card.requiredUgnot)}
    available={gnot(card.availableUgnot)}
    shortBy={gnot(card.shortfallUgnot)}
    depositSymbol={latest ? GNOT_TOKEN.symbol : null}
  />
);

export const AiShortfallCard = (
  { card, latest, tokens = () => null, recipientOf, renderSendMax }: AiCardProps<BalanceShortfallCard>,
): ReactElement => {
  const { recipient, asset, reason } = card;
  const isGnot = asset.path === GNOT_TOKEN.denom;
  // GNOT is the chain's own, so it needs no metadata.
  const lookup = isGnot ? () => ({ symbol: GNOT_TOKEN.symbol, decimals: GNOT_TOKEN.decimals }) : tokens;
  const text = (raw: string): string => formatTokenAmount(raw, asset, lookup).text;
  const amount = text(card.required);
  const asked = recipient ? `You asked to send ${amount}` : `This needs ${amount}`;
  return (
    <Shortfall
      title={reason === 'amount'
        ? `${asked}, but this account holds less than that.`
        : `${asked}, but nothing would be left for the network fee.`}
      recipient={recipient && <AiToRow address={recipient} recipient={recipientOf?.(recipient)} />}
      amount={amount}
      over={reason === 'amount'}
      available={text(card.available)}
      shortBy={reason === 'amount' ? text(card.shortfall) : null}
      tokenPath={isGnot ? null : asset.path}
      depositSymbol={latest ? lookup(asset.path)?.symbol ?? 'tokens' : null}
      sendMax={latest && recipient && isGnot ? renderSendMax?.(recipient) : null}
    />
  );
};

const Shortfall = ({
  title, recipient, amount, over = true, available, shortBy, tokenPath, depositSymbol, sendMax,
}: {
  title: string;
  recipient?: ReactNode;
  amount: string;
  /** The amount alone is more than the account holds. */
  over?: boolean;
  available: string;
  shortBy: string | null;
  tokenPath?: string | null;
  /** Null when the card is no longer the latest, which leaves it without buttons. */
  depositSymbol: string | null;
  sendMax?: ReactNode;
}): ReactElement => {
  // Shown by the wallet itself; nothing of it goes to the AI service.
  const [deposit, setDeposit] = useState(false);
  return (
    <AiSection aria-label='Balance too low'>
      <AiBadge icon='blocked' tone='bad'>Not verified · balance too low</AiBadge>
      <AiLead title={title} />
      <AiValueRows>
        {recipient}
        <AiValueRow name='Amount' value={over ? <Over>{amount}</Over> : amount} />
        <AiValueRow name='Available' value={available} />
        {shortBy !== null && <AiValueRow name='Short by' value={shortBy} />}
        {tokenPath && <AiLongRow name='Token' value={tokenPath} />}
      </AiValueRows>
      {depositSymbol !== null && (
        <Buttons>
          {sendMax}
          <AiButton onClick={(): void => setDeposit(true)}>Deposit</AiButton>
        </Buttons>
      )}
      {deposit && <AiAccountDeposit chain='gno' symbols={[depositSymbol ?? GNOT_TOKEN.symbol]} />}
    </AiSection>
  );
};

/** Deposit fills the row when there is nothing to send. */
const Buttons = styled(AiButtonRow)`
  flex-wrap: wrap;

  > button:only-child {
    flex: 1 1 0;
  }
`;

const Over = styled.span`
  color: ${getTheme('red', '_4')};
`;
