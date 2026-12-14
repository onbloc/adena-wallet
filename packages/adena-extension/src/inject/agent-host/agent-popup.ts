import { encodeParameter } from '@common/utils/client-utils';
import type { InjectionMessage } from '@inject/message/message';
import { isPendingApprovalPopup, readPopupInventory } from '@inject/message/settled-result-popups';

import { AgentHostRequestError } from './agent-host-protocol';

// The approval popup carries its request in its URL, and Chrome refuses URLs
// over 2 MB; the margin covers the route and other parameters.
export const MAX_POPUP_DATA_LENGTH = 2_000_000 - 4_096;

// Rejects a request whose popup URL would not open, with a clear error.
export const requirePopupFits = (message: InjectionMessage): void => {
  const encodedLength = encodeParameter(message).length;
  if (encodedLength === 0 || encodedLength > MAX_POPUP_DATA_LENGTH) {
    throw new AgentHostRequestError(
      'request_too_large',
      `the request is too large for Adena's approval window (${encodedLength} bytes encoded); `
      + 'send less at once, for example fewer or smaller package files',
    );
  }
};

// Only Adena's own popup windows count: a web page's window.open popup or
// another extension's window must not hold agent approvals back.
export const existsAdenaPopups = async (): Promise<boolean> => {
  const popupPage = chrome.runtime.getURL('popup.html');
  // A result popup that already answered holds no approval.
  const { windows, settled } = await readPopupInventory();
  return windows.some(
    window =>
      isPendingApprovalPopup(window, settled)
      // A tab still loading reports url '', so it falls through to pendingUrl.
      && !!window.tabs?.some(tab => (tab.url || tab.pendingUrl || '').startsWith(popupPage)),
  );
};
