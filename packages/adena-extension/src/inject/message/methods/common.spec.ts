import { AGENT_REQUEST_PROTOCOL, AI_REQUEST_PROTOCOL } from '@inject/agent-host/agent-host-protocol';
import type { InjectionMessage } from '@inject/message/message';

import { createPopup, isPopupResponseSender, removePopups } from './common';

const ORIGIN = 'chrome-extension://adena/';
const POPUP_WINDOW = 7;

// chrome.storage.session: in memory, and it outlives a service worker restart.
const sessionStorage = (
  items: Record<string, unknown> = {},
): { items: Record<string, unknown>; area: Pick<chrome.storage.StorageArea, 'get' | 'set' | 'remove' | 'clear'> } => ({
  items,
  area: {
    get: vi.fn(async (key: string) => (key in items ? { [key]: items[key] } : {})),
    set: vi.fn(async (values: Record<string, unknown>) => {
      Object.assign(items, values);
    }),
    remove: vi.fn(async (key: string) => {
      delete items[key];
    }),
    clear: vi.fn(async () => {
      Object.keys(items).forEach(key => delete items[key]);
    }),
  } as unknown as Pick<chrome.storage.StorageArea, 'get' | 'set' | 'remove' | 'clear'>,
});

const sender = (url: string | undefined, windowId?: number): chrome.runtime.MessageSender =>
  ({ url, tab: windowId === undefined ? undefined : ({ windowId } as chrome.tabs.Tab) }) as chrome.runtime.MessageSender;

describe('isPopupResponseSender', () => {
  it('accepts Adena pages for dApp approvals', () => {
    expect(isPopupResponseSender(sender(`${ORIGIN}popup.html#/x`, 3), ORIGIN, POPUP_WINDOW, false))
      .toBe(true);
  });

  it('refuses content scripts and pages', () => {
    for (const url of ['https://evil.example/', 'chrome-extension://other/popup.html', undefined]) {
      expect(isPopupResponseSender(sender(url, POPUP_WINDOW), ORIGIN, POPUP_WINDOW, false)).toBe(
        false,
      );
    }
    expect(isPopupResponseSender(undefined, ORIGIN, POPUP_WINDOW, false)).toBe(false);
  });

  it('requires the approval window itself for agent approvals', () => {
    const url = `${ORIGIN}popup.html#/approve`;
    expect(isPopupResponseSender(sender(url, POPUP_WINDOW), ORIGIN, POPUP_WINDOW, true)).toBe(true);
    expect(isPopupResponseSender(sender(url, 8), ORIGIN, POPUP_WINDOW, true)).toBe(false);
    expect(isPopupResponseSender(sender(url), ORIGIN, POPUP_WINDOW, true)).toBe(false);
    expect(isPopupResponseSender(sender(url, POPUP_WINDOW), ORIGIN, undefined, true)).toBe(false);
  });
});

describe('removePopups', () => {
  const install = (): { remove: ReturnType<typeof vi.fn> } => {
    let nextId = 10;
    const created: chrome.windows.Window[] = [];
    const remove = vi.fn().mockResolvedValue(undefined);
    const listeners = { addListener: vi.fn(), removeListener: vi.fn() };
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: { getURL: (path: string): string => `${ORIGIN}${path}`, onMessage: listeners },
      storage: { session: sessionStorage().area },
      tabs: { onUpdated: listeners },
      windows: {
        create: (data: chrome.windows.CreateData, callback: (w: chrome.windows.Window) => void): void => {
          const window = {
            id: nextId++,
            type: 'popup',
            tabs: [{ url: data.url as string }],
          } as unknown as chrome.windows.Window;
          created.push(window);
          callback(window);
        },
        getAll: vi.fn(async () => created),
        remove,
        onRemoved: listeners,
      },
    };
    return { remove };
  };

  const request = (protocol: string): InjectionMessage =>
    ({ key: 'k', type: 'DO_CONTRACT', protocol, hostname: 'h', data: {} }) as unknown as InjectionMessage;

  it.each([AGENT_REQUEST_PROTOCOL, AI_REQUEST_PROTOCOL])('keeps %s approval popups open', async (protocol) => {
    const { remove } = install();
    await createPopup('/approve', request(protocol), request(protocol), vi.fn());
    await createPopup('/approve', request('https:'), request('https:'), vi.fn());

    await removePopups();

    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith(11);
  });

  it('keeps an agent popup open after it navigates away from its query', async () => {
    const { remove } = install();
    await createPopup('/approve', request(AGENT_REQUEST_PROTOCOL), request(AGENT_REQUEST_PROTOCOL), vi.fn());
    const [agent] = await chrome.windows.getAll({ populate: true });
    (agent.tabs as chrome.tabs.Tab[])[0].url = 'chrome-extension://adena/popup.html#/approve/ledger-loading';

    await removePopups();

    expect(remove).not.toHaveBeenCalled();
  });

  it('refuses a request whose key carries URL syntax', async () => {
    install();
    const sendResponse = vi.fn();
    const forged = { ...request('https:'), key: 'k&protocol=agent:&#' } as InjectionMessage;

    await createPopup('/approve', forged, forged, sendResponse);

    expect(sendResponse).toHaveBeenCalledWith(expect.objectContaining({ status: 'failure' }));
  });

  it('opens a dApp popup beside an open agent popup', async () => {
    install();
    const create = vi.spyOn(
      (globalThis as unknown as { chrome: typeof chrome }).chrome.windows,
      'create',
    );
    await createPopup('/approve', request(AGENT_REQUEST_PROTOCOL), request(AGENT_REQUEST_PROTOCOL), vi.fn());
    await createPopup('/approve', request('https:'), request('https:'), vi.fn());

    expect(create.mock.calls[0][0]).toMatchObject({ left: 800 });
    expect(create.mock.calls[1][0]).toMatchObject({ left: 400 });
  });
});

describe('popup approval answers', () => {
  type Listener = (...args: unknown[]) => void;

  // Each case is a fresh background: settled windows are remembered per worker,
  // and these cases reuse window ids, which Chrome never does.
  let createPopup: typeof import('./common').createPopup;
  let existsPopups: typeof import('./common').existsPopups;
  let removePopups: typeof import('./common').removePopups;
  let keepSettledResultPopupOf: typeof import('./common').keepSettledResultPopupOf;
  let existsAdenaPopups: typeof import('@inject/agent-host/agent-popup').existsAdenaPopups;
  beforeEach(async () => {
    vi.resetModules();
    ({ createPopup, existsPopups, removePopups, keepSettledResultPopupOf } = await import('./common'));
    ({ existsAdenaPopups } = await import('@inject/agent-host/agent-popup'));
  });

  const install = (): {
    remove: ReturnType<typeof vi.fn>;
    answer: (message: unknown, windowId?: number) => void;
    closeWindow: (windowId: number) => void;
    session: Record<string, unknown>;
  } => {
    const session = sessionStorage();
    const listeners: Record<string, Listener[]> = { message: [], updated: [], removed: [] };
    const on = (name: string): { addListener: (l: Listener) => void; removeListener: (l: Listener) => void } => ({
      addListener: (listener): void => {
        listeners[name].push(listener);
      },
      removeListener: (listener): void => {
        listeners[name] = listeners[name].filter(item => item !== listener);
      },
    });
    const created: chrome.windows.Window[] = [];
    let nextId = POPUP_WINDOW;
    const remove = vi.fn().mockResolvedValue(undefined);
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: { getURL: (path: string): string => `${ORIGIN}${path}`, onMessage: on('message') },
      storage: { session: session.area },
      tabs: { onUpdated: on('updated'), sendMessage: vi.fn().mockResolvedValue(undefined) },
      windows: {
        create: (data: chrome.windows.CreateData, callback: (w: chrome.windows.Window) => void): void => {
          const window = { id: nextId++, type: 'popup', tabs: [{ id: 3, url: data.url }] } as unknown as chrome.windows.Window;
          created.push(window);
          callback(window);
        },
        getAll: vi.fn(async () => created),
        remove,
        onRemoved: on('removed'),
      },
    };
    // The popup page finished loading, so its answer is listened for.
    const loaded = (): void => [...listeners.updated].forEach(listener => listener(3, { status: 'complete' }));
    const answer = (message: unknown, windowId = POPUP_WINDOW): void => {
      loaded();
      [...listeners.message].forEach(listener => listener(message, sender(`${ORIGIN}popup.html`, windowId)));
    };
    const closeWindow = (windowId: number): void => {
      created.splice(created.findIndex(window => window.id === windowId), 1);
      [...listeners.removed].forEach(listener => listener(windowId));
    };
    return { remove, answer, closeWindow, session: session.items };
  };

  const request = { key: 'k1', type: 'DO_CONTRACT', protocol: 'https:', hostname: 'h', data: {} } as unknown as InjectionMessage;

  it('closes the popup once the approval answers', async () => {
    const { remove, answer } = install();
    const sendResponse = vi.fn();
    await createPopup('/approve', request, request, sendResponse);

    answer({ key: 'k1', status: 'success' });

    expect(sendResponse).toHaveBeenCalledExactlyOnceWith({ key: 'k1', status: 'success' });
    expect(remove).toHaveBeenCalledWith(POPUP_WINDOW);
  });

  it('keeps a result screen open after it answered, and passes the dApp the plain answer', async () => {
    const { remove, answer } = install();
    const sendResponse = vi.fn();
    await createPopup('/approve', request, request, sendResponse);

    answer({ key: 'k1', status: 'success', keepApprovalOpen: true });

    expect(sendResponse).toHaveBeenCalledExactlyOnceWith({ key: 'k1', status: 'success' });
    expect(remove).not.toHaveBeenCalled();
  });

  it('leaves a result popup open when the next request clears pending popups', async () => {
    const { remove, answer, closeWindow } = install();
    await createPopup('/approve', request, request, vi.fn());
    answer({ key: 'k1', status: 'success', keepApprovalOpen: true });
    const pending = { ...request, key: 'k2' } as InjectionMessage;
    await createPopup('/approve', pending, pending, vi.fn());

    expect(await existsPopups()).toBe(true);
    await removePopups();

    // Only the popup still waiting for its answer is closed.
    expect(remove.mock.calls).toEqual([[POPUP_WINDOW + 1]]);

    closeWindow(POPUP_WINDOW + 1);
    closeWindow(POPUP_WINDOW);
    expect(await existsPopups()).toBe(false);
  });

  it('leaves a result popup open after the service worker restarts', async () => {
    const { remove, answer } = install();
    await createPopup('/approve', request, request, vi.fn());
    answer({ key: 'k1', status: 'success', keepApprovalOpen: true });
    await existsPopups();

    // A restarted worker loads the module again with empty in-memory state.
    vi.resetModules();
    const restarted = await import('./common');
    const pending = { ...request, key: 'k2' } as InjectionMessage;
    await restarted.createPopup('/approve', pending, pending, vi.fn());
    await restarted.removePopups();

    expect(remove.mock.calls).toEqual([[POPUP_WINDOW + 1]]);
  });

  it('drops a settled result popup that closed while the worker was stopped', async () => {
    const { remove, answer, session } = install();
    await createPopup('/approve', request, request, vi.fn());
    answer({ key: 'k1', status: 'success', keepApprovalOpen: true });
    await existsPopups();
    expect(session.SETTLED_RESULT_POPUPS).toEqual([POPUP_WINDOW]);

    vi.resetModules();
    const restarted = await import('./common');
    // Closed with no worker running, so no removal listener saw it.
    const windows = await chrome.windows.getAll();
    windows.splice(0, windows.length);

    expect(await restarted.existsPopups()).toBe(false);
    await restarted.removePopups();
    expect(remove).not.toHaveBeenCalled();
    expect(session.SETTLED_RESULT_POPUPS).toBeUndefined();
  });

  it('does not let an older window list drop a result that settled meanwhile', async () => {
    const { remove, answer } = install();
    await createPopup('/approve', request, request, vi.fn());

    // The next request's window lookup answers late, with a list from before the second popup.
    const getAll = vi.mocked(chrome.windows.getAll);
    const before = [...(await chrome.windows.getAll())];
    let release: (() => void) | undefined;
    getAll.mockImplementationOnce(
      () => new Promise<chrome.windows.Window[]>((resolve) => {
        release = (): void => resolve(before);
      }),
    );
    const checking = existsPopups();
    await vi.waitFor(() => expect(release).toBeDefined());

    const second = { ...request, key: 'k2' } as InjectionMessage;
    await createPopup('/approve', second, second, vi.fn());
    answer({ key: 'k2', status: 'success', keepApprovalOpen: true }, POPUP_WINDOW + 1);
    release?.();
    await checking;

    await removePopups();
    expect(remove.mock.calls).toEqual([[POPUP_WINDOW]]);
  });

  it('leaves a popup open that a running cleanup already listed and that answered meanwhile', async () => {
    const { remove, answer } = install();
    await createPopup('/approve', request, request, vi.fn());

    const getAll = vi.mocked(chrome.windows.getAll);
    const before = [...(await chrome.windows.getAll())];
    let release: (() => void) | undefined;
    getAll.mockImplementationOnce(
      () => new Promise<chrome.windows.Window[]>((resolve) => {
        release = (): void => resolve(before);
      }),
    );
    const cleaning = removePopups();
    await vi.waitFor(() => expect(release).toBeDefined());

    answer({ key: 'k1', status: 'success', keepApprovalOpen: true });
    release?.();
    await cleaning;

    expect(remove).not.toHaveBeenCalled();
  });

  it('keeps a result popup through auto-lock, which clears everything else in session storage', async () => {
    const { remove, answer, session } = install();
    await createPopup('/approve', request, request, vi.fn());
    answer({ key: 'k1', status: 'success', keepApprovalOpen: true });
    await existsPopups();
    session.ENCRYPTED_KEY = 'secret';

    const { clearSessionStorageKeepingSettledPopups } = await import('@inject/message/settled-result-popups');
    await clearSessionStorageKeepingSettledPopups();
    await existsPopups();
    expect(session).toEqual({ SETTLED_RESULT_POPUPS: [POPUP_WINDOW] });

    // The alarm usually wakes a fresh worker, so only storage remembers the result.
    vi.resetModules();
    const restarted = await import('./common');
    const pending = { ...request, key: 'k2' } as InjectionMessage;
    await restarted.createPopup('/approve', pending, pending, vi.fn());
    await restarted.removePopups();
    expect(remove.mock.calls).toEqual([[POPUP_WINDOW + 1]]);
  });

  it('settles a result popup an extension page opened itself, but not on a web page\'s word', async () => {
    const { remove } = install();
    // Add Session Account opens its approval popup without a dApp request.
    const own = await new Promise<chrome.windows.Window>(resolve =>
      chrome.windows.create({ url: `${ORIGIN}popup.html#/approve/wallet/transaction?key=s1`, type: 'popup' }, window => resolve(window as chrome.windows.Window)),
    );
    const other = await new Promise<chrome.windows.Window>(resolve =>
      chrome.windows.create({ url: `${ORIGIN}popup.html#/approve/wallet/transaction?key=s2`, type: 'popup' }, window => resolve(window as chrome.windows.Window)),
    );
    const flagged = (key: string): unknown => ({ key, status: 'success', keepApprovalOpen: true });

    keepSettledResultPopupOf(flagged('s1'), sender(`${ORIGIN}popup.html#/approve/wallet/transaction?key=s1`, own.id));
    // A content script relaying a page's message carries the page's URL.
    keepSettledResultPopupOf(flagged('s2'), sender('https://dapp.example/', other.id));
    keepSettledResultPopupOf({ key: 's2', status: 'success' }, sender(`${ORIGIN}popup.html`, other.id));

    await expect(existsAdenaPopups()).resolves.toBe(true);
    await removePopups();
    expect(remove.mock.calls).toEqual([[other.id]]);
  });

  describe('auto-lock overlapping a cleanup in a fresh worker', () => {
    // A result settled by an earlier worker: only session storage remembers it.
    const settleThenRestart = async (): Promise<{
      remove: ReturnType<typeof vi.fn>;
      session: Record<string, unknown>;
      restarted: typeof import('./common');
      clearForAutoLock: () => Promise<void>;
    }> => {
      const { remove, answer, session } = install();
      await createPopup('/approve', request, request, vi.fn());
      answer({ key: 'k1', status: 'success', keepApprovalOpen: true });
      await existsPopups();
      session.ENCRYPTED_KEY = 'secret';

      vi.resetModules();
      const restarted = await import('./common');
      const { clearSessionStorageKeepingSettledPopups } = await import('@inject/message/settled-result-popups');
      const pending = { ...request, key: 'k2' } as InjectionMessage;
      await restarted.createPopup('/approve', pending, pending, vi.fn());
      return { remove, session, restarted, clearForAutoLock: clearSessionStorageKeepingSettledPopups };
    };

    it('keeps the result when the lock clears storage while the cleanup waits for its windows', async () => {
      const { remove, session, restarted, clearForAutoLock } = await settleThenRestart();
      const getAll = vi.mocked(chrome.windows.getAll);
      const windows = [...(await chrome.windows.getAll())];
      let release: (() => void) | undefined;
      getAll.mockImplementationOnce(
        () => new Promise<chrome.windows.Window[]>((resolve) => {
          release = (): void => resolve(windows);
        }),
      );
      const cleaning = restarted.removePopups();
      await vi.waitFor(() => expect(release).toBeDefined());

      await clearForAutoLock();
      // Already back in storage while the queue is still held by the cleanup.
      expect(session).toEqual({ SETTLED_RESULT_POPUPS: [POPUP_WINDOW] });
      release?.();
      await cleaning;

      expect(remove.mock.calls).toEqual([[POPUP_WINDOW + 1]]);
      await restarted.existsPopups();
      expect(session).toEqual({ SETTLED_RESULT_POPUPS: [POPUP_WINDOW] });
    });

    it('keeps the result when the cleanup reads the settled list from the emptied storage', async () => {
      const { remove, session, restarted, clearForAutoLock } = await settleThenRestart();
      // The cleanup's read of the settled list answers only after the clear.
      const get = vi.mocked(chrome.storage.session.get);
      const read = get.getMockImplementation() as unknown as (key: string) => Promise<Record<string, unknown>>;
      let release: (() => void) | undefined;
      get.mockImplementationOnce(
        (key: unknown) => new Promise((resolve) => {
          release = (): void => {
            resolve(read(key as string));
          };
        }) as never,
      );
      const cleaning = restarted.removePopups();
      await vi.waitFor(() => expect(release).toBeDefined());

      await clearForAutoLock();
      release?.();
      await cleaning;

      expect(remove.mock.calls).toEqual([[POPUP_WINDOW + 1]]);
      await restarted.existsPopups();
      expect(session).toEqual({ SETTLED_RESULT_POPUPS: [POPUP_WINDOW] });
    });
  });

  it('lets an agent request through past a result popup but not past a pending one', async () => {
    const { answer, closeWindow } = install();
    await createPopup('/approve', request, request, vi.fn());
    await expect(existsAdenaPopups()).resolves.toBe(true);

    answer({ key: 'k1', status: 'success', keepApprovalOpen: true });
    await expect(existsAdenaPopups()).resolves.toBe(false);

    const second = { ...request, key: 'k2' } as InjectionMessage;
    await createPopup('/approve', second, second, vi.fn());
    await expect(existsAdenaPopups()).resolves.toBe(true);

    closeWindow(POPUP_WINDOW + 1);
    await expect(existsAdenaPopups()).resolves.toBe(false);
  });
});
