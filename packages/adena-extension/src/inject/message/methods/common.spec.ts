import { AGENT_REQUEST_PROTOCOL } from '@inject/agent-host/agent-host-protocol';
import type { InjectionMessage } from '@inject/message/message';

import { createPopup, isPopupResponseSender, removePopups } from './common';

const ORIGIN = 'chrome-extension://adena/';
const POPUP_WINDOW = 7;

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

  it('keeps agent approval popups open', async () => {
    const { remove } = install();
    await createPopup('/approve', request(AGENT_REQUEST_PROTOCOL), request(AGENT_REQUEST_PROTOCOL), vi.fn());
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
