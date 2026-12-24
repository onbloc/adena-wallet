import React, { ReactElement } from 'react';

import { AiAccountDeposit } from '../ai-account-deposit';

/** The service only asks for it: the address and its QR are the wallet's own. */
export const AiDepositAddressCard = (): ReactElement => <AiAccountDeposit chain='gno' symbols={['Gno.land tokens']} />;
