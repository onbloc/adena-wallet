import {
  APPROVAL_CLOSE_GRACE_MS,
  cancelSidePanelApprovals,
  hasSidePanelApprovals,
  initSidePanelHost,
  openApprovalInSidePanel,
  resetSidePanelHostForTest,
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

const setup = () => {
  const onConnect = createEvent<[chrome.runtime.Port]>();
  const onMessage = createEvent<[unknown, chrome.runtime.MessageSender]>();
  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: {
      id: 'adena',
      getURL: (path: string) => `${ORIGIN}${path}`,
      onConnect,
      onMessage,
    },
  };
  initSidePanelHost();

  const connectPanel = (windowId: number, url = `${ORIGIN}sidepanel.html#/wallet`) => {
    const portMessage = createEvent<[unknown]>();
    const disconnect = createEvent<[]>();
    const posted: unknown[] = [];
    const port = {
      name: 'adena-side-panel',
      sender: { id: 'adena', url },
      onMessage: portMessage,
      onDisconnect: disconnect,
      postMessage: (message: unknown) => posted.push(message),
    } as unknown as chrome.runtime.Port;
    onConnect.emit(port);
    portMessage.emit({ type: 'SIDE_PANEL_READY', windowId });
    return { posted, send: portMessage.emit, disconnect: disconnect.emit };
  };

  const open = (key: string, sendResponse = vi.fn()) => ({
    opened: openApprovalInSidePanel({
      key,
      path: `/approve/wallet/establish?key=${key}`,
      closeMessage: { key, status: 'failure', type: 'CONNECTION_REJECTED' },
      cancelMessage: { key, status: 'failure', type: 'UNEXPECTED_ERROR' },
      isResponseSender: sender => (sender.url ?? '').startsWith(ORIGIN),
      sendResponse,
    }),
    sendResponse,
  });

  return { connectPanel, open, onMessage };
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

  it('opens the approval in the panel of the request\'s window', () => {
    const { connectPanel, open } = setup();
    const panel = connectPanel(1);
    trackRequestWindow('k1', 1);

    const { opened } = open('k1');

    expect(opened).toBe(true);
    expect(panel.posted).toEqual([
      { type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/establish?key=k1' },
    ]);
    expect(hasSidePanelApprovals()).toBe(true);
  });

  it('falls back to a popup window when that window has no panel', () => {
    const { connectPanel, open } = setup();
    connectPanel(1);
    trackRequestWindow('k1', 2);

    expect(open('k1').opened).toBe(false);
    expect(open('untracked').opened).toBe(false);
  });

  it('ignores ports from other pages', () => {
    const { connectPanel, open } = setup();
    connectPanel(1, `${ORIGIN}popup.html`);
    trackRequestWindow('k1', 1);

    expect(open('k1').opened).toBe(false);
  });

  it('answers the dApp with the page response and leaves the approval screen', () => {
    const { connectPanel, open, onMessage } = setup();
    const panel = connectPanel(1);
    trackRequestWindow('k1', 1);
    const { sendResponse } = open('k1');

    onMessage.emit({ key: 'other' }, { url: `${ORIGIN}sidepanel.html` });
    onMessage.emit({ key: 'k1', status: 'success' }, { url: 'https://evil.example/' });
    expect(sendResponse).not.toHaveBeenCalled();

    onMessage.emit({ key: 'k1', status: 'success' }, { url: `${ORIGIN}sidepanel.html` });

    expect(sendResponse).toHaveBeenCalledExactlyOnceWith({ key: 'k1', status: 'success' });
    expect(panel.posted[panel.posted.length - 1]).toEqual({ type: 'SIDE_PANEL_APPROVAL_FINISHED', key: 'k1' });
    expect(hasSidePanelApprovals()).toBe(false);
  });

  it('rejects when the screen closes without answering', () => {
    const { connectPanel, open } = setup();
    const panel = connectPanel(1);
    trackRequestWindow('k1', 1);
    const { sendResponse } = open('k1');

    panel.send({ type: 'SIDE_PANEL_APPROVAL_CLOSED', key: 'k1' });
    expect(sendResponse).not.toHaveBeenCalled();
    vi.advanceTimersByTime(APPROVAL_CLOSE_GRACE_MS);

    expect(sendResponse).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: 'CONNECTION_REJECTED' }),
    );
  });

  it('keeps an answer that arrives right after the close', () => {
    const { connectPanel, open, onMessage } = setup();
    const panel = connectPanel(1);
    trackRequestWindow('k1', 1);
    const { sendResponse } = open('k1');

    panel.send({ type: 'SIDE_PANEL_APPROVAL_CLOSED', key: 'k1' });
    onMessage.emit({ key: 'k1', status: 'success' }, { url: `${ORIGIN}sidepanel.html` });
    vi.advanceTimersByTime(APPROVAL_CLOSE_GRACE_MS);

    expect(sendResponse).toHaveBeenCalledExactlyOnceWith({ key: 'k1', status: 'success' });
  });

  it('rejects when the panel is closed', () => {
    const { connectPanel, open } = setup();
    const panel = connectPanel(1);
    trackRequestWindow('k1', 1);
    const { sendResponse } = open('k1');

    panel.disconnect();
    vi.advanceTimersByTime(APPROVAL_CLOSE_GRACE_MS);

    expect(sendResponse).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: 'CONNECTION_REJECTED' }),
    );
    trackRequestWindow('k2', 1);
    expect(open('k2').opened).toBe(false);
  });

  it('cancels an open approval like a force-closed popup', () => {
    const { connectPanel, open } = setup();
    connectPanel(1);
    trackRequestWindow('k1', 1);
    const { sendResponse } = open('k1');

    cancelSidePanelApprovals();

    expect(sendResponse).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: 'UNEXPECTED_ERROR' }),
    );
  });

  it('replaces an open approval with a newer one', () => {
    const { connectPanel, open } = setup();
    const panel = connectPanel(1);
    trackRequestWindow('k1', 1);
    const first = open('k1');
    trackRequestWindow('k2', 1);
    open('k2');

    expect(first.sendResponse).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: 'UNEXPECTED_ERROR' }),
    );
    expect(panel.posted[panel.posted.length - 1]).toEqual({
      type: 'SIDE_PANEL_OPEN_APPROVAL',
      key: 'k2',
      path: '/approve/wallet/establish?key=k2',
    });
  });

  it('ignores a close for an approval that was already replaced', () => {
    const { connectPanel, open } = setup();
    const panel = connectPanel(1);
    trackRequestWindow('k1', 1);
    open('k1');
    trackRequestWindow('k2', 1);
    const second = open('k2');

    panel.send({ type: 'SIDE_PANEL_APPROVAL_CLOSED', key: 'k1' });
    vi.advanceTimersByTime(APPROVAL_CLOSE_GRACE_MS);

    expect(second.sendResponse).not.toHaveBeenCalled();
    expect(hasSidePanelApprovals()).toBe(true);
  });

  it('tags the finish notice with its request, so a late one cannot end a newer approval', () => {
    const { connectPanel, open } = setup();
    const panel = connectPanel(1);
    trackRequestWindow('k1', 1);
    open('k1');
    panel.send({ type: 'SIDE_PANEL_APPROVAL_CLOSED', key: 'k1' });
    trackRequestWindow('k2', 1);
    open('k2');

    vi.advanceTimersByTime(APPROVAL_CLOSE_GRACE_MS);

    expect(panel.posted).toContainEqual({ type: 'SIDE_PANEL_APPROVAL_FINISHED', key: 'k1' });
    expect(panel.posted).not.toContainEqual({ type: 'SIDE_PANEL_APPROVAL_FINISHED', key: 'k2' });
  });

  it('ignores heartbeats', () => {
    const { connectPanel, open } = setup();
    const panel = connectPanel(1);
    panel.send({ type: 'SIDE_PANEL_HEARTBEAT' });
    trackRequestWindow('k1', 1);

    expect(open('k1').opened).toBe(true);
  });
});
