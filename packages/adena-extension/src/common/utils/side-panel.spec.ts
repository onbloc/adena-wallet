import {
  applySidePanelMode,
  closeUnlessSidePanel,
  getApprovalRoutesKey,
  isSidePanelSupported,
  isSidePanelSurface,
  openSidePanel,
  restoreSidePanelMode,
  SIDE_PANEL_MODE_STORAGE_KEY,
  toggleSidePanelFromAction,
} from './side-panel';

type Scope = { chrome?: unknown; browser?: unknown };
const scope = globalThis as unknown as Scope;

const mockChrome = (options: { sidePanel?: boolean; stored?: unknown } = {}) => {
  const setPopup = vi.fn(async () => undefined);
  const setPanelBehavior = vi.fn(async () => undefined);
  const open = vi.fn(async () => undefined);
  const get = vi.fn(async () => ({ [SIDE_PANEL_MODE_STORAGE_KEY]: options.stored }));
  scope.chrome = {
    action: { setPopup },
    storage: { local: { get, set: vi.fn(async () => undefined) } },
    ...(options.sidePanel === false ? {} : { sidePanel: { open, setPanelBehavior } }),
  };
  return { setPopup, setPanelBehavior, open };
};

const setPathname = (pathname: string): void => {
  window.history.replaceState(null, '', pathname);
};

afterEach(() => {
  delete scope.chrome;
  delete scope.browser;
  setPathname('/');
});

describe('isSidePanelSurface', () => {
  it('is true only for sidepanel.html', () => {
    setPathname('/sidepanel.html');
    expect(isSidePanelSurface()).toBe(true);

    setPathname('/popup.html');
    expect(isSidePanelSurface()).toBe(false);
  });
});

describe('applySidePanelMode', () => {
  it('clears the popup and lets Chrome open the panel from the icon', async () => {
    const { setPopup, setPanelBehavior } = mockChrome();

    await applySidePanelMode(true);

    expect(setPopup).toHaveBeenCalledWith({ popup: '' });
    expect(setPanelBehavior).toHaveBeenCalledWith({ openPanelOnActionClick: true });
  });

  it('restores the toolbar popup when turned off', async () => {
    const { setPopup, setPanelBehavior } = mockChrome();

    await applySidePanelMode(false);

    expect(setPopup).toHaveBeenCalledWith({ popup: 'popup.html' });
    expect(setPanelBehavior).toHaveBeenCalledWith({ openPanelOnActionClick: false });
  });

  it('keeps the popup when the browser has no side panel', async () => {
    const { setPopup } = mockChrome({ sidePanel: false });

    expect(isSidePanelSupported()).toBe(false);
    await applySidePanelMode(true);

    expect(setPopup).toHaveBeenCalledWith({ popup: 'popup.html' });
  });

  it('uses Firefox\'s sidebar when present', async () => {
    const { setPopup } = mockChrome({ sidePanel: false });
    scope.browser = { sidebarAction: { open: vi.fn(), toggle: vi.fn() } };

    expect(isSidePanelSupported()).toBe(true);
    await applySidePanelMode(true);

    expect(setPopup).toHaveBeenCalledWith({ popup: '' });
  });
});

describe('restoreSidePanelMode', () => {
  it('re-applies the stored preference', async () => {
    const { setPopup } = mockChrome({ stored: true });

    await restoreSidePanelMode();

    expect(setPopup).toHaveBeenCalledWith({ popup: '' });
  });

  it('defaults to the side panel', async () => {
    const { setPopup } = mockChrome({ stored: undefined });

    await restoreSidePanelMode();

    expect(setPopup).toHaveBeenCalledWith({ popup: '' });
  });

  it('keeps the popup once the user turned the side panel off', async () => {
    const { setPopup } = mockChrome({ stored: false });

    await restoreSidePanelMode();

    expect(setPopup).toHaveBeenCalledWith({ popup: 'popup.html' });
  });
});

describe('opening the panel', () => {
  it('opens Chrome\'s side panel for the given window', async () => {
    const { open } = mockChrome();

    await openSidePanel(3);

    expect(open).toHaveBeenCalledWith({ windowId: 3 });
  });

  it('toggles Firefox\'s sidebar from the toolbar click', async () => {
    mockChrome({ sidePanel: false });
    const toggle = vi.fn(async () => undefined);
    scope.browser = { sidebarAction: { open: vi.fn(), toggle } };

    await toggleSidePanelFromAction({ windowId: 1 } as chrome.tabs.Tab);

    expect(toggle).toHaveBeenCalled();
  });

  it('rejects when there is nothing to open', async () => {
    mockChrome({ sidePanel: false });

    await expect(openSidePanel(1)).rejects.toThrow();
  });
});

describe('closeUnlessSidePanel', () => {
  beforeEach(() => {
    window.close = vi.fn();
  });

  it('closes popups', () => {
    setPathname('/popup.html');
    closeUnlessSidePanel();
    expect(window.close).toHaveBeenCalled();
  });

  it('keeps the side panel open', () => {
    setPathname('/sidepanel.html');
    closeUnlessSidePanel();
    expect(window.close).not.toHaveBeenCalled();
  });
});

describe('getApprovalRoutesKey', () => {
  it('is the request key on approval screens', () => {
    expect(getApprovalRoutesKey('/approve/wallet/transaction', '?key=k1&hostname=a.com&data=YQ==')).toBe('k1');
  });

  it('is undefined off the approval screens or without a key', () => {
    expect(getApprovalRoutesKey('/wallet', '?key=k1')).toBeUndefined();
    expect(getApprovalRoutesKey('/approve/wallet/transaction/loading', '')).toBeUndefined();
  });
});
