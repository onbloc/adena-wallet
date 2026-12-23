import { useAi } from '@hooks/ai/use-ai';
import { AiHome } from '@pages/popup/ai/home';
import { WalletMain } from '@pages/popup/wallet/wallet-main';
import React, { ReactElement } from 'react';

/** The home of the mode the user left the wallet in. */
export const WalletHome = (): ReactElement => {
  const { loaded, active, account } = useAi();
  // Neither home until the stored mode is known, or the wrong one flashes.
  if (!loaded) return <main />;
  return active ? <AiHome key={account?.key} /> : <WalletMain />;
};
