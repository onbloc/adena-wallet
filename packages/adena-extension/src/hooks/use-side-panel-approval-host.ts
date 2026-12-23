import {
  isApprovalPathname,
  SIDE_PANEL_HEARTBEAT_MS,
  SIDE_PANEL_PORT_NAME,
  SidePanelHostMessage,
  SidePanelPortMessage,
} from '@common/utils/side-panel';
import {
  setSidePanelApprovalActiveKeyReader,
  setSidePanelApprovalCloser,
  setSidePanelApprovalReserver,
} from '@common/utils/side-panel-approval';
import { RoutePath } from '@types';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

const AI_CHAT_PATH = '/ai/chat';
const RECONNECT_DELAY_MS = 250;
// The background answers a reservation at once; no answer means it cannot be relied on.
export const RESERVE_TIMEOUT_MS = 5_000;

/**
 * Registers this side panel with the background so dApp approvals from its
 * window open here instead of in a popup window, and leaves the approval
 * screen once the request is settled.
 */
export const useSidePanelApprovalHost = (enabled: boolean, appReady = true): void => {
  const navigate = useNavigate();
  // The key changes on every navigation, also to the same path or another query.
  const { pathname, key: locationKey } = useLocation();
  // Register only after the app's first routing (the start route's redirect,
  // e.g. locked → /login) has landed, or it would land on top of the approval
  // screen. Once ready, stay ready.
  const routed = pathname !== RoutePath.Home;
  const [ready, setReady] = useState(appReady && routed);
  useEffect(() => {
    if (appReady && routed) {
      setReady(true);
    }
  }, [appReady, routed]);
  const active = enabled && ready;
  const navigateRef = useRef(navigate);
  const pathnameRef = useRef(pathname);
  const portRef = useRef<chrome.runtime.Port | null>(null);
  // Key of the approval this panel is showing, until it is answered or left.
  const activeKeyRef = useRef<string | null>(null);
  // Route of the active approval, and the key whose screen the router has rendered.
  const activePathRef = useRef<string | null>(null);
  const shownKeyRef = useRef<string | null>(null);
  // The AI chat an approval interrupted; the panel returns to it.
  const returnPathRef = useRef<string | null>(null);
  // Key whose screen was already restored once after an earlier navigation landed on top.
  const restoredKeyRef = useRef<string | null>(null);
  // Key of the approval the background reserved for this panel; its side effect
  // has started, and its screen shows the outcome.
  const answeredKeyRef = useRef<string | null>(null);
  // Reservations awaiting the background's answer, by request key.
  const reservationsRef = useRef(
    new Map<string, { settle: (accepted: boolean) => void; answer: Promise<boolean> }>(),
  );

  useEffect(() => {
    navigateRef.current = navigate;
    pathnameRef.current = pathname;
  });

  // Records the target at once: a finish notice can arrive right after an open,
  // before the router has rendered the approval screen.
  // Some approval routes (multisig) lack the leading slash; normalize so the
  // recorded path matches what the router will report.
  const navigateTo = (path: string, options?: { replace?: boolean }): void => {
    const target = path.startsWith('/') ? path : `/${path}`;
    pathnameRef.current = target.split('?')[0];
    navigateRef.current(target, options);
  };

  const send = (message: SidePanelPortMessage): void => {
    try {
      portRef.current?.postMessage(message);
    }
    catch {
      // Disconnected; the background already treated the approval as closed.
    }
  };

  // Reservations still awaiting the background's answer are refused once the
  // panel no longer holds their approval, so a late acceptance cannot revive it.
  const failReservations = (): void => {
    [...reservationsRef.current.values()].forEach(({ settle }) => settle(false));
  };

  const releaseActiveApproval = (): void => {
    const key = activeKeyRef.current;
    activeKeyRef.current = null;
    failReservations();
    if (key) {
      send({ type: 'SIDE_PANEL_APPROVAL_CLOSED', key });
    }
  };

  // Leaving the approval screens without answering (menu, links) rejects the
  // request, as closing its popup window would. Only a screen that was shown can
  // be left: a navigation that started before the approval opened (e.g. the
  // panel's first routing when it opens for the request) can land after it,
  // and then the approval screen is restored instead.
  useEffect(() => {
    const key = activeKeyRef.current;
    if (!active || !key) {
      return;
    }
    if (isApprovalPathname(pathname)) {
      shownKeyRef.current = key;
      return;
    }
    // Restored at most once, so a route that keeps redirecting cannot loop.
    if (shownKeyRef.current === key || restoredKeyRef.current === key || !activePathRef.current) {
      releaseActiveApproval();
      return;
    }
    restoredKeyRef.current = key;
    navigateTo(activePathRef.current, { replace: true });
  }, [active, pathname, locationKey]);

  useEffect(() => {
    if (!active) {
      return;
    }

    let disposed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

    const goHome = (): void => {
      navigateTo(returnPathRef.current ?? RoutePath.Wallet, { replace: true });
      returnPathRef.current = null;
    };

    const onHostMessage = (message: SidePanelHostMessage): void => {
      if (message?.type === 'SIDE_PANEL_OPEN_APPROVAL') {
        failReservations();
        activeKeyRef.current = message.key;
        activePathRef.current = message.path;
        // A request replacing another keeps the screen the first one interrupted.
        if (!isApprovalPathname(pathnameRef.current)) {
          returnPathRef.current = pathnameRef.current.startsWith(AI_CHAT_PATH) ? pathnameRef.current : null;
        }
        navigateTo(message.path);
      }
      if (message?.type === 'SIDE_PANEL_APPROVAL_RESERVED') {
        // Accepted only while its approval still owns the screen.
        reservationsRef.current.get(message.key)?.settle(
          message.accepted === true && message.key === activeKeyRef.current,
        );
      }
      if (message?.type === 'SIDE_PANEL_APPROVAL_FINISHED') {
        if (message.key !== activeKeyRef.current) {
          return;
        }
        activeKeyRef.current = null;
        failReservations();
        // A result screen answered as it showed and stays until closed.
        if (message.keepScreen) {
          return;
        }
        // The screen may already have moved on by itself, e.g. to History.
        if (isApprovalPathname(pathnameRef.current)) {
          goHome();
        }
      }
    };

    const connect = async (): Promise<void> => {
      const { id: windowId } = await chrome.windows.getCurrent();
      if (disposed || windowId === undefined) {
        return;
      }

      const port = chrome.runtime.connect({ name: SIDE_PANEL_PORT_NAME });
      portRef.current = port;
      port.onMessage.addListener(onHostMessage);
      port.onDisconnect.addListener(() => {
        portRef.current = null;
        // A reservation still in flight was not granted; its screen must not proceed.
        failReservations();
        if (disposed) {
          return;
        }
        // The background dropped any approval shown here, so its screen can no longer answer it.
        // A screen already carrying out its request stays to show the outcome.
        const activeKey = activeKeyRef.current;
        const answered = activeKey !== null && activeKey === answeredKeyRef.current;
        activeKeyRef.current = null;
        if (activeKey !== null && !answered && isApprovalPathname(pathnameRef.current)) {
          goHome();
        }
        reconnectTimer = setTimeout(() => connect().catch(console.warn), RECONNECT_DELAY_MS);
      });
      send({ type: 'SIDE_PANEL_READY', windowId });
    };

    setSidePanelApprovalCloser((requestKey) => {
      const activeKey = activeKeyRef.current;
      if (requestKey !== undefined && requestKey !== activeKey) {
        // A late close from an approval that was already replaced or settled.
        // It must not end the request now on screen. With nothing active, the
        // panel may still be on that old screen (e.g. after a reconnect).
        if (activeKey === null && isApprovalPathname(pathnameRef.current)) {
          goHome();
        }
        return;
      }
      releaseActiveApproval();
      goHome();
    });
    setSidePanelApprovalActiveKeyReader(() => activeKeyRef.current);
    setSidePanelApprovalReserver((requestKey) => {
      // A repeated call (e.g. a second click) shares the pending answer instead
      // of refusing the first one, which would end the approval.
      const pending = reservationsRef.current.get(requestKey);
      if (pending) {
        return pending.answer;
      }
      if (requestKey !== activeKeyRef.current || !portRef.current) {
        return Promise.resolve(false);
      }
      let settle: (accepted: boolean) => void = () => undefined;
      const answer = new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => settle(false), RESERVE_TIMEOUT_MS);
        settle = (accepted: boolean): void => {
          clearTimeout(timer);
          reservationsRef.current.delete(requestKey);
          if (accepted) {
            answeredKeyRef.current = requestKey;
          }
          resolve(accepted);
        };
      });
      reservationsRef.current.set(requestKey, { settle: accepted => settle(accepted), answer });
      send({ type: 'SIDE_PANEL_APPROVAL_RESERVE', key: requestKey });
      return answer;
    });
    connect().catch(console.warn);
    // Keeps the worker, and with it this registration, alive while the panel is open.
    const heartbeat = setInterval(() => send({ type: 'SIDE_PANEL_HEARTBEAT' }), SIDE_PANEL_HEARTBEAT_MS);

    return (): void => {
      disposed = true;
      clearTimeout(reconnectTimer);
      clearInterval(heartbeat);
      setSidePanelApprovalCloser(null);
      setSidePanelApprovalActiveKeyReader(null);
      setSidePanelApprovalReserver(null);
      failReservations();
      portRef.current?.disconnect();
      portRef.current = null;
    };
  }, [active]);
};
