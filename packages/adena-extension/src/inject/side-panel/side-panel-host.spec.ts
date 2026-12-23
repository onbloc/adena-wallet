import {
  APPROVAL_CLOSE_GRACE_MS,
  handleSidePanelOpenMessage,
  hasSidePanelApprovals,
  initSidePanelHost,
  isSidePanelOpenIn,
  openApprovalInSidePanel,
  PANEL_REGISTER_WAIT_MS,
  resetSidePanelHostForTest,
  syncSidePanelAction,
  trackRequestWindow,
} from './side-panel-host';

type Listener<T extends unknown[]> = (...args: T) => void;

const ORIGIN = 'chrome-extension://adena/';

const createEvent = <T extends unknown[]>() => {
  const listeners: Listener<T>[] = [];
  return {
    listeners,
    addListener: (listener: Listener<T>) => listeners.push(listener),
    removeListener: (listener: Listener<T>) => {
      const index = listeners.indexOf(listener);
      if (index >= 0) listeners.splice(index, 1);
    },
    emit: (...args: T) => [...listeners].forEach(listener => listener(...args)),
  };
};

const setup = (
  storedMode = false,
  openPanelWindows: number[] = [],
  sidePanelOpen = vi.fn(async () => undefined),
) => {
  const onConnect = createEvent<[chrome.runtime.Port]>();
  const onMessage = createEvent<[unknown, chrome.runtime.MessageSender]>();
  const onStorageChanged = createEvent<[Record<string, unknown>, string]>();
  const setPopup = vi.fn(async () => undefined);
  const setPanelBehavior = vi.fn(async () => undefined);
  // Stands in for the dApp tab's content script; `gesture` is its live click.
  const tab = { gesture: false };
  const focusedWindow: { id?: number } = {};
  const tabsSendMessage = vi.fn(async (tabId: number, request: { nonce: string }) => {
    if (tab.gesture) {
      handleSidePanelOpenMessage(
        { type: 'ADENA_OPEN_SIDE_PANEL', nonce: request.nonce },
        { tab: { id: tabId } } as chrome.runtime.MessageSender,
      );
    }
    return { received: true };
  });
  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: {
      id: 'adena',
      getURL: (path: string) => `${ORIGIN}${path}`,
      onConnect,
      onMessage,
      getContexts: vi.fn(async ({ windowIds }: { windowIds: number[] }) =>
        openPanelWindows.filter(id => windowIds.includes(id)).map(windowId => ({ windowId }))),
    },
    action: { setPopup },
    windows: { getLastFocused: vi.fn(async () => ({ id: focusedWindow.id })) },
    tabs: { sendMessage: tabsSendMessage },
    sidePanel: { open: sidePanelOpen, setPanelBehavior },
    storage: {
      local: { get: vi.fn(async () => ({ ADENA_SIDE_PANEL_MODE: storedMode })) },
      onChanged: onStorageChanged,
    },
  };
  initSidePanelHost();

  const connectPanel = (
    windowId: number,
    url = `${ORIGIN}sidepanel.html#/wallet`,
    // Chrome sets documentId only for tab senders, so a side panel has none.
    documentId: string | null = null,
  ) => {
    const portMessage = createEvent<[unknown]>();
    const disconnect = createEvent<[]>();
    const posted: unknown[] = [];
    const port = {
      name: 'adena-side-panel',
      sender: { id: 'adena', url, documentId: documentId ?? undefined },
      onMessage: portMessage,
      onDisconnect: disconnect,
      postMessage: (message: unknown) => posted.push(message),
    } as unknown as chrome.runtime.Port;
    onConnect.emit(port);
    portMessage.emit({ type: 'SIDE_PANEL_READY', windowId });
    return { posted, send: portMessage.emit, disconnect: disconnect.emit };
  };

  const openRequest = (key: string, sendResponse = vi.fn()) => ({
    opened: openApprovalInSidePanel({
      key,
      path: `/approve/wallet/establish?key=${key}`,
      closeMessage: { key, status: 'failure', type: 'CONNECTION_REJECTED' },
      cancelMessage: { key, status: 'failure', type: 'UNEXPECTED_ERROR' },
      isResponseSender: sender => (sender.url ?? '').startsWith(ORIGIN),
      sendResponse,
    }).then(Boolean),
    sendResponse,
  });

  const open = async (key: string, sendResponse = vi.fn()) => ({
    opened: !!(await openApprovalInSidePanel({
      key,
      path: `/approve/wallet/establish?key=${key}`,
      closeMessage: { key, status: 'failure', type: 'CONNECTION_REJECTED' },
      cancelMessage: { key, status: 'failure', type: 'UNEXPECTED_ERROR' },
      isResponseSender: sender => (sender.url ?? '').startsWith(ORIGIN),
      sendResponse,
    })),
    sendResponse,
  });

  return { connectPanel, open, openRequest, onMessage, setPopup, setPanelBehavior, onStorageChanged, sidePanelOpen, tab, tabsSendMessage, focusedWindow };
};

describe('side panel host', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetSidePanelHostForTest();
  });

  afterEach(() => {
    vi.useRealTimers();
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
  });

  it('opens the approval in the panel of the request\'s window', async () => {
    const { connectPanel, open } = setup();
    const panel = connectPanel(1);
    trackRequestWindow('k1', 1);

    const { opened } = (await open('k1'));

    expect(opened).toBe(true);
    expect(panel.posted).toEqual([
      { type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/establish?key=k1' },
    ]);
    expect(hasSidePanelApprovals()).toBe(true);
  });

  it('falls back to a popup window when that window has no panel', async () => {
    const { connectPanel, open } = setup();
    connectPanel(1);
    trackRequestWindow('k1', 2);

    expect((await open('k1')).opened).toBe(false);
    expect((await open('untracked')).opened).toBe(false);
  });

  it('ignores ports from other pages', async () => {
    const { connectPanel, open } = setup();
    connectPanel(1, `${ORIGIN}popup.html`);
    trackRequestWindow('k1', 1);

    expect((await open('k1')).opened).toBe(false);
  });

  it('answers the dApp with the page response and leaves the approval screen', async () => {
    const { connectPanel, open, onMessage } = setup();
    const panel = connectPanel(1);
    trackRequestWindow('k1', 1);
    const { sendResponse } = (await open('k1'));

    onMessage.emit({ key: 'other' }, { url: `${ORIGIN}sidepanel.html` });
    onMessage.emit({ key: 'k1', status: 'success' }, { url: 'https://evil.example/' });
    expect(sendResponse).not.toHaveBeenCalled();

    onMessage.emit({ key: 'k1', status: 'success' }, { url: `${ORIGIN}sidepanel.html` });

    expect(sendResponse).toHaveBeenCalledExactlyOnceWith({ key: 'k1', status: 'success' });
    expect(panel.posted[panel.posted.length - 1]).toEqual({ type: 'SIDE_PANEL_APPROVAL_FINISHED', key: 'k1' });
    expect(hasSidePanelApprovals()).toBe(false);
  });

  it('keeps a result screen that answered as it showed', async () => {
    const { connectPanel, open, onMessage } = setup();
    const panel = connectPanel(1);
    trackRequestWindow('k1', 1);
    const { sendResponse } = (await open('k1'));

    onMessage.emit({ key: 'k1', status: 'success', keepApprovalOpen: true }, { url: `${ORIGIN}sidepanel.html` });

    expect(sendResponse).toHaveBeenCalledExactlyOnceWith({ key: 'k1', status: 'success' });
    expect(panel.posted[panel.posted.length - 1]).toEqual({
      type: 'SIDE_PANEL_APPROVAL_FINISHED',
      key: 'k1',
      keepScreen: true,
    });
    expect(hasSidePanelApprovals()).toBe(false);
  });

  it('rejects when the screen closes without answering', async () => {
    const { connectPanel, open } = setup();
    const panel = connectPanel(1);
    trackRequestWindow('k1', 1);
    const { sendResponse } = (await open('k1'));

    panel.send({ type: 'SIDE_PANEL_APPROVAL_CLOSED', key: 'k1' });
    expect(sendResponse).not.toHaveBeenCalled();
    vi.advanceTimersByTime(APPROVAL_CLOSE_GRACE_MS);

    expect(sendResponse).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: 'CONNECTION_REJECTED' }),
    );
  });

  it('keeps an answer that arrives right after the close', async () => {
    const { connectPanel, open, onMessage } = setup();
    const panel = connectPanel(1);
    trackRequestWindow('k1', 1);
    const { sendResponse } = (await open('k1'));

    panel.send({ type: 'SIDE_PANEL_APPROVAL_CLOSED', key: 'k1' });
    onMessage.emit({ key: 'k1', status: 'success' }, { url: `${ORIGIN}sidepanel.html` });
    vi.advanceTimersByTime(APPROVAL_CLOSE_GRACE_MS);

    expect(sendResponse).toHaveBeenCalledExactlyOnceWith({ key: 'k1', status: 'success' });
  });

  it('rejects when the panel is closed', async () => {
    const { connectPanel, open } = setup();
    const panel = connectPanel(1);
    trackRequestWindow('k1', 1);
    const { sendResponse } = (await open('k1'));

    panel.disconnect();
    vi.advanceTimersByTime(APPROVAL_CLOSE_GRACE_MS);

    expect(sendResponse).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: 'CONNECTION_REJECTED' }),
    );
    trackRequestWindow('k2', 1);
    expect((await open('k2')).opened).toBe(false);
  });

  it('keeps an approval open while a request from another window opens elsewhere', async () => {
    const { connectPanel, open } = setup();
    connectPanel(1);
    connectPanel(2);
    trackRequestWindow('k1', 1);
    const first = await open('k1');

    trackRequestWindow('k2', 2);
    await open('k2');

    expect(first.sendResponse).not.toHaveBeenCalled();
  });

  it('replaces an open approval with a newer one', async () => {
    const { connectPanel, open } = setup();
    const panel = connectPanel(1);
    trackRequestWindow('k1', 1);
    const first = (await open('k1'));
    trackRequestWindow('k2', 1);
    (await open('k2'));

    expect(first.sendResponse).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: 'UNEXPECTED_ERROR' }),
    );
    expect(panel.posted[panel.posted.length - 1]).toEqual({
      type: 'SIDE_PANEL_OPEN_APPROVAL',
      key: 'k2',
      path: '/approve/wallet/establish?key=k2',
    });
  });

  it('keeps an approval the panel is already carrying out and sends the newer one to a popup', async () => {
    const { connectPanel, open } = setup();
    const panel = connectPanel(1);
    trackRequestWindow('k1', 1);
    const first = await open('k1');
    panel.send({ type: 'SIDE_PANEL_APPROVAL_RESERVE', key: 'k1' });
    expect(panel.posted).toContainEqual({ type: 'SIDE_PANEL_APPROVAL_RESERVED', key: 'k1', accepted: true });

    trackRequestWindow('k2', 1);
    const second = await open('k2');

    expect(second.opened).toBe(false);
    expect(first.sendResponse).not.toHaveBeenCalled();
    expect(panel.posted).not.toContainEqual(expect.objectContaining({ key: 'k2' }));
  });

  it('refuses to reserve an approval it already replaced', async () => {
    const { connectPanel, open } = setup();
    const panel = connectPanel(1);
    trackRequestWindow('k1', 1);
    const first = await open('k1');
    trackRequestWindow('k2', 1);
    await open('k2');

    // The panel asks for k1 before the replacement reached it.
    panel.send({ type: 'SIDE_PANEL_APPROVAL_RESERVE', key: 'k1' });

    expect(panel.posted).toContainEqual({ type: 'SIDE_PANEL_APPROVAL_RESERVED', key: 'k1', accepted: false });
    expect(first.sendResponse).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: 'UNEXPECTED_ERROR' }),
    );
  });

  it('still replaces an approval when a reservation names another request', async () => {
    const { connectPanel, open } = setup();
    const panel = connectPanel(1);
    trackRequestWindow('k1', 1);
    const first = await open('k1');
    panel.send({ type: 'SIDE_PANEL_APPROVAL_RESERVE', key: 'k0' });

    trackRequestWindow('k2', 1);
    const second = await open('k2');

    expect(panel.posted).toContainEqual({ type: 'SIDE_PANEL_APPROVAL_RESERVED', key: 'k0', accepted: false });
    expect(second.opened).toBe(true);
    expect(first.sendResponse).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: 'UNEXPECTED_ERROR' }),
    );
  });

  it('ignores a close for an approval that was already replaced', async () => {
    const { connectPanel, open } = setup();
    const panel = connectPanel(1);
    trackRequestWindow('k1', 1);
    (await open('k1'));
    trackRequestWindow('k2', 1);
    const second = (await open('k2'));

    panel.send({ type: 'SIDE_PANEL_APPROVAL_CLOSED', key: 'k1' });
    vi.advanceTimersByTime(APPROVAL_CLOSE_GRACE_MS);

    expect(second.sendResponse).not.toHaveBeenCalled();
    expect(hasSidePanelApprovals()).toBe(true);
  });

  it('tags the finish notice with its request, so a late one cannot end a newer approval', async () => {
    const { connectPanel, open } = setup();
    const panel = connectPanel(1);
    trackRequestWindow('k1', 1);
    (await open('k1'));
    panel.send({ type: 'SIDE_PANEL_APPROVAL_CLOSED', key: 'k1' });
    trackRequestWindow('k2', 1);
    (await open('k2'));

    vi.advanceTimersByTime(APPROVAL_CLOSE_GRACE_MS);

    expect(panel.posted).toContainEqual({ type: 'SIDE_PANEL_APPROVAL_FINISHED', key: 'k1' });
    expect(panel.posted).not.toContainEqual({ type: 'SIDE_PANEL_APPROVAL_FINISHED', key: 'k2' });
  });

  it('ignores heartbeats', async () => {
    const { connectPanel, open } = setup();
    const panel = connectPanel(1);
    panel.send({ type: 'SIDE_PANEL_HEARTBEAT' });
    trackRequestWindow('k1', 1);

    expect((await open('k1')).opened).toBe(true);
  });

  describe('toolbar icon while a panel is open', () => {
    const settle = async (): Promise<void> => {
      await vi.runAllTimersAsync();
      await syncSidePanelAction();
    };

    it('toggles the panel instead of opening a popup beside it', async () => {
      const { connectPanel, setPopup, setPanelBehavior } = setup(false);

      connectPanel(1);
      await settle();

      expect(isSidePanelOpenIn(1)).toBe(true);
      expect(isSidePanelOpenIn(2)).toBe(false);
      expect(setPopup).toHaveBeenLastCalledWith({ popup: '' });
      expect(setPanelBehavior).toHaveBeenLastCalledWith({ openPanelOnActionClick: true });
    });

    it('goes back to the popup once the last panel closes and the mode is off', async () => {
      const { connectPanel, setPopup, setPanelBehavior } = setup(false);
      const first = connectPanel(1);
      const second = connectPanel(2);

      first.disconnect();
      await settle();
      expect(setPopup).toHaveBeenLastCalledWith({ popup: '' });

      second.disconnect();
      await settle();
      expect(setPopup).toHaveBeenLastCalledWith({ popup: 'popup.html' });
      expect(setPanelBehavior).toHaveBeenLastCalledWith({ openPanelOnActionClick: false });
    });

    it('keeps the panel on the icon after closing it when the mode is on', async () => {
      const { connectPanel, setPopup } = setup(true);
      connectPanel(1).disconnect();
      await settle();

      expect(setPopup).toHaveBeenLastCalledWith({ popup: '' });
    });

    it('does not let turning the mode off bring the popup back while a panel is open', async () => {
      const { connectPanel, setPopup, onStorageChanged } = setup(false);
      connectPanel(1);

      onStorageChanged.emit({ ADENA_SIDE_PANEL_MODE: { oldValue: true, newValue: false } }, 'local');
      await settle();

      expect(setPopup).toHaveBeenLastCalledWith({ popup: '' });
    });
  });

  describe('panel that is open but still reconnecting', () => {
    it('waits for it to register, then opens the approval there', async () => {
      const { connectPanel, openRequest } = setup(true, [1]);
      trackRequestWindow('k1', 1);

      const request = openRequest('k1');
      await vi.advanceTimersByTimeAsync(300);
      const panel = connectPanel(1);

      expect(await request.opened).toBe(true);
      expect(panel.posted).toContainEqual(expect.objectContaining({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1' }));
    });

    it('falls back to a popup window when it never registers', async () => {
      const { openRequest } = setup(true, [1]);
      trackRequestWindow('k1', 1);

      const request = openRequest('k1');
      await vi.advanceTimersByTimeAsync(PANEL_REGISTER_WAIT_MS);

      expect(await request.opened).toBe(false);
    });

    it('does not wait when no panel is open in that window and the mode is off', async () => {
      const { openRequest } = setup(false, [2]);
      trackRequestWindow('k1', 1);

      expect(await openRequest('k1').opened).toBe(false);
    });
  });

  describe('closed panel in side panel mode', () => {
    it('opens the panel with the dApp tab\'s click gesture and shows the approval there', async () => {
      const { connectPanel, openRequest, sidePanelOpen, tab } = setup(true);
      tab.gesture = true;
      trackRequestWindow('k1', 4, 40);

      const request = openRequest('k1');
      await vi.advanceTimersByTimeAsync(300);
      const panel = connectPanel(4);

      expect(sidePanelOpen).toHaveBeenCalledWith({ tabId: 40 });
      expect(await request.opened).toBe(true);
      expect(panel.posted).toContainEqual(expect.objectContaining({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1' }));
    });

    it('falls back to a popup window when the page has no live click gesture', async () => {
      const { openRequest, sidePanelOpen, tabsSendMessage } = setup(true);
      trackRequestWindow('k1', 4, 40);

      const request = openRequest('k1');
      await vi.advanceTimersByTimeAsync(500);

      expect(await request.opened).toBe(false);
      expect(tabsSendMessage).toHaveBeenCalledWith(40, expect.objectContaining({ type: 'ADENA_REQUEST_OPEN_SIDE_PANEL' }));
      expect(sidePanelOpen).not.toHaveBeenCalled();
    });

    it('falls back to a popup window when the browser refuses to open the panel', async () => {
      const refuse = vi.fn(async () => {
        throw new Error('sidePanel.open() may only be called in response to a user gesture.');
      });
      const { openRequest, tab } = setup(true, [], refuse);
      tab.gesture = true;
      trackRequestWindow('k1', 4, 40);

      expect(await openRequest('k1').opened).toBe(false);
      expect(refuse).toHaveBeenCalled();
    });

    it('ignores an open message nobody asked for', async () => {
      const { sidePanelOpen } = setup(true);

      handleSidePanelOpenMessage(
        { type: 'ADENA_OPEN_SIDE_PANEL', nonce: 'forged' },
        { tab: { id: 40 } } as chrome.runtime.MessageSender,
      );

      expect(sidePanelOpen).not.toHaveBeenCalled();
    });

    it('does not try to open the panel when side panel mode is off', async () => {
      const { openRequest, tab, tabsSendMessage } = setup(false);
      tab.gesture = true;
      trackRequestWindow('k1', 4, 40);

      expect(await openRequest('k1').opened).toBe(false);
      expect(tabsSendMessage).not.toHaveBeenCalled();
    });
  });

  describe('AI agent approvals', () => {
    const openAgent = (key: string, sendResponse = vi.fn(), windowId?: number) =>
      openApprovalInSidePanel({
        key,
        path: `/approve/wallet/transaction?key=${key}`,
        closeMessage: { key, status: 'failure', type: 'TRANSACTION_REJECTED' },
        cancelMessage: { key, status: 'failure', type: 'UNEXPECTED_ERROR' },
        isResponseSender: sender => (sender.url ?? '').startsWith(ORIGIN),
        sendResponse,
        agent: true,
        windowId,
      }).then(approval => ({ approval, sendResponse }));

    it('opens in the panel of the window the user last focused', async () => {
      const { connectPanel, focusedWindow } = setup(true);
      connectPanel(1);
      const focused = connectPanel(2);
      focusedWindow.id = 2;

      const { approval } = await openAgent('a1');

      expect(approval).not.toBeNull();
      expect(focused.posted).toContainEqual(expect.objectContaining({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'a1' }));
    });

    it('opens only in the panel of the window an extension page asked from', async () => {
      const { connectPanel, focusedWindow } = setup(true);
      connectPanel(1);
      const asking = connectPanel(2);
      focusedWindow.id = 1;

      await openAgent('a1', vi.fn(), 2);
      expect(asking.posted).toContainEqual(expect.objectContaining({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'a1' }));
      expect((await openAgent('a2', vi.fn(), 3)).approval).toBeNull();
    });

    it('accepts the answer only from a side panel, not a tab or popup page', async () => {
      const { connectPanel, onMessage, focusedWindow } = setup(true);
      connectPanel(1);
      focusedWindow.id = 1;
      const { sendResponse } = await openAgent('a1');

      onMessage.emit({ key: 'a1', status: 'success' }, { url: `${ORIGIN}popup.html` } as chrome.runtime.MessageSender);
      onMessage.emit(
        { key: 'a1', status: 'success' },
        { url: `${ORIGIN}sidepanel.html`, tab: { windowId: 1 } } as chrome.runtime.MessageSender,
      );
      expect(sendResponse).not.toHaveBeenCalled();

      onMessage.emit({ key: 'a1', status: 'success' }, { url: `${ORIGIN}sidepanel.html#/approve` } as chrome.runtime.MessageSender);
      expect(sendResponse).toHaveBeenCalledExactlyOnceWith({ key: 'a1', status: 'success' });
    });

    it('compares documentId when the browser reports one for both sides', async () => {
      const { connectPanel, onMessage, focusedWindow } = setup(true);
      connectPanel(1, `${ORIGIN}sidepanel.html`, 'doc-1');
      focusedWindow.id = 1;
      const { sendResponse } = await openAgent('a1');

      onMessage.emit({ key: 'a1', status: 'success' }, { url: `${ORIGIN}sidepanel.html`, documentId: 'other' } as chrome.runtime.MessageSender);
      expect(sendResponse).not.toHaveBeenCalled();

      onMessage.emit({ key: 'a1', status: 'success' }, { url: `${ORIGIN}sidepanel.html`, documentId: 'doc-1' } as chrome.runtime.MessageSender);
      expect(sendResponse).toHaveBeenCalledExactlyOnceWith({ key: 'a1', status: 'success' });
    });

    it('is not replaced or cancelled by dApp requests', async () => {
      const { connectPanel, focusedWindow, open } = setup(true);
      connectPanel(1);
      focusedWindow.id = 1;
      const { sendResponse } = await openAgent('a1');

      trackRequestWindow('k1', 1);
      const dApp = await open('k1');

      expect(sendResponse).not.toHaveBeenCalled();
      expect(dApp.opened).toBe(false);
    });

    it('does not take over a panel that shows another approval', async () => {
      const { connectPanel, focusedWindow, open } = setup(true);
      connectPanel(1);
      focusedWindow.id = 1;
      trackRequestWindow('k1', 1);
      await open('k1');

      expect((await openAgent('a1')).approval).toBeNull();
    });

    it('can be closed by the agent handler on timeout, leaving the screen', async () => {
      const { connectPanel, focusedWindow } = setup(true);
      const panel = connectPanel(1);
      focusedWindow.id = 1;
      const { approval, sendResponse } = await openAgent('a1');

      expect(approval?.isShowing()).toBe(true);
      approval?.close();

      expect(approval?.isShowing()).toBe(false);
      expect(sendResponse).toHaveBeenCalledWith(expect.objectContaining({ type: 'UNEXPECTED_ERROR' }));
      expect(panel.posted).toContainEqual({ type: 'SIDE_PANEL_APPROVAL_FINISHED', key: 'a1' });
    });

    it('rejects like a closed popup when the user closes the panel', async () => {
      const { connectPanel, focusedWindow } = setup(true);
      const panel = connectPanel(1);
      focusedWindow.id = 1;
      const { sendResponse } = await openAgent('a1');

      panel.disconnect();
      await vi.advanceTimersByTimeAsync(APPROVAL_CLOSE_GRACE_MS);

      expect(sendResponse).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'TRANSACTION_REJECTED' }));
    });
  });
});
