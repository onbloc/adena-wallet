import { isAiTab } from '@common/ai/ai-tab';
import { isFirefox, isToolbarPanel } from '@common/utils/browser-utils';
import {
  closeUnlessSidePanel,
  getApprovalRoutesKey,
  isSidePanelSurface,
} from '@common/utils/side-panel';
import { Button, Spinner, Text } from '@components/atoms';
import { useClosePopupBesideSidePanel } from '@hooks/use-close-popup-beside-side-panel';
import { useInitWallet } from '@hooks/use-init-wallet';
import useLink from '@hooks/use-link';
import { useResetHold } from '@hooks/use-reset-status';
import { useSidePanelApprovalHost } from '@hooks/use-side-panel-approval-host';
import { useSidePanelSync } from '@hooks/use-side-panel-sync';
import { useWallet } from '@hooks/use-wallet';
import { PopupRouter } from '@router/popup/index';
import { GlobalPopupStyle } from '@styles/global-style';
import { ReactElement, useEffect, useRef } from 'react';
import { HashRouter, useLocation } from 'react-router';
import styled from 'styled-components';

import AppProvider from './app-provider';
import useApp from './use-app';

// Both gate queries read the wallet state through the background service worker,
// so on a cold start the popup has nothing to show for as long as the worker
// takes to boot. Rendering the spinner instead of an empty fragment keeps the
// window from looking like it failed to open.
const StyledBootLoading = styled.div`
  display: flex;
  width: 100%;
  height: 100%;
  align-items: center;
  justify-content: center;
`;

const StyledSetupPrompt = styled.div`
  display: flex;
  width: 100%;
  height: 100%;
  padding: 0 20px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 24px;
`;

const RunApp = (): ReactElement => {
  useApp();
  useInitWallet();
  useClosePopupBesideSidePanel();
  // A tab stays open too while the wallet changes elsewhere.
  useSidePanelSync(isSidePanelSurface() || isAiTab());
  const { pathname, search } = useLocation();
  const { existWallet, isLoadingExistWallet, isLoadingLockedWallet } = useWallet();
  useSidePanelApprovalHost(
    isSidePanelSurface(),
    isLoadingExistWallet === false && isLoadingLockedWallet === false,
  );
  const { openRegister } = useLink();

  // A reset removes the wallet before it finishes; its screen stays until it has.
  const isResetHeld = useResetHold();

  // Guards the register-tab side effect so it runs exactly once.
  const hasOpenedRegisterRef = useRef(false);
  const shouldOpenRegister = !isResetHeld && isLoadingExistWallet === false && existWallet === false;

  useEffect(() => {
    if (shouldOpenRegister && !hasOpenedRegisterRef.current) {
      hasOpenedRegisterRef.current = true;
      openRegister();
      // The side panel waits beside the register tab; useSidePanelSync loads the new wallet.
      closeUnlessSidePanel();
    }
  }, [shouldOpenRegister, openRegister]);

  // The side panel stays open while setup runs in a tab; let the user get back to it.
  if (isSidePanelSurface() && shouldOpenRegister) {
    return (
      <StyledSetupPrompt>
        <Text type='body2Reg' color='#A3A3B5' textAlign='center'>
          Set up your wallet in the Adena tab to start using it here.
        </Text>
        <Button fullWidth onClick={(): void => openRegister()}>
          <Text type='body1Bold'>Open Setup</Text>
        </Button>
      </StyledSetupPrompt>
    );
  }

  if (!isResetHeld && (isLoadingLockedWallet || !existWallet)) {
    return (
      <StyledBootLoading>
        <Spinner size={48} />
      </StyledBootLoading>
    );
  }

  // Popup windows show one request each; only the long-lived side panel needs this.
  const routesKey = isSidePanelSurface() ? getApprovalRoutesKey(pathname, search) : undefined;
  return <PopupRouter routesKey={routesKey} />;
};

const App = (): ReactElement => {
  // Firefox sizes the toolbar panel from the document, so a percentage layout
  // lets every route resize it. Popup windows and Chrome are unaffected.
  const pinPanelSize = isFirefox() && isToolbarPanel();

  return (
    <AppProvider>
      <GlobalPopupStyle $pinPanelSize={pinPanelSize} $sidePanel={isSidePanelSurface()} $tab={isAiTab()} />
      <HashRouter>
        <RunApp />
      </HashRouter>
    </AppProvider>
  );
};

export default App;
