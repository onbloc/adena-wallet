import { getApprovalRoutesKey } from '@common/utils/side-panel';
import {
  beginAnsweringApproval,
  closeApprovalSurface,
  leaveIfApprovalEnded,
} from '@common/utils/side-panel-approval';
import { act, render, renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';

import { RESERVE_TIMEOUT_MS, useSidePanelApprovalHost } from './use-side-panel-approval-host';

type Listener = (message: unknown) => void;

const setupChrome = () => {
  const posted: unknown[] = [];
  const hostListeners: Listener[] = [];
  const disconnectListeners: (() => void)[] = [];
  const port = {
    postMessage: vi.fn((message: unknown) => posted.push(message)),
    onMessage: { addListener: (listener: Listener) => hostListeners.push(listener) },
    onDisconnect: { addListener: (listener: () => void) => disconnectListeners.push(listener) },
    disconnect: vi.fn(),
  };
  (globalThis as unknown as { chrome: unknown }).chrome = {
    windows: { getCurrent: vi.fn(async () => ({ id: 7 })) },
    runtime: { connect: vi.fn(() => port) },
  };
  const fromHost = (message: unknown): void => act(() => hostListeners.forEach(listener => listener(message)));
  // Delivers several port messages before React renders in between.
  const fromHostAtOnce = (...messages: unknown[]): void =>
    act(() => messages.forEach(message => hostListeners.forEach(listener => listener(message))));
  const disconnectPort = (): void => act(() => disconnectListeners.forEach(listener => listener()));
  // Delivers a message inside the caller's act, before React renders.
  const fromHostRaw = (message: unknown): void => hostListeners.forEach(listener => listener(message));
  return { posted, fromHost, fromHostAtOnce, fromHostRaw, disconnectPort };
};

const renderHost = () => {
  const wrapper = ({ children }: { children: React.ReactNode }): React.ReactElement => (
    <MemoryRouter initialEntries={['/wallet']}>{children}</MemoryRouter>
  );
  return renderHook(
    () => {
      useSidePanelApprovalHost(true);
      return { location: useLocation(), navigate: useNavigate() };
    },
    { wrapper },
  );
};

describe('useSidePanelApprovalHost', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/sidepanel.html');
  });

  afterEach(() => {
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
    window.history.replaceState(null, '', '/');
  });

  it('registers its window and opens approvals sent by the background', async () => {
    const { posted, fromHost } = setupChrome();
    const { result } = renderHost();
    await waitFor(() => expect(posted).toContainEqual({ type: 'SIDE_PANEL_READY', windowId: 7 }));

    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/establish?key=k1' });

    expect(result.current.location.pathname).toBe('/approve/wallet/establish');
  });

  it('rejects the approval when the user navigates away from it', async () => {
    const { posted, fromHost } = setupChrome();
    const { result } = renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/network/add' });

    act(() => result.current.navigate('/settings'));

    expect(posted).toContainEqual({ type: 'SIDE_PANEL_APPROVAL_CLOSED', key: 'k1' });
  });

  it('keeps a new approval when a navigation started before it lands after it opened', async () => {
    const { posted, fromHostRaw } = setupChrome();
    const { result } = renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));

    // E.g. a panel opened for the request: its first routing commits after the approval arrives.
    act(() => {
      fromHostRaw({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/establish?key=k1' });
      result.current.navigate('/wallet');
    });

    await waitFor(() => expect(result.current.location.pathname).toBe('/approve/wallet/establish'));
    expect(posted).not.toContainEqual({ type: 'SIDE_PANEL_APPROVAL_CLOSED', key: 'k1' });
  });

  it('rejects a newer approval on the same screen when the user leaves it', async () => {
    const { posted, fromHost } = setupChrome();
    const { result } = renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/establish?key=k1' });
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k2', path: '/approve/wallet/establish?key=k2' });

    act(() => result.current.navigate('/settings'));

    expect(posted).toContainEqual({ type: 'SIDE_PANEL_APPROVAL_CLOSED', key: 'k2' });
  });

  it('stays on the approval flow while it moves between its own screens', async () => {
    const { posted, fromHost } = setupChrome();
    const { result } = renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/transaction' });

    act(() => result.current.navigate('/approve/wallet/login'));

    expect(posted).not.toContainEqual({ type: 'SIDE_PANEL_APPROVAL_CLOSED', key: 'k1' });
  });

  it('stays on a result screen that answered as it showed, and leaves it on close', async () => {
    const { posted, fromHost } = setupChrome();
    const { result } = renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/transaction/result' });

    fromHost({ type: 'SIDE_PANEL_APPROVAL_FINISHED', key: 'k1', keepScreen: true });
    expect(result.current.location.pathname).toBe('/approve/wallet/transaction/result');

    act(() => closeApprovalSurface('k1'));
    expect(result.current.location.pathname).toBe('/wallet');
    expect(posted).not.toContainEqual({ type: 'SIDE_PANEL_APPROVAL_CLOSED', key: 'k1' });
  });

  it('returns to the AI chat an approval interrupted', async () => {
    const { posted, fromHost } = setupChrome();
    const { result } = renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    act(() => result.current.navigate('/ai/chat/t1'));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/transaction' });
    fromHost({ type: 'SIDE_PANEL_APPROVAL_FINISHED', key: 'k1', keepScreen: true });
    act(() => closeApprovalSurface('k1'));
    expect(result.current.location.pathname).toBe('/ai/chat/t1');

    act(() => result.current.navigate('/history'));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k2', path: '/approve/wallet/sign' });
    fromHost({ type: 'SIDE_PANEL_APPROVAL_FINISHED', key: 'k2' });
    expect(result.current.location.pathname).toBe('/wallet');
  });

  it('goes home once the approval is answered, but ignores finish notices of other requests', async () => {
    const { posted, fromHost } = setupChrome();
    const { result } = renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k2', path: '/approve/wallet/sign' });

    fromHost({ type: 'SIDE_PANEL_APPROVAL_FINISHED', key: 'k1' });
    expect(result.current.location.pathname).toBe('/approve/wallet/sign');

    fromHost({ type: 'SIDE_PANEL_APPROVAL_FINISHED', key: 'k2' });
    expect(result.current.location.pathname).toBe('/wallet');
  });

  it('goes home when the approval ends right after it opened, before the screen rendered', async () => {
    const { posted, fromHostAtOnce } = setupChrome();
    const { result } = renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));

    fromHostAtOnce(
      { type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/establish?key=k1' },
      { type: 'SIDE_PANEL_APPROVAL_FINISHED', key: 'k1' },
    );

    expect(result.current.location.pathname).toBe('/wallet');
  });

  it('goes home when an approval on a route without a leading slash ends before it rendered', async () => {
    const { posted, fromHostAtOnce } = setupChrome();
    const { result } = renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));

    fromHostAtOnce(
      { type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: 'approve/wallet/create-multisig-account?key=k1' },
      { type: 'SIDE_PANEL_APPROVAL_FINISHED', key: 'k1' },
    );

    expect(result.current.location.pathname).toBe('/wallet');
  });

  it('opens approvals on a route without a leading slash at the root', async () => {
    const { posted, fromHost } = setupChrome();
    const { result } = renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));

    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: 'approve/wallet/create-multisig-account?key=k1' });

    expect(result.current.location.pathname).toBe('/approve/wallet/create-multisig-account');
  });

  it('keeps an approval that is already carrying out its request when the connection drops', async () => {
    const { posted, fromHost, disconnectPort } = setupChrome();
    const { result } = renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/transaction?key=k1' });

    const reserved = beginAnsweringApproval('k1');
    fromHost({ type: 'SIDE_PANEL_APPROVAL_RESERVED', key: 'k1', accepted: true });
    expect(await reserved).toBe(true);
    disconnectPort();

    expect(result.current.location.pathname).toBe('/approve/wallet/transaction');
  });

  it('proceeds only after the background reserved the shown approval', async () => {
    const { posted, fromHost } = setupChrome();
    renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/transaction?key=k1' });

    const reserved = beginAnsweringApproval('k1');
    expect(posted).toContainEqual({ type: 'SIDE_PANEL_APPROVAL_RESERVE', key: 'k1' });
    fromHost({ type: 'SIDE_PANEL_APPROVAL_RESERVED', key: 'k1', accepted: true });

    expect(await reserved).toBe(true);
  });

  it('lets a repeated reservation share the pending answer instead of ending the approval', async () => {
    const { posted, fromHost } = setupChrome();
    const { result } = renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/network/add?key=k1' });

    const first = beginAnsweringApproval('k1');
    const second = beginAnsweringApproval('k1');
    fromHost({ type: 'SIDE_PANEL_APPROVAL_RESERVED', key: 'k1', accepted: true });

    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(posted.filter(m => (m as { type: string }).type === 'SIDE_PANEL_APPROVAL_RESERVE')).toHaveLength(1);
    expect(posted).not.toContainEqual({ type: 'SIDE_PANEL_APPROVAL_CLOSED', key: 'k1' });
    expect(result.current.location.pathname).toBe('/approve/wallet/network/add');
  });

  it('does not proceed when the background replaced the approval before the panel heard of it', async () => {
    const { posted, fromHost } = setupChrome();
    const { result } = renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/transaction?key=k1' });

    // The panel still shows k1, but the background already gave the panel to a newer request.
    const reserved = beginAnsweringApproval('k1');
    fromHost({ type: 'SIDE_PANEL_APPROVAL_RESERVED', key: 'k1', accepted: false });

    expect(await reserved).toBe(false);
    expect(posted).toContainEqual({ type: 'SIDE_PANEL_APPROVAL_CLOSED', key: 'k1' });
    await waitFor(() => expect(result.current.location.pathname).toBe('/wallet'));
  });

  it('does not proceed when the approval is closed while the reservation is in flight', async () => {
    const { posted, fromHost } = setupChrome();
    renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/establish?key=k1' });

    const reserved = beginAnsweringApproval('k1');
    act(() => closeApprovalSurface('k1'));
    // The background accepted before it saw the close.
    fromHost({ type: 'SIDE_PANEL_APPROVAL_RESERVED', key: 'k1', accepted: true });

    expect(await reserved).toBe(false);
  });

  it('does not proceed when a newer approval opens while the reservation is in flight', async () => {
    const { posted, fromHost } = setupChrome();
    renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/transaction?key=k1' });

    const reserved = beginAnsweringApproval('k1');
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k2', path: '/approve/wallet/transaction?key=k2' });
    fromHost({ type: 'SIDE_PANEL_APPROVAL_RESERVED', key: 'k1', accepted: true });

    expect(await reserved).toBe(false);
  });

  it('does not proceed when the connection drops before the background answers', async () => {
    const { posted, fromHost, disconnectPort } = setupChrome();
    renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/transaction?key=k1' });

    const reserved = beginAnsweringApproval('k1');
    disconnectPort();

    expect(await reserved).toBe(false);
  });

  it('does not proceed when the background never answers', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { posted, fromHost } = setupChrome();
      renderHost();
      await waitFor(() => expect(posted.length).toBeGreaterThan(0));
      fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/transaction?key=k1' });

      const reserved = beginAnsweringApproval('k1');
      await act(async () => {
        vi.advanceTimersByTime(RESERVE_TIMEOUT_MS);
      });

      expect(await reserved).toBe(false);
    }
    finally {
      vi.useRealTimers();
    }
  });

  it('leaves the approval screen when the background connection drops', async () => {
    const { posted, fromHost, disconnectPort } = setupChrome();
    const { result } = renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/establish?key=k1' });

    disconnectPort();

    expect(result.current.location.pathname).toBe('/wallet');
  });

  it('lets only the approval the background still holds act on its request', async () => {
    const { posted, fromHost } = setupChrome();
    renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/establish?key=k1' });

    expect(leaveIfApprovalEnded('k1')).toBe(false);

    fromHost({ type: 'SIDE_PANEL_APPROVAL_FINISHED', key: 'k1' });
    expect(leaveIfApprovalEnded('k1')).toBe(true);
  });

  it('does not pull the user back home after the page moved on by itself', async () => {
    const { posted, fromHost } = setupChrome();
    const { result } = renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/transaction' });

    act(() => result.current.navigate('/history'));
    fromHost({ type: 'SIDE_PANEL_APPROVAL_FINISHED', key: 'k1' });

    expect(result.current.location.pathname).toBe('/history');
  });

  it('closeApprovalSurface leaves the screen and tells the background', async () => {
    const { posted, fromHost } = setupChrome();
    const { result } = renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/sign' });

    act(() => closeApprovalSurface());

    expect(posted).toContainEqual({ type: 'SIDE_PANEL_APPROVAL_CLOSED', key: 'k1' });
    expect(result.current.location.pathname).toBe('/wallet');
  });
  it('closeApprovalSurface with the active key leaves the screen and tells the background', async () => {
    const { posted, fromHost } = setupChrome();
    const { result } = renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/sign' });

    act(() => closeApprovalSurface('k1'));

    expect(posted).toContainEqual({ type: 'SIDE_PANEL_APPROVAL_CLOSED', key: 'k1' });
    expect(result.current.location.pathname).toBe('/wallet');
  });

  it('ignores a deferred completion of an approval that a newer request replaced', async () => {
    const { posted, fromHost } = setupChrome();
    const { result } = renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/transaction?key=k1' });

    // k1 is still waiting on e.g. a Ledger when k2 replaces it.
    let finishLedger: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => {
      finishLedger = resolve;
    }).then(() => closeApprovalSurface('k1'));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k2', path: '/approve/wallet/sign?key=k2' });

    await act(async () => {
      finishLedger();
      await pending;
    });

    expect(posted).not.toContainEqual({ type: 'SIDE_PANEL_APPROVAL_CLOSED', key: 'k2' });
    expect(result.current.location.pathname).toBe('/approve/wallet/sign');
  });

  it('ignores a late close for an approval that was already left', async () => {
    const { posted, fromHost } = setupChrome();
    const { result } = renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/transaction' });
    act(() => result.current.navigate('/history'));

    act(() => closeApprovalSurface('k1'));

    expect(result.current.location.pathname).toBe('/history');
    expect(posted.filter(m => (m as { type?: string }).type === 'SIDE_PANEL_APPROVAL_CLOSED')).toHaveLength(1);
  });
  it('remounts the approval screen when a newer request opens on the same route', async () => {
    const { posted, fromHost } = setupChrome();
    const mounts: string[] = [];
    const unmounts: string[] = [];
    const Probe = (): null => {
      const { search } = useLocation();
      React.useEffect(() => {
        mounts.push(search);
        return (): void => {
          unmounts.push(search);
        };
      }, []);
      return null;
    };
    const Host = (): React.ReactElement => {
      useSidePanelApprovalHost(true);
      const { pathname, search } = useLocation();
      return (
        <Routes key={getApprovalRoutesKey(pathname, search)}>
          <Route path='/wallet' element={null} />
          <Route path='/approve/wallet/transaction' element={<Probe />} />
        </Routes>
      );
    };
    render(
      <MemoryRouter initialEntries={['/wallet']}>
        <Host />
      </MemoryRouter>,
    );
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));

    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/transaction?key=k1' });
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k2', path: '/approve/wallet/transaction?key=k2' });

    expect(mounts).toEqual(['?key=k1', '?key=k2']);
    expect(unmounts).toEqual(['?key=k1']);
  });

  // A fresh panel routes a locked wallet to /login once it knows the lock
  // state; an approval opened before that would be overwritten and rejected.
  it('registers only once the app has finished its first routing, and stays registered', async () => {
    const { posted } = setupChrome();
    const wrapper = ({ children }: { children: React.ReactNode }): React.ReactElement => (
      <MemoryRouter initialEntries={['/wallet']}>{children}</MemoryRouter>
    );
    const { rerender } = renderHook(({ ready }) => useSidePanelApprovalHost(true, ready), {
      wrapper,
      initialProps: { ready: false },
    });

    await act(async () => undefined);
    expect(chrome.runtime.connect).not.toHaveBeenCalled();

    rerender({ ready: true });
    await waitFor(() => expect(posted).toContainEqual({ type: 'SIDE_PANEL_READY', windowId: 7 }));

    rerender({ ready: false });
    await act(async () => undefined);
    expect(chrome.runtime.connect).toHaveBeenCalledTimes(1);
  });

  // A fresh panel starts on the start route, which redirects; an approval
  // opened before that redirect lands would be overwritten by it.
  it('registers only once the start route has redirected', async () => {
    const { posted } = setupChrome();
    const wrapper = ({ children }: { children: React.ReactNode }): React.ReactElement => (
      <MemoryRouter initialEntries={['/']}>{children}</MemoryRouter>
    );
    const { result } = renderHook(
      () => {
        useSidePanelApprovalHost(true);
        return useNavigate();
      },
      { wrapper },
    );

    await act(async () => undefined);
    expect(chrome.runtime.connect).not.toHaveBeenCalled();

    act(() => result.current('/wallet', { replace: true }));
    await waitFor(() => expect(posted).toContainEqual({ type: 'SIDE_PANEL_READY', windowId: 7 }));
  });

  it('keeps an approval that arrives as soon as a fresh panel registers', async () => {
    const { posted, fromHost } = setupChrome();
    const renderedPaths: string[] = [];
    const pathsAtConnect: (string | undefined)[] = [];
    const { connect } = chrome.runtime;
    chrome.runtime.connect = vi.fn((...args: Parameters<typeof connect>) => {
      pathsAtConnect.push(renderedPaths[renderedPaths.length - 1]);
      return connect(...args);
    }) as typeof connect;
    const wrapper = ({ children }: { children: React.ReactNode }): React.ReactElement => (
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path='/' element={<Navigate replace to='/wallet' />} />
          <Route path='*' element={null} />
        </Routes>
        {children}
      </MemoryRouter>
    );
    const { result } = renderHook(
      () => {
        useSidePanelApprovalHost(true);
        const location = useLocation();
        renderedPaths.push(location.pathname);
        return location;
      },
      { wrapper },
    );

    await waitFor(() => expect(posted).toContainEqual({ type: 'SIDE_PANEL_READY', windowId: 7 }));
    expect(pathsAtConnect).toEqual(['/wallet']);

    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/establish?key=k1' });
    await waitFor(() => expect(result.current.pathname).toBe('/approve/wallet/establish'));
    await act(async () => undefined);
    expect(result.current.pathname).toBe('/approve/wallet/establish');
    expect(posted).not.toContainEqual({ type: 'SIDE_PANEL_APPROVAL_CLOSED', key: 'k1' });
  });
});
