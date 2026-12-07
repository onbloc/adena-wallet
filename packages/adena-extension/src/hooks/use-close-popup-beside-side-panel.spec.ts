import { renderHook, waitFor } from '@testing-library/react';

import { useClosePopupBesideSidePanel } from './use-close-popup-beside-side-panel';

const mockChrome = (options: { toolbarPopup: boolean; panelOpen: boolean }) => {
  const sendMessage = vi.fn(async () => options.panelOpen);
  (globalThis as unknown as { chrome: unknown }).chrome = {
    extension: { getViews: () => (options.toolbarPopup ? [window] : []) },
    windows: { getCurrent: vi.fn(async () => ({ id: 3 })) },
    runtime: { sendMessage },
  };
  return { sendMessage };
};

describe('useClosePopupBesideSidePanel', () => {
  beforeEach(() => {
    window.close = vi.fn();
  });

  afterEach(() => {
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
  });

  it('closes the toolbar popup when its window already shows the side panel', async () => {
    const { sendMessage } = mockChrome({ toolbarPopup: true, panelOpen: true });

    renderHook(() => useClosePopupBesideSidePanel());

    await waitFor(() => expect(window.close).toHaveBeenCalled());
    expect(sendMessage).toHaveBeenCalledWith({ type: 'SIDE_PANEL_OPEN_QUERY', windowId: 3 });
  });

  it('stays open when no panel is open', async () => {
    const { sendMessage } = mockChrome({ toolbarPopup: true, panelOpen: false });

    renderHook(() => useClosePopupBesideSidePanel());

    await waitFor(() => expect(sendMessage).toHaveBeenCalled());
    expect(window.close).not.toHaveBeenCalled();
  });

  it('leaves approval popup windows alone', async () => {
    const { sendMessage } = mockChrome({ toolbarPopup: false, panelOpen: true });

    renderHook(() => useClosePopupBesideSidePanel());

    await Promise.resolve();
    expect(sendMessage).not.toHaveBeenCalled();
    expect(window.close).not.toHaveBeenCalled();
  });
});
