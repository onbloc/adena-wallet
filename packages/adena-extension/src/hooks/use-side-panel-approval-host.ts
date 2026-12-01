import {
  SIDE_PANEL_PORT_NAME,
  SidePanelHostMessage,
  SidePanelPortMessage,
} from '@common/utils/side-panel';
import { setSidePanelApprovalCloser } from '@common/utils/side-panel-approval';
import { RoutePath } from '@types';
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';

const RECONNECT_DELAY_MS = 1_000;

/**
 * Registers this side panel with the background so dApp approvals from its
 * window open here instead of in a popup window, and leaves the approval
 * screen once the request is settled.
 */
export const useSidePanelApprovalHost = (enabled: boolean): void => {
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  useEffect(() => {
    navigateRef.current = navigate;
  });

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let disposed = false;
    let port: chrome.runtime.Port | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

    const goHome = (): void => {
      navigateRef.current(RoutePath.Wallet, { replace: true });
    };

    const send = (message: SidePanelPortMessage): void => {
      try {
        port?.postMessage(message);
      }
      catch {
        // Disconnected; the background already treated the approval as closed.
      }
    };

    const connect = async (): Promise<void> => {
      const { id: windowId } = await chrome.windows.getCurrent();
      if (disposed || windowId === undefined) {
        return;
      }

      port = chrome.runtime.connect({ name: SIDE_PANEL_PORT_NAME });
      port.onMessage.addListener((message: SidePanelHostMessage) => {
        if (message?.type === 'SIDE_PANEL_OPEN_APPROVAL') {
          navigateRef.current(message.path);
        }
        if (message?.type === 'SIDE_PANEL_APPROVAL_FINISHED') {
          goHome();
        }
      });
      // An MV3 service worker that restarts drops the port; register again.
      port.onDisconnect.addListener(() => {
        port = null;
        if (!disposed) {
          reconnectTimer = setTimeout(() => connect().catch(console.warn), RECONNECT_DELAY_MS);
        }
      });
      send({ type: 'SIDE_PANEL_READY', windowId });
    };

    setSidePanelApprovalCloser(() => {
      send({ type: 'SIDE_PANEL_APPROVAL_CLOSED' });
      goHome();
    });
    connect().catch(console.warn);

    return (): void => {
      disposed = true;
      clearTimeout(reconnectTimer);
      setSidePanelApprovalCloser(null);
      port?.disconnect();
    };
  }, [enabled]);
};
