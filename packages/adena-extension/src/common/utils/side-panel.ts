export const SIDE_PANEL_PAGE = 'sidepanel.html';
export const TOOLBAR_POPUP_PAGE = 'popup.html';
export const SIDE_PANEL_MODE_STORAGE_KEY = 'ADENA_SIDE_PANEL_MODE';

// Port the open side panel keeps to the background, used to route dApp approvals into it.
export const SIDE_PANEL_PORT_NAME = 'adena-side-panel';

// Port traffic resets the MV3 worker's idle timer; an idle port alone does not.
export const SIDE_PANEL_HEARTBEAT_MS = 20_000;

export type SidePanelPortMessage
  = | { type: 'SIDE_PANEL_READY'; windowId: number }
    | { type: 'SIDE_PANEL_APPROVAL_CLOSED'; key: string }
    | { type: 'SIDE_PANEL_APPROVAL_RESERVE'; key: string }
    | { type: 'SIDE_PANEL_HEARTBEAT' };

export type SidePanelHostMessage
  = | { type: 'SIDE_PANEL_OPEN_APPROVAL'; key: string; path: string }
    // keepScreen: answered by its result screen, which stays until the user closes it.
    | { type: 'SIDE_PANEL_APPROVAL_FINISHED'; key: string; keepScreen?: boolean }
    | { type: 'SIDE_PANEL_APPROVAL_RESERVED'; key: string; accepted: boolean };

// Background → dApp tab → background round trip that carries the page's click
// gesture, so a closed side panel can be opened for a dApp request.
export const SIDE_PANEL_REQUEST_OPEN = 'ADENA_REQUEST_OPEN_SIDE_PANEL';
export const SIDE_PANEL_OPEN = 'ADENA_OPEN_SIDE_PANEL';

export type SidePanelOpenMessage = { type: typeof SIDE_PANEL_OPEN | typeof SIDE_PANEL_REQUEST_OPEN; nonce: string };

const isOpenMessage = (message: unknown, type: string): message is SidePanelOpenMessage =>
  typeof message === 'object'
  && message !== null
  && (message as SidePanelOpenMessage).type === type
  && typeof (message as SidePanelOpenMessage).nonce === 'string';

export const isSidePanelRequestOpenMessage = (message: unknown): message is SidePanelOpenMessage =>
  isOpenMessage(message, SIDE_PANEL_REQUEST_OPEN);

export const isSidePanelOpenMessage = (message: unknown): message is SidePanelOpenMessage =>
  isOpenMessage(message, SIDE_PANEL_OPEN);

export const SIDE_PANEL_OPEN_QUERY = 'SIDE_PANEL_OPEN_QUERY';

export type SidePanelOpenQuery = { type: typeof SIDE_PANEL_OPEN_QUERY; windowId: number };

export const isSidePanelOpenQuery = (message: unknown): message is SidePanelOpenQuery =>
  typeof message === 'object'
  && message !== null
  && (message as SidePanelOpenQuery).type === SIDE_PANEL_OPEN_QUERY
  && typeof (message as SidePanelOpenQuery).windowId === 'number';

/** Every dApp approval screen, including its login and loading steps, lives under /approve. */
export const isApprovalPathname = (pathname: string): boolean => pathname.startsWith('/approve/');

/**
 * Key for the side panel's routes: the request key of the approval on screen.
 * A newer request can open on the same route as the one it replaces; a new key
 * remounts the screen so it does not keep the older request's state or
 * in-flight work. It changes together with the location, so the new screen
 * never mounts with the old request's URL.
 */
export const getApprovalRoutesKey = (pathname: string, search: string): string | undefined => {
  if (!isApprovalPathname(pathname)) {
    return undefined;
  }
  return new URLSearchParams(search).get('key') ?? undefined;
};

interface SidebarAction {
  open: () => Promise<void>;
  toggle?: () => Promise<void>;
}

// Firefox's sidebar API; not part of the chrome typings.
const getSidebarAction = (): SidebarAction | undefined => {
  const scope = globalThis as unknown as {
    browser?: { sidebarAction?: SidebarAction };
    chrome?: { sidebarAction?: SidebarAction };
  };
  return scope.browser?.sidebarAction ?? scope.chrome?.sidebarAction;
};

const getChromeSidePanel = (): typeof chrome.sidePanel | undefined => {
  try {
    return typeof chrome !== 'undefined' ? chrome.sidePanel : undefined;
  }
  catch {
    return undefined;
  }
};

/** Whether this document is the wallet rendered in the browser side panel. */
export const isSidePanelSurface = (): boolean =>
  typeof window !== 'undefined' && window.location.pathname.endsWith(`/${SIDE_PANEL_PAGE}`);

/** Whether this document is the AI screen opened as a full page. */
export const isAiTab = (): boolean =>
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('view') === 'tab';

export const isSidePanelSupported = (): boolean =>
  typeof getChromeSidePanel()?.open === 'function' || typeof getSidebarAction()?.open === 'function';

// Side panel is the default; only an explicit opt-out keeps the toolbar popup.
export const getSidePanelMode = async (): Promise<boolean> => {
  const values = await chrome.storage.local.get(SIDE_PANEL_MODE_STORAGE_KEY);
  return values[SIDE_PANEL_MODE_STORAGE_KEY] !== false;
};

/**
 * Points the toolbar icon at the side panel or back at the popup. Action state
 * set at runtime does not survive a browser restart, so the background calls
 * this again whenever it starts.
 */
export const applySidePanelMode = async (enabled: boolean): Promise<void> => {
  const useSidePanel = enabled && isSidePanelSupported();

  await chrome.action.setPopup({ popup: useSidePanel ? '' : TOOLBAR_POPUP_PAGE });
  await getChromeSidePanel()
    ?.setPanelBehavior?.({ openPanelOnActionClick: useSidePanel })
    .catch(() => undefined);
};

// The background applies the stored mode; it also knows whether a panel is open.
export const setSidePanelMode = async (enabled: boolean): Promise<void> => {
  await chrome.storage.local.set({ [SIDE_PANEL_MODE_STORAGE_KEY]: enabled });
};

export const restoreSidePanelMode = async (): Promise<void> => {
  const enabled = await getSidePanelMode().catch(() => false);
  await applySidePanelMode(enabled);
};

/**
 * Opens the side panel. Both browsers only allow this during a user gesture,
 * so call it synchronously from the click handler, before any `await`.
 */
export const openSidePanel = (windowId: number | undefined): Promise<void> => {
  const sidebarAction = getSidebarAction();
  if (sidebarAction?.open) {
    return sidebarAction.open();
  }

  const sidePanel = getChromeSidePanel();
  if (sidePanel?.open && windowId !== undefined) {
    return sidePanel.open({ windowId });
  }

  return Promise.reject(new Error('Side panel is not available'));
};

/** Opens the panel beside a tab; call it synchronously while a forwarded gesture is live. */
export const openSidePanelForTab = (tabId: number): Promise<void> => {
  const sidebarAction = getSidebarAction();
  if (sidebarAction?.open) {
    return sidebarAction.open();
  }
  const sidePanel = getChromeSidePanel();
  if (sidePanel?.open) {
    return sidePanel.open({ tabId });
  }
  return Promise.reject(new Error('Side panel is not available'));
};

/** Fallback for a toolbar click that reaches `action.onClicked` while in side panel mode. */
export const toggleSidePanelFromAction = (tab: chrome.tabs.Tab): Promise<void> => {
  const sidebarAction = getSidebarAction();
  if (sidebarAction?.toggle) {
    return sidebarAction.toggle();
  }
  return openSidePanel(tab.windowId);
};

/**
 * Closes a toolbar popup or popup window after it handed the user off to a
 * tab. The side panel is meant to stay open alongside the page, so it is kept.
 */
export const closeUnlessSidePanel = (): void => {
  if (isSidePanelSurface()) {
    return;
  }
  window.close();
};
