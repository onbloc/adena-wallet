import { closeApprovalSurface } from '@common/utils/side-panel-approval';
import { act, renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router';

import { useSidePanelApprovalHost } from './use-side-panel-approval-host';

type Listener = (message: unknown) => void;

const setupChrome = () => {
  const posted: unknown[] = [];
  const hostListeners: Listener[] = [];
  const port = {
    postMessage: vi.fn((message: unknown) => posted.push(message)),
    onMessage: { addListener: (listener: Listener) => hostListeners.push(listener) },
    onDisconnect: { addListener: vi.fn() },
    disconnect: vi.fn(),
  };
  (globalThis as unknown as { chrome: unknown }).chrome = {
    windows: { getCurrent: vi.fn(async () => ({ id: 7 })) },
    runtime: { connect: vi.fn(() => port) },
  };
  const fromHost = (message: unknown): void => act(() => hostListeners.forEach(listener => listener(message)));
  return { posted, fromHost };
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

  it('stays on the approval flow while it moves between its own screens', async () => {
    const { posted, fromHost } = setupChrome();
    const { result } = renderHost();
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    fromHost({ type: 'SIDE_PANEL_OPEN_APPROVAL', key: 'k1', path: '/approve/wallet/transaction' });

    act(() => result.current.navigate('/approve/wallet/login'));

    expect(posted).not.toContainEqual({ type: 'SIDE_PANEL_APPROVAL_CLOSED', key: 'k1' });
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
});
