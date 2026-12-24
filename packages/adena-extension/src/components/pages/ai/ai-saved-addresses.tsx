import type { AiAccount } from '@common/provider/ai/ai-context';
import { useSavedAddresses } from '@hooks/ai/use-saved-addresses';
import React, { ReactElement, ReactNode } from 'react';

import { AiSavedAddressContext } from './ai-saved-address';

export const AiSavedAddresses = ({ account, children }: { account: AiAccount; children: ReactNode }): ReactElement => (
  <AiSavedAddressContext value={useSavedAddresses(account)}>{children}</AiSavedAddressContext>
);
