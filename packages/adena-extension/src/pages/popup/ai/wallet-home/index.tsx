import { AiConsent } from '@components/pages/ai/ai-consent';
import { AiRunningSchedules } from '@components/pages/ai/ai-running-schedules';
import { useAi } from '@hooks/ai/use-ai';
import { useNetwork } from '@hooks/use-network';
import { AiHome } from '@pages/popup/ai/home';
import { WalletMain } from '@pages/popup/wallet/wallet-main';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

/** The home of the mode the user left the wallet in. */
export const WalletHome = (): ReactElement => {
  const { currentNetwork } = useNetwork();
  const { loaded, active, consentRequired, account } = useAi();
  // No home until the stored mode is known, or the wrong one flashes.
  if (!loaded) return <main />;
  if (consentRequired) return <AiConsent networkName={currentNetwork.networkName} />;
  if (active) return <AiHome key={account?.key} />;
  return (
    <>
      {/* They go on in either mode, so they can be stopped in either. */}
      <Schedules><AiRunningSchedules /></Schedules>
      <WalletMain />
    </>
  );
};

const Schedules = styled.div`
  padding: 16px 20px 0;

  &:empty {
    display: none;
  }
`;
