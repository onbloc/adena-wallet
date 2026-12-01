import {
  SIDE_PANEL_PAGE,
  SIDE_PANEL_PORT_NAME,
  SidePanelHostMessage,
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

type PendingApproval = {
  key: string;
  // Settles the request; a no-op once it has been answered.
  settle: (response: unknown) => void;
  closeMessage: unknown;
  cancelMessage: unknown;
};

const panelsByWindow = new Map<number, chrome.runtime.Port>();
const windowsByPanel = new Map<chrome.runtime.Port, number>();
const pendingByPanel = new Map<chrome.runtime.Port, PendingApproval>();
const requestWindows = new Map<string, number>();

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

const unregister = (port: chrome.runtime.Port): void => {
  const windowId = windowsByPanel.get(port);
  windowsByPanel.delete(port);
  if (windowId !== undefined && panelsByWindow.get(windowId) === port) {
    panelsByWindow.delete(windowId);
  }
};

export const initSidePanelHost = (): void => {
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
          }
          break;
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
export const trackRequestWindow = (key: string | undefined, windowId: number | undefined): void => {
  if (!key || windowId === undefined) {
    return;
  }
  requestWindows.set(key, windowId);
  if (requestWindows.size > MAX_TRACKED_REQUESTS) {
    const oldest = requestWindows.keys().next().value;
    if (oldest !== undefined) {
      requestWindows.delete(oldest);
    }
  }
};

const takeRequestWindow = (key: string | undefined): number | undefined => {
  if (!key) {
    return undefined;
  }
  const windowId = requestWindows.get(key);
  requestWindows.delete(key);
  return windowId;
};

/**
 * Opens the approval in the side panel of the request's window, if one is
 * open. Returns false when the caller should fall back to a popup window.
 */
export const openApprovalInSidePanel = (options: {
  key: string | undefined;
  path: string;
  closeMessage: unknown;
  cancelMessage: unknown;
  isResponseSender: (sender: chrome.runtime.MessageSender) => boolean;
  sendResponse: (response: unknown) => void;
}): boolean => {
  const windowId = takeRequestWindow(options.key);
  const port = windowId === undefined ? undefined : panelsByWindow.get(windowId);
  if (!port || !options.key) {
    return false;
  }

  let settled = false;
  const onMessage = (message: { key?: string } | undefined, sender: chrome.runtime.MessageSender): void => {
    if (message?.key !== options.key || !options.isResponseSender(sender)) {
      return;
    }
    pending.settle(message);
  };

  const key = options.key;
  const pending: PendingApproval = {
    key,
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
      options.sendResponse(response);
      post(port, { type: 'SIDE_PANEL_APPROVAL_FINISHED', key });
    },
  };

  // One approval per panel: a newer one replaces it, like a new popup window does.
  pendingByPanel.get(port)?.settle(pendingByPanel.get(port)?.cancelMessage);
  pendingByPanel.set(port, pending);
  chrome.runtime.onMessage.addListener(onMessage);
  post(port, { type: 'SIDE_PANEL_OPEN_APPROVAL', key, path: options.path });
  return true;
};

export const hasSidePanelApprovals = (): boolean => pendingByPanel.size > 0;

/** Cancels approvals open in side panels, as removePopups does for popup windows. */
export const cancelSidePanelApprovals = (): void => {
  for (const pending of [...pendingByPanel.values()]) {
    pending.settle(pending.cancelMessage);
  }
};

export const resetSidePanelHostForTest = (): void => {
  panelsByWindow.clear();
  windowsByPanel.clear();
  pendingByPanel.clear();
  requestWindows.clear();
};
