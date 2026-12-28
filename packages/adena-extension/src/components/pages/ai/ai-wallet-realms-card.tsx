import type { RealmsCard } from '@adena-wallet/ai-sdk';
import { countRealmCalls } from '@common/ai/realm-usage';
import { useOwnHistory } from '@hooks/ai/use-own-history';
import useLink from '@hooks/use-link';
import { useNetwork } from '@hooks/use-network';
import React, { ReactElement } from 'react';

import { AiRealmsCard } from './cards/ai-realms-card';
import { AiCardProps } from './cards/card-context';

/** A realm card with how often this account called each realm. */
export const AiWalletRealmsCard = (props: AiCardProps<RealmsCard>): ReactElement => {
  const { transactions, complete, isSuccess } = useOwnHistory();
  const { currentNetwork } = useNetwork();
  const { openScannerLink } = useLink();
  // A run can call a realm without the history saying which one.
  const hasRun = transactions.some(({ title }) => title === 'Run' || title === 'Message Run');
  return (
    <AiRealmsCard
      {...props}
      wallet={{
        networkName: currentNetwork.networkName,
        usageOf: (paths) => {
          if (!isSuccess) return undefined;
          const count = countRealmCalls(transactions, called => paths.includes(called));
          return { count, complete, never: count === 0 && complete && !hasRun };
        },
        onOpenScanner: (path): void => openScannerLink('/realms/details', { path }),
      }}
    />
  );
};
