import { WalletResponseFailureType } from '@adena-wallet/sdk';
import { readAiApprovalWindows } from '@common/ai/ai-activity';
import { takeKeepApprovalOpen } from '@common/utils/approval-response';
import { encodeParameter, getSiteName } from '@common/utils/client-utils';
import { isProtectedProtocol, PROTECTED_URL_MARKS } from '@inject/agent-host/agent-host-protocol';
import { isSafeRequestKey } from '@inject/message/sender-identity';
import {
  isPendingApprovalPopup,
  keepSettledResultPopup,
  readPopupInventory,
} from '@inject/message/settled-result-popups';
import { openApprovalInSidePanel, SidePanelApproval } from '@inject/side-panel/side-panel-host';

import { InjectionMessage, InjectionMessageInstance } from '../message';
import { InjectCore } from './core';

// Tracks popup window ids that were closed programmatically (by the extension
// itself — removePopups, popupMessageListener cleanup, etc.) so that the
// onRemoved listener can distinguish "force-closed" from "user closed via X"
// and respond with UNEXPECTED_ERROR instead of a user-rejection message.
const programmaticallyClosedPopups = new Set<number>();

// A web page's request must not close an agent's or AI approval, which may already
// be approved and waiting for its block. Protected popups are told apart by their
// own URL, which is set when the window is created, so a request arriving
// before Chrome reports the window id still sees it.
// The window id is the main record: a popup may navigate to a route without
// its query (Ledger signing), dropping the mark from its URL. The URL covers a
// window whose id is not known yet. Request keys cannot carry URL syntax
// (isSafeRequestKey), so no other popup's URL can contain the mark.
const protectedPopupIds = new Set<number>();

const isProtectedPopup = (window: chrome.windows.Window): boolean => {
  if (window.id !== undefined && protectedPopupIds.has(window.id)) {
    return true;
  }
  const popupPage = chrome.runtime.getURL('popup.html');
  return !!window.tabs?.some((tab) => {
    const url = tab.url || tab.pendingUrl || '';
    return url.startsWith(popupPage) && PROTECTED_URL_MARKS.some(mark => url.includes(mark));
  });
};

const trackProtectedPopup = (windowId: number): void => {
  protectedPopupIds.add(windowId);
  const forget = (removedId: number): void => {
    if (removedId === windowId) {
      protectedPopupIds.delete(windowId);
      chrome.windows.onRemoved.removeListener(forget);
    }
  };
  chrome.windows.onRemoved.addListener(forget);
};

// A failed window lookup only loses the placement, never the request.
const protectedPopupOpen = async (): Promise<boolean> => {
  try {
    const windows = await chrome.windows.getAll({ populate: true });
    return windows.some(window => window.type === 'popup' && isProtectedPopup(window));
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
  requestWindowId?: number,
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

  const isProtected = isProtectedProtocol(message.protocol);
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
    agent: isProtected,
    windowId: requestWindowId,
  });
  if (panelApproval) {
    onSidePanelApproval?.(panelApproval);
    return;
  }

  // A dApp popup opens beside an open protected popup instead of over it, so
  // neither hides the other.
  const besideProtected = !isProtected && (await protectedPopupOpen());
  const popupOption: chrome.windows.CreateData = {
    url: chrome.runtime.getURL(`popup.html#${routePath}`),
    type: 'popup',
    height: 590,
    width: 380,
    left: besideProtected ? 400 : 800,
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
      if (isProtected) {
        trackProtectedPopup(windowResponse.id);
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
          isProtected,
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
/**
 * A popup opened by an extension page rather than by a dApp request (e.g. Add
 * Session Account) answers that page directly, but its answer also reaches the
 * background. When it is a result screen staying open, its window is settled
 * too, so dApp and agent requests do not treat it as a pending approval.
 * Only the extension's own popup page can mark its window this way.
 */
export const keepSettledResultPopupOf = (
  message: unknown,
  sender: chrome.runtime.MessageSender,
): void => {
  const windowId = sender.tab?.windowId;
  if (
    windowId === undefined
    || !takeKeepApprovalOpen(message).keepOpen
    || !isPopupResponseSender(sender, chrome.runtime.getURL('popup.html'), undefined, false)
  ) {
    return;
  }
  keepSettledResultPopup(windowId);
};

export const existsPopups = async (): Promise<boolean> => {
  const { windows, settled } = await readPopupInventory();
  return windows.some(window => isPendingApprovalPopup(window, settled));
};

export const removePopups = async (): Promise<void> => {
  // A Ledger screen has no mark in its URL, and a restart forgets protectedPopupIds.
  const aiWindows = await readAiApprovalWindows().catch((): number[] => []);
  const { windows, settled } = await readPopupInventory();
  windows.forEach((window) => {
    if (isPendingApprovalPopup(window, settled) && window.id && !isProtectedPopup(window) && !aiWindows.includes(window.id)) {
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
