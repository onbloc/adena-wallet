import { WalletResponseFailureType } from '@adena-wallet/sdk';
import { takeKeepApprovalOpen } from '@common/utils/approval-response';
import { encodeParameter, getSiteName } from '@common/utils/client-utils';
import { AGENT_REQUEST_PROTOCOL } from '@inject/agent-host/agent-host-protocol';
import { isSafeRequestKey } from '@inject/message/sender-identity';
import { openApprovalInSidePanel, SidePanelApproval } from '@inject/side-panel/side-panel-host';

import { InjectionMessage, InjectionMessageInstance } from '../message';
import { InjectCore } from './core';

// Tracks popup window ids that were closed programmatically (by the extension
// itself — removePopups, popupMessageListener cleanup, etc.) so that the
// onRemoved listener can distinguish "force-closed" from "user closed via X"
// and respond with UNEXPECTED_ERROR instead of a user-rejection message.
const programmaticallyClosedPopups = new Set<number>();

// A web page's request must not close an agent's approval, which may already
// be approved and waiting for its block. Agent popups are told apart by their
// own URL, which is set when the window is created, so a request arriving
// before Chrome reports the window id still sees it.
// The window id is the main record: a popup may navigate to a route without
// its query (Ledger signing), dropping the mark from its URL. The URL covers a
// window whose id is not known yet. Request keys cannot carry URL syntax
// (isSafeRequestKey), so no other popup's URL can contain the mark.
const AGENT_POPUP_MARK = `&protocol=${AGENT_REQUEST_PROTOCOL}&`;
const agentPopupIds = new Set<number>();

const isAgentPopup = (window: chrome.windows.Window): boolean => {
  if (window.id !== undefined && agentPopupIds.has(window.id)) {
    return true;
  }
  const popupPage = chrome.runtime.getURL('popup.html');
  return !!window.tabs?.some((tab) => {
    const url = tab.url || tab.pendingUrl || '';
    return url.startsWith(popupPage) && url.includes(AGENT_POPUP_MARK);
  });
};

const trackAgentPopup = (windowId: number): void => {
  agentPopupIds.add(windowId);
  const forget = (removedId: number): void => {
    if (removedId === windowId) {
      agentPopupIds.delete(windowId);
      chrome.windows.onRemoved.removeListener(forget);
    }
  };
  chrome.windows.onRemoved.addListener(forget);
};

// A failed window lookup only loses the placement, never the request.
const agentPopupOpen = async (): Promise<boolean> => {
  try {
    const windows = await chrome.windows.getAll({ populate: true });
    return windows.some(window => window.type === 'popup' && isAgentPopup(window));
  }
  catch {
    return false;
  }
};

// Only Adena's own pages may answer an approval; a content script (or the
// page behind it) must not be able to resolve one. An agent approval must
// also come from the popup window it opened, since it can issue a token.
export const isPopupResponseSender = (
  sender: chrome.runtime.MessageSender | undefined,
  extensionOrigin: string,
  popupWindowId: number | undefined,
  requireSameWindow: boolean,
): boolean => {
  if (!sender || !(sender.url ?? '').startsWith(extensionOrigin)) {
    return false;
  }
  if (!requireSameWindow) {
    return true;
  }
  return popupWindowId !== undefined && sender.tab?.windowId === popupWindowId;
};

export const createPopup = async (
  popupPath: string,
  message: InjectionMessage,
  closeMessage: InjectionMessage,
  sendResponse: (response: any) => void,
  onWindowCreated?: (windowId: number) => void,
  onSidePanelApproval?: (approval: SidePanelApproval) => void,
): Promise<void> => {
  if (!isSafeRequestKey(message.key)) {
    sendResponse(
      InjectionMessageInstance.failure(WalletResponseFailureType.UNEXPECTED_ERROR, {}, message.key),
    );
    return;
  }

  const routePath
    = `${popupPath}`
      + `?key=${message.key}`
      + `&hostname=${message.hostname}`
      + `&protocol=${message.protocol}`
      + `&data=${encodeParameter(message)}`;

  const isAgent = message.protocol === AGENT_REQUEST_PROTOCOL;
  const panelApproval = await openApprovalInSidePanel({
    key: message.key,
    path: routePath,
    closeMessage,
    cancelMessage: InjectionMessageInstance.failure(
      WalletResponseFailureType.UNEXPECTED_ERROR,
      {},
      message.key,
    ),
    isResponseSender: sender =>
      isPopupResponseSender(sender, chrome.runtime.getURL(''), undefined, false),
    sendResponse,
    agent: isAgent,
  });
  if (panelApproval) {
    onSidePanelApproval?.(panelApproval);
    return;
  }

  // A dApp popup opens beside an open agent popup instead of over it, so
  // neither hides the other.
  const besideAgent = message.protocol !== AGENT_REQUEST_PROTOCOL && (await agentPopupOpen());
  const popupOption: chrome.windows.CreateData = {
    url: chrome.runtime.getURL(`popup.html#${routePath}`),
    type: 'popup',
    height: 590,
    width: 380,
    left: besideAgent ? 400 : 800,
    top: 300,
  };

  chrome.windows.create(popupOption, async (windowResponse) => {
    if (!windowResponse) {
      // Settle the request; otherwise its caller waits forever.
      sendResponse(
        InjectionMessageInstance.failure(
          WalletResponseFailureType.UNEXPECTED_ERROR,
          {},
          message.key,
        ),
      );
      return;
    }
    if (windowResponse.id !== undefined) {
      if (message.protocol === AGENT_REQUEST_PROTOCOL) {
        trackAgentPopup(windowResponse.id);
      }
      onWindowCreated?.(windowResponse.id);
    }

    // Guard: ensure sendResponse fires at most once. Without this, a successful
    // popup response and the subsequent window removal both try to reply to the
    // dapp, and whichever the background dispatches first wins — producing a
    // TRANSACTION_REJECTED even though the popup returned success.
    let responseSent = false;
    const sendResponseOnce = (msg: any): void => {
      if (responseSent) return;
      responseSent = true;
      sendResponse(msg);
    };

    const cleanup = (): void => {
      chrome.windows.onRemoved.removeListener(onRemovedListener);
      chrome.runtime.onMessage.removeListener(onMessageListener);
      chrome.tabs.onUpdated.removeListener(onTabsUpdatedListener);
    };

    const onRemovedListener = (removeWindowId: number): void => {
      if (windowResponse.id !== removeWindowId) return;
      const wasProgrammatic = programmaticallyClosedPopups.has(removeWindowId);
      if (wasProgrammatic) {
        programmaticallyClosedPopups.delete(removeWindowId);
      }
      // If the popup was force-closed by the extension itself, the dapp should
      // not be told "user rejected" — surface an unexpected error instead.
      const responseMsg = wasProgrammatic
        ? InjectionMessageInstance.failure(
            WalletResponseFailureType.UNEXPECTED_ERROR,
            {},
            message.key,
          )
        : closeMessage;
      sendResponseOnce(responseMsg);
      cleanup();
    };

    const onMessageListener = (
      popupMessage: InjectionMessage,
      sender: chrome.runtime.MessageSender,
    ): void => {
      if (
        !isPopupResponseSender(
          sender,
          chrome.runtime.getURL(''),
          windowResponse.id,
          message.protocol === AGENT_REQUEST_PROTOCOL,
        )
      ) {
        return;
      }
      popupMessageListener(windowResponse.id, message, popupMessage, sendResponseOnce, cleanup);
    };

    const onTabsUpdatedListener = (tabId: number, info: chrome.tabs.OnUpdatedInfo): void => {
      if (info.status === 'complete' && windowResponse.tabs) {
        chrome.runtime.onMessage.removeListener(onMessageListener);
        chrome.runtime.onMessage.addListener(onMessageListener);

        chrome.tabs
          .sendMessage(tabId, {
            type: message.type,
            data: message,
            called: tabId,
          })
          .catch(() => undefined);
      }
    };

    chrome.windows.onRemoved.addListener(onRemovedListener);
    chrome.tabs.onUpdated.addListener(onTabsUpdatedListener);
  });
};

// These only handle popup windows, which every new dApp request still replaces
// as before. Side panel approvals are left alone here: a newer approval replaces
// the one in its own window's panel when it opens (openApprovalInSidePanel), so
// a request from another tab or window, or one that fails before it needs
// approval, keeps the approval the user is looking at.
// Popups that answered their request and only show its result until the user
// closes them. They hold no pending approval, so a new request leaves them open.
// Kept in session storage so a restarted service worker still knows them; ids of
// windows that no longer exist are dropped whenever the list is read.
const SETTLED_RESULT_POPUPS_KEY = 'SETTLED_RESULT_POPUPS';
let settledResultPopupsQueue: Promise<unknown> = Promise.resolve();

const updateSettledResultPopups = (
  update: (ids: number[]) => number[],
): Promise<Set<number>> => {
  const next = settledResultPopupsQueue.then(async () => {
    const stored = (await chrome.storage.session.get(SETTLED_RESULT_POPUPS_KEY))[
      SETTLED_RESULT_POPUPS_KEY
    ];
    const ids = Array.isArray(stored)
      ? stored.filter((id): id is number => typeof id === 'number')
      : [];
    const updated = update(ids);
    if (updated.length !== ids.length || updated.some((id, index) => id !== ids[index])) {
      if (updated.length > 0) {
        await chrome.storage.session.set({ [SETTLED_RESULT_POPUPS_KEY]: updated });
      }
      else {
        await chrome.storage.session.remove(SETTLED_RESULT_POPUPS_KEY);
      }
    }
    return new Set(updated);
  });
  settledResultPopupsQueue = next.catch(() => undefined);
  return next;
};

const keepSettledResultPopup = (windowId: number): void => {
  updateSettledResultPopups(ids => (ids.includes(windowId) ? ids : [...ids, windowId])).catch(
    () => undefined,
  );
  const forget = (removedId: number): void => {
    if (removedId === windowId) {
      updateSettledResultPopups(ids => ids.filter(id => id !== windowId)).catch(() => undefined);
      chrome.windows.onRemoved.removeListener(forget);
    }
  };
  chrome.windows.onRemoved.addListener(forget);
};

// An unreadable list treats every popup as pending, as before results stayed open.
const settledResultPopupsAmong = (windows: chrome.windows.Window[]): Promise<Set<number>> =>
  updateSettledResultPopups(ids => ids.filter(id => windows.some(window => window.id === id))).catch(
    () => new Set<number>(),
  );

const isPendingApprovalPopup = (window: chrome.windows.Window, settled: Set<number>): boolean =>
  window.type === 'popup' && (window.id === undefined || !settled.has(window.id));

export const existsPopups = async (): Promise<boolean> => {
  const windows = await chrome.windows.getAll();
  const settled = await settledResultPopupsAmong(windows);
  return windows.some(window => isPendingApprovalPopup(window, settled));
};

export const removePopups = async (): Promise<void> => {
  const windows = await chrome.windows.getAll({ populate: true });
  const settled = await settledResultPopupsAmong(windows);
  windows.forEach((window) => {
    if (isPendingApprovalPopup(window, settled) && window.id && !isAgentPopup(window)) {
      programmaticallyClosedPopups.add(window.id);
      chrome.windows.remove(window.id);
    }
  });
};

export const checkEstablished = async (
  core: InjectCore,
  requestData: InjectionMessage,
  sendResponse: (response: any) => void,
): Promise<boolean> => {
  const accountId = await core.getCurrentAccountId();

  const siteName = getSiteName(requestData.protocol, requestData.hostname);
  const isEstablished = await core.establishService.isEstablishedBy(accountId, siteName);
  if (!isEstablished) {
    sendResponse(
      InjectionMessageInstance.failure(
        WalletResponseFailureType.NOT_CONNECTED,
        {},
        requestData.key,
      ),
    );
    return false;
  }
  return true;
};

const popupMessageListener = (
  popupId: number | undefined,
  requestData: InjectionMessage,
  popupMessage: InjectionMessage,
  sendResponseOnce: (message: any) => void,
  cleanup: () => void,
): boolean => {
  if (requestData.key !== popupMessage.key) return true;

  // Reply to the dapp first, then clean up listeners so the subsequent window
  // removal cannot fire another sendResponse after the success path. A result
  // screen answers as it shows and stays until the user closes the window.
  const { response, keepOpen } = takeKeepApprovalOpen(popupMessage);
  sendResponseOnce(response);
  cleanup();
  if (popupId && !keepOpen) {
    chrome.windows.remove(popupId).catch(() => undefined);
  }
  if (popupId && keepOpen) {
    keepSettledResultPopup(popupId);
  }
  return true;
};
