import { AiConsent } from '@components/pages/ai/ai-consent';
import { AiRunningSchedules } from '@components/pages/ai/ai-running-schedules';
import { useAi } from '@hooks/ai/use-ai';
import { useNetwork } from '@hooks/use-network';
import { AiHome } from '@pages/popup/ai/home';
import { WalletMain } from '@pages/popup/wallet/wallet-main';
import React, { ReactElement } from 'react';

/** The home of the mode the user left the wallet in. */
export const WalletHome = (): ReactElement => {
  const { currentNetwork } = useNetwork();
  const { loaded, active, consentRequired, account, available } = useAi();
  // No home until the stored mode is known, or the wrong one flashes.
  if (!loaded) return <main />;
  if (consentRequired) return <AiConsent networkName={currentNetwork.networkName} />;
  if (active) return <AiHome key={account?.key} />;
  // They go on in either mode, so they can be stopped in either.
  return <WalletMain notice={available && <AiRunningSchedules />} />;
};
