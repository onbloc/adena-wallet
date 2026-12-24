import type { AiDepositChain } from '@common/ai/suggestions';
import { useAccountChainAddresses } from '@hooks/use-account-chain-addresses';
import { useAccountName } from '@hooks/use-account-name';
import { useCurrentAccount } from '@hooks/use-current-account';
import { useNetwork } from '@hooks/use-network';
import { NetworkMetainfo } from '@types';
import React, { ReactElement } from 'react';

import { AiDepositCard } from './ai-deposit-card';

const gnoChainName = ({ networkName, main }: NetworkMetainfo): string =>
  `Gno.land ${networkName}${main ? '' : ' (testnet)'}`;

/** The selected account's own address on a chain. */
export const AiAccountDeposit = ({ chain, symbols }: { chain: AiDepositChain; symbols: string[] }): ReactElement => {
  const { currentAccount } = useCurrentAccount();
  const { accountNames } = useAccountName();
  const { currentNetwork } = useNetwork();
  const entry = useAccountChainAddresses().find(({ chain: { chainGroup } }) => chainGroup === chain);
  return (
    <AiDepositCard
      accountName={currentAccount ? accountNames[currentAccount.id] ?? currentAccount.name : ''}
      address={entry?.address ?? null}
      chainName={chain === 'gno' ? gnoChainName(currentNetwork) : 'AtomOne'}
      symbols={symbols}
    />
  );
};
