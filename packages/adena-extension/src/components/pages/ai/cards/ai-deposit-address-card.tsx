import type { DepositAddressCard } from '@adena-wallet/ai-sdk';
import { BUY_GNOT_MESSAGE } from '@common/ai/suggestions';
import React, { ReactElement } from 'react';

import { AiAccountDeposit } from '../ai-account-deposit';
import { AiCardProps } from './card-context';
import { CardChip } from './card-parts';

/** The service only asks for it: the address and its QR are the wallet's own. */
export const AiDepositAddressCard = ({ canAsk, onAsk }: AiCardProps<DepositAddressCard>): ReactElement => (
  <>
    <AiAccountDeposit chain='gno' symbols={['Gno.land tokens']} />
    <CardChip disabled={!canAsk} onClick={(): void => onAsk(BUY_GNOT_MESSAGE)}>{BUY_GNOT_MESSAGE}</CardChip>
  </>
);
