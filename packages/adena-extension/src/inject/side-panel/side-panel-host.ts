import { takeKeepApprovalOpen } from '@common/utils/approval-response';
import {
  applySidePanelMode,
  getSidePanelMode,
  openSidePanelForTab,
  restoreSidePanelMode,
  SIDE_PANEL_MODE_STORAGE_KEY,
  SIDE_PANEL_PAGE,
  SIDE_PANEL_PORT_NAME,
  SIDE_PANEL_REQUEST_OPEN,
  SidePanelHostMessage,
  SidePanelOpenMessage,
  SidePanelPortMessage,
} from '@common/utils/side-panel';

/**
 * Background half of side panel approvals. An open side panel registers the
 * browser window it belongs to; a dApp request from a tab in that window then
 * opens its approval screen inside the panel instead of a popup window.
 */

// A page answers its approval with runtime.sendMessage and then closes, and
// the two can reach the background in either order. Wait this long before
// treating a close without an answer as a rejection.
export const APPROVAL_CLOSE_GRACE_MS = 500;

const MAX_TRACKED_REQUESTS = 200;

// A panel that is opening or reconnecting (the worker just restarted) gets this
// long to register before a popup window is used instead.
export const PANEL_REGISTER_WAIT_MS = 3_000;

type PendingApproval = {
  key: string;
  // Agent approvals are never replaced or cancelled by dApp requests.
  agent: boolean;
  // The panel reserved this request before starting its irreversible step
  // (e.g. broadcasting); replacing it now would fail a request that may succeed.
  reserved: boolean;
  // Settles the request; a no-op once it has been answered.
  settle: (response: unknown) => void;
  closeMessage: unknown;
  cancelMessage: unknown;
};

const panelsByWindow = new Map<number, chrome.runtime.Port>();
const windowsByPanel = new Map<chrome.runtime.Port, number>();
const pendingByPanel = new Map<chrome.runtime.Port, PendingApproval>();
// How long the dApp tab gets to hand back its click gesture before a popup window is used.
export const SIDE_PANEL_OPEN_ROUNDTRIP_MS = 500;

type RequestSource = { windowId: number; tabId?: number };

const requestWindows = new Map<string, RequestSource>();
const pendingOpens = new Map<string, { resolve: (opened: boolean) => void; timer: ReturnType<typeof setTimeout> }>();
const registerWaiters = new Map<number, Set<(port: chrome.runtime.Port) => void>>();

const panelKeepers = new Set<symbol>();

/** Until released, dApp requests open in a popup window, so none replaces a page that is signing. */
export const keepSidePanels = (): (() => void) => {
  const keeper = Symbol('panel');
  panelKeepers.add(keeper);
  return () => {
    panelKeepers.delete(keeper);
  };
};

const post = (port: chrome.runtime.Port, message: SidePanelHostMessage): void => {
  try {
    port.postMessage(message);
  }
  catch {
    // The panel is gone; its disconnect handler settles the request.
  }
};

const settleLater = (pending: PendingApproval, response: unknown): void => {
  setTimeout(() => pending.settle(response), APPROVAL_CLOSE_GRACE_MS);
};

const isSidePanelPort = (port: chrome.runtime.Port): boolean =>
  port.name === SIDE_PANEL_PORT_NAME
  && port.sender?.id === chrome.runtime.id
  && (port.sender?.url ?? '').startsWith(chrome.runtime.getURL(SIDE_PANEL_PAGE));

let actionSync: Promise<void> = Promise.resolve();

/**
 * While any panel is open the toolbar icon toggles the panel, so a popup never
 * opens beside it; otherwise the stored mode applies. Runs one at a time.
 */
export const syncSidePanelAction = (): Promise<void> => {
  actionSync = actionSync
    .then(() => (panelsByWindow.size > 0 ? applySidePanelMode(true) : restoreSidePanelMode()))
    .catch(console.warn);
  return actionSync;
};

export const isSidePanelOpenIn = (windowId: number): boolean => panelsByWindow.has(windowId);

const unregister = (port: chrome.runtime.Port): void => {
  const windowId = windowsByPanel.get(port);
  windowsByPanel.delete(port);
  if (windowId !== undefined && panelsByWindow.get(windowId) === port) {
    panelsByWindow.delete(windowId);
    syncSidePanelAction();
  }
};

export const initSidePanelHost = (): void => {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && SIDE_PANEL_MODE_STORAGE_KEY in changes) {
      syncSidePanelAction();
    }
  });

  chrome.runtime.onConnect.addListener((port) => {
    if (!isSidePanelPort(port)) {
      return;
    }

    port.onMessage.addListener((message: SidePanelPortMessage) => {
      switch (message?.type) {
        case 'SIDE_PANEL_READY':
          if (typeof message.windowId === 'number') {
            unregister(port);
            panelsByWindow.set(message.windowId, port);
            windowsByPanel.set(port, message.windowId);
            registerWaiters.get(message.windowId)?.forEach(resolve => resolve(port));
            registerWaiters.delete(message.windowId);
            syncSidePanelAction();
          }
          break;
        case 'SIDE_PANEL_APPROVAL_RESERVE': {
          // Granted only while this panel still holds the request. Messages are
          // handled in order, so a replacement that came first makes this fail.
          const pending = pendingByPanel.get(port);
          const accepted = !!pending && pending.key === message.key;
          if (pending && accepted) {
            pending.reserved = true;
          }
          post(port, { type: 'SIDE_PANEL_APPROVAL_RESERVED', key: message.key, accepted });
          break;
        }
        case 'SIDE_PANEL_APPROVAL_CLOSED': {
          const pending = pendingByPanel.get(port);
          // A close for an approval that was already replaced must not end the newer one.
          if (pending && pending.key === message.key) {
            pendingByPanel.delete(port);
            settleLater(pending, pending.closeMessage);
          }
          break;
        }
      }
    });

    port.onDisconnect.addListener(() => {
      unregister(port);
      const pending = pendingByPanel.get(port);
      pendingByPanel.delete(port);
      if (pending) {
        settleLater(pending, pending.closeMessage);
      }
    });
  });
};

/** Remembers which browser window a dApp request came from. */
export const trackRequestWindow = (
  key: string | undefined,
  windowId: number | undefined,
  tabId?: number,
): void => {
  if (!key || windowId === undefined) {
    return;
  }
  requestWindows.set(key, { windowId, tabId });
  if (requestWindows.size > MAX_TRACKED_REQUESTS) {
    const oldest = requestWindows.keys().next().value;
    if (oldest !== undefined) {
      requestWindows.delete(oldest);
    }
  }
};

const takeRequestWindow = (key: string | undefined): RequestSource | undefined => {
  if (!key) {
    return undefined;
  }
  const source = requestWindows.get(key);
  requestWindows.delete(key);
  return source;
};

/**
 * Answers the dApp tab's OPEN message. The browser only lets the panel open
 * while the page's click gesture is live, so open() runs synchronously here.
 */
export const handleSidePanelOpenMessage = (
  message: SidePanelOpenMessage,
  sender: chrome.runtime.MessageSender,
): void => {
  const entry = pendingOpens.get(message.nonce);
  if (!entry) {
    return;
  }
  clearTimeout(entry.timer);
  pendingOpens.delete(message.nonce);

  const tabId = sender.tab?.id;
  if (tabId === undefined) {
    entry.resolve(false);
    return;
  }
  openSidePanelForTab(tabId)
    .then(() => entry.resolve(true))
    .catch(() => entry.resolve(false));
};

const requestOpenSidePanel = (tabId: number): Promise<boolean> => {
  const nonce = `${Date.now()}:${Math.random()}`;
  const opened = new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      pendingOpens.delete(nonce);
      resolve(false);
    }, SIDE_PANEL_OPEN_ROUNDTRIP_MS);
    pendingOpens.set(nonce, { resolve, timer });
  });

  const request: SidePanelOpenMessage = { type: SIDE_PANEL_REQUEST_OPEN, nonce };
  chrome.tabs.sendMessage(tabId, request).catch(() => {
    const entry = pendingOpens.get(nonce);
    if (entry) {
      clearTimeout(entry.timer);
      pendingOpens.delete(nonce);
      entry.resolve(false);
    }
  });
  return opened;
};

// Chrome reports open side panels even before their page has reconnected.
const hasOpenSidePanel = async (windowId: number): Promise<boolean> => {
  if (typeof chrome.runtime.getContexts !== 'function') {
    return false;
  }
  try {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['SIDE_PANEL' as chrome.runtime.ContextType],
      windowIds: [windowId],
    });
    return contexts.length > 0;
  }
  catch {
    return false;
  }
};

// In side panel mode a closed panel is opened for the request, with the dApp
// page's click gesture. Without one the caller falls back to a popup window.
const openPanelForRequest = async (tabId: number | undefined): Promise<boolean> => {
  if (tabId === undefined || !(await getSidePanelMode().catch(() => false))) {
    return false;
  }
  return requestOpenSidePanel(tabId);
};

const resolvePanel = async (source: RequestSource): Promise<chrome.runtime.Port | undefined> => {
  const registered = panelsByWindow.get(source.windowId);
  if (registered) {
    return registered;
  }
  if (!(await hasOpenSidePanel(source.windowId)) && !(await openPanelForRequest(source.tabId))) {
    return undefined;
  }
  return waitForPanel(source.windowId);
};

const waitForPanel = (windowId: number): Promise<chrome.runtime.Port | undefined> => {
  const registered = panelsByWindow.get(windowId);
  if (registered) {
    return Promise.resolve(registered);
  }
  return new Promise((resolve) => {
    const waiters = registerWaiters.get(windowId) ?? new Set();
    registerWaiters.set(windowId, waiters);
    const onRegister = (port: chrome.runtime.Port): void => {
      clearTimeout(timer);
      resolve(port);
    };
    const timer = setTimeout(() => {
      waiters.delete(onRegister);
      resolve(undefined);
    }, PANEL_REGISTER_WAIT_MS);
    waiters.add(onRegister);
  });
};

/**
 * Opens the approval in the side panel of the request's window, if one is
 * open. Resolves false when the caller should fall back to a popup window.
 */
/** An approval shown in a side panel, for callers that must end it themselves. */
export type SidePanelApproval = {
  // Ends the approval without an answer and leaves its screen.
  close: () => void;
  isShowing: () => boolean;
};

// Agent requests come from no tab: use the panel of the window the user last
// focused, else any open panel.
const resolveAgentPanel = async (): Promise<chrome.runtime.Port | undefined> => {
  if (panelsByWindow.size === 0) {
    return undefined;
  }
  const focused = await chrome.windows.getLastFocused().catch(() => undefined);
  const focusedPanel = focused?.id === undefined ? undefined : panelsByWindow.get(focused.id);
  return focusedPanel ?? panelsByWindow.values().next().value;
};

/**
 * Opens the approval in the side panel of the request's window, if one is
 * open. Resolves null when the caller should fall back to a popup window.
 */
export const openApprovalInSidePanel = async (options: {
  key: string | undefined;
  path: string;
  closeMessage: unknown;
  cancelMessage: unknown;
  isResponseSender: (sender: chrome.runtime.MessageSender) => boolean;
  sendResponse: (response: unknown) => void;
  agent?: boolean;
}): Promise<SidePanelApproval | null> => {
  const agent = options.agent === true;
  const source = agent ? undefined : takeRequestWindow(options.key);
  // Also asked again below: a page may have started to sign meanwhile.
  const port = !options.key || panelKeepers.size > 0
    ? undefined
    : agent
      ? await resolveAgentPanel()
      : source === undefined
        ? undefined
        : await resolvePanel(source);
  if (!port || !options.key) {
    return null;
  }

  // Neither an agent approval, a page that is signing nor one already being carried out is replaced;
  // the new request opens in a popup window instead.
  const current = pendingByPanel.get(port);
  if (panelKeepers.size > 0 || (agent && current) || current?.agent || current?.reserved) {
    return null;
  }

  // An agent approval must be answered from a side panel, whose key only this
  // panel received. Chrome sets documentId only for tab senders, so compare it
  // only when both sides have one.
  const panelDocumentId = (port.sender as { documentId?: string } | undefined)?.documentId;
  const isSidePanelSender = (sender: chrome.runtime.MessageSender): boolean => {
    const documentId = (sender as { documentId?: string }).documentId;
    return (
      !sender.tab
      && (sender.url ?? '').startsWith(chrome.runtime.getURL(SIDE_PANEL_PAGE))
      && (!panelDocumentId || !documentId || documentId === panelDocumentId)
    );
  };

  let settled = false;
  const isResponseSender = (sender: chrome.runtime.MessageSender): boolean =>
    options.isResponseSender(sender) && (!agent || isSidePanelSender(sender));
  const onMessage = (message: { key?: string } | undefined, sender: chrome.runtime.MessageSender): void => {
    if (message?.key !== options.key || !isResponseSender(sender)) {
      return;
    }
    pending.settle(message);
  };

  const key = options.key;
  const pending: PendingApproval = {
    key,
    agent,
    reserved: false,
    closeMessage: options.closeMessage,
    cancelMessage: options.cancelMessage,
    settle: (response) => {
      if (settled) {
        return;
      }
      settled = true;
      chrome.runtime.onMessage.removeListener(onMessage);
      if (pendingByPanel.get(port) === pending) {
        pendingByPanel.delete(port);
      }
      // A result screen answers as it shows; the panel keeps it until closed.
      const { response: answer, keepOpen } = takeKeepApprovalOpen(response);
      options.sendResponse(answer);
      post(port, keepOpen
        ? { type: 'SIDE_PANEL_APPROVAL_FINISHED', key, keepScreen: true }
        : { type: 'SIDE_PANEL_APPROVAL_FINISHED', key });
    },
  };

  // One approval per panel: a newer dApp one replaces a dApp one, like a new popup window does.
  current?.settle(current.cancelMessage);
  pendingByPanel.set(port, pending);
  chrome.runtime.onMessage.addListener(onMessage);
  post(port, { type: 'SIDE_PANEL_OPEN_APPROVAL', key, path: options.path });
  return {
    close: () => pending.settle(pending.cancelMessage),
    isShowing: () => !settled && pendingByPanel.get(port) === pending,
  };
};

export const hasSidePanelApprovals = (): boolean => pendingByPanel.size > 0;

export const resetSidePanelHostForTest = (): void => {
  actionSync = Promise.resolve();
  panelsByWindow.clear();
  windowsByPanel.clear();
  pendingByPanel.clear();
  panelKeepers.clear();
  requestWindows.clear();
  registerWaiters.clear();
  pendingOpens.forEach(entry => clearTimeout(entry.timer));
  pendingOpens.clear();
};
