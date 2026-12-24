import type { AnswerCard, AnswerCardKind, AnswerCardOf } from '@adena-wallet/ai-sdk';
import React, { ComponentType, ReactElement } from 'react';

import { AiStoppedCard } from '../ai-transaction-stopped';
import { AiAlternativesCard } from './ai-alternatives-card';
import { AiBalanceCard, AiShortfallCard } from './ai-balance-card';
import { AiDepositAddressCard } from './ai-deposit-address-card';
import { AiExchangesCard } from './ai-exchanges-card';
import { AiInputRequestCard } from './ai-input-request-card';
import { AiRealmsCard } from './ai-realms-card';
import { AiScheduleCard } from './ai-schedule-card';
import { AiTokenPriceCard } from './ai-token-price-card';
import { AiCardContext, AiCardProps } from './card-context';

/** Every kind the SDK can read needs a view here, or this does not compile. */
const views: { [Kind in AnswerCardKind]: ComponentType<AiCardProps<AnswerCardOf<Kind>>> } = {
  insufficient_balance: AiBalanceCard,
  deposit_address: AiDepositAddressCard,
  token_price: AiTokenPriceCard,
  exchanges: AiExchangesCard,
  realms: AiRealmsCard,
  input_request: AiInputRequestCard,
  schedule: AiScheduleCard,
  balance_shortfall: AiShortfallCard,
  verification_stopped: AiStoppedCard,
  alternatives: AiAlternativesCard,
};

export const AiAnswerCard = ({ card, ...context }: AiCardContext & { card: AnswerCard }): ReactElement => {
  const View = views[card.kind] as ComponentType<AiCardProps<AnswerCard>>;
  return <View card={card} {...context} />;
};
