import { act, renderHook, waitFor } from '@testing-library/react';

import { useSidePanelMode } from './use-side-panel-mode';

const mockChrome = (options: { toolbarPopup?: boolean; openFails?: boolean; stored?: boolean } = {}) => {
  const set = vi.fn(async () => undefined);
  const open = vi.fn(async () => {
    if (options.openFails) throw new Error('not opened');
  });
  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: { getURL: (path: string) => `chrome-extension://adena/${path}` },
    extension: { getViews: () => (options.toolbarPopup ? [window] : []) },
    windows: { getCurrent: vi.fn(async () => ({ id: 5 })) },
    sidePanel: { open, setPanelBehavior: vi.fn() },
    storage: { local: { get: vi.fn(async () => ({ ADENA_SIDE_PANEL_MODE: options.stored })), set } },
  };
  return { set, open };
};

const renderReady = async () => {
  const hook = renderHook(() => useSidePanelMode());
  await waitFor(() => expect(chrome.windows.getCurrent).toHaveBeenCalled());
  await act(async () => undefined);
  return hook;
};

describe('useSidePanelMode', () => {
  beforeEach(() => {
    window.close = vi.fn();
  });

  afterEach(() => {
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
    window.history.replaceState(null, '', '/');
  });

  // Chrome closes the toolbar popup as soon as the panel opens, so anything left
  // for after open() resolved would never run.
  it('saves the preference in the same click that opens the panel, then closes the popup', async () => {
    window.history.replaceState(null, '', '/popup.html');
    const { set, open } = mockChrome({ toolbarPopup: true });
    const { result } = await renderReady();

    act(() => result.current.toggle(true));

    expect(open).toHaveBeenCalledWith({ windowId: 5 });
    expect(set).toHaveBeenCalledWith({ ADENA_SIDE_PANEL_MODE: true });
    await waitFor(() => expect(window.close).toHaveBeenCalled());
    expect(result.current.enabled).toBe(true);
  });

  it('undoes the preference and keeps the popup when the panel did not open', async () => {
    window.history.replaceState(null, '', '/popup.html');
    const { set } = mockChrome({ toolbarPopup: true, openFails: true });
    const { result } = await renderReady();

    await act(async () => result.current.toggle(true));

    await waitFor(() => expect(set).toHaveBeenLastCalledWith({ ADENA_SIDE_PANEL_MODE: false }));
    expect(window.close).not.toHaveBeenCalled();
    expect(result.current.enabled).toBe(false);
  });

  it('closes the panel when switching back to the popup from inside it', async () => {
    window.history.replaceState(null, '', '/sidepanel.html');
    const { set } = mockChrome({ stored: true });
    const { result } = await renderReady();

    act(() => result.current.toggle(false));

    await waitFor(() => expect(window.close).toHaveBeenCalled());
    expect(set).toHaveBeenCalledWith({ ADENA_SIDE_PANEL_MODE: false });
  });
});
