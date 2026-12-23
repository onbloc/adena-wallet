import { act, renderHook } from '@testing-library/react-native';

import { useNotificationSync } from '../../../src/hooks/use-notification-sync';
import { navigationRef } from '../../../src/navigation/navigation-ref';
import { PushMessage } from '../../../src/services/notification.service';
import { useDappRequestStore } from '../../../src/stores/dapp-request.store';
import { SessionStatus, useSessionStore } from '../../../src/stores/session.store';
import { useToastStore } from '../../../src/stores/toast.store';
import { createWrapper } from '../../helpers/query-wrapper';

describe('useNotificationSync', () => {
  let deliver: (message: PushMessage) => void = () => undefined;
  let open: (message: PushMessage) => void = () => undefined;
  let initial: PushMessage | null = null;
  const notificationService = {
    sync: jest.fn(async () => undefined),
    onTokenRefresh: jest.fn(() => () => undefined),
    onForegroundMessage: jest.fn((listener: (message: PushMessage) => void) => {
      deliver = listener;
      return () => {
        deliver = () => undefined;
      };
    }),
    onNotificationOpened: jest.fn((listener: (message: PushMessage) => void) => {
      open = listener;
      return () => undefined;
    }),
    getInitialNotification: jest.fn(async () => initial),
  };
  const accountService = { findByAddress: jest.fn((): unknown => undefined), getCurrentAccount: jest.fn((): unknown => null), selectAccount: jest.fn() };
  const networkService = { getCurrentNetwork: jest.fn(() => ({ chainId: 'gnoland-1' })) };

  const render = (navigationReady = false) => {
    const { Wrapper } = createWrapper({ notificationService, accountService, networkService });

    return renderHook(() => useNotificationSync(navigationReady), { wrapper: Wrapper });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    initial = null;
    useToastStore.getState().dismiss();
    useSessionStore.setState({ status: SessionStatus.UNLOCKED, revision: 0 });
    useDappRequestStore.setState({ queue: [], active: null, inFlight: false });
    accountService.findByAddress.mockReturnValue(undefined);
    accountService.getCurrentAccount.mockReturnValue(null);
  });

  it('shows a foreground push while unlocked and hides it on lock', async () => {
    await render();

    await act(async () => deliver({ title: 'You received 25 GNOT', body: 'From g1…', data: {} }));
    expect(useToastStore.getState().toast?.message).toBe('You received 25 GNOT\nFrom g1…');

    await act(async () => useSessionStore.setState({ status: SessionStatus.LOCKED }));
    expect(useToastStore.getState().toast).toBeNull();

    await act(async () => deliver({ title: 'You received 1 GNOT', data: {} }));
    expect(useToastStore.getState().toast).toBeNull();
  });

  it('leaves other toasts alone on lock', async () => {
    await render();

    await act(async () => useToastStore.getState().show('Copied'));
    await act(async () => useSessionStore.setState({ status: SessionStatus.LOCKED }));
    expect(useToastStore.getState().toast?.message).toBe('Copied');
  });

  it('opens Activity once for a launch tap that also arrives through the opened listener', async () => {
    const navigate = jest.spyOn(navigationRef, 'navigate').mockImplementation(() => undefined);

    jest.spyOn(navigationRef, 'isReady').mockReturnValue(true);
    initial = { messageId: 'm1', data: { chainId: 'gnoland-1', address: 'g1abc' } };
    await render(true);
    await act(async () => open({ messageId: 'm1', data: { chainId: 'gnoland-1', address: 'g1abc' } }));

    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('Main', { screen: 'Wallet', params: { tab: 'activity' } }, { pop: true });

    await act(async () => open({ messageId: 'm2', data: {} }));
    expect(navigate).toHaveBeenCalledTimes(2);
  });

  it('leaves relay request pushes to the relay: no toast and no Activity', async () => {
    const navigate = jest.spyOn(navigationRef, 'navigate').mockImplementation(() => undefined);
    const relayPush = { title: 'Adena', body: 'A connected app sent a request. Open Adena to review it.', data: { type: 'relay_request' } };

    jest.spyOn(navigationRef, 'isReady').mockReturnValue(true);
    await render(true);
    await act(async () => deliver(relayPush));
    await act(async () => open({ messageId: 'm3', ...relayPush }));

    expect(useToastStore.getState().toast).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('holds a tap made during a dApp request, account switch included, and opens it once the request closes', async () => {
    const navigate = jest.spyOn(navigationRef, 'navigate').mockImplementation(() => undefined);
    const tapped = { id: 'acc-2' };

    accountService.findByAddress.mockReturnValue(tapped as never);
    accountService.getCurrentAccount.mockReturnValue({ id: 'acc-1' } as never);
    jest.spyOn(navigationRef, 'isReady').mockReturnValue(true);
    useDappRequestStore.setState({ active: { request: { requestId: 'r1' } as never } });
    await render(true);
    await act(async () => open({ messageId: 'm4', data: { chainId: 'gnoland-1', address: 'g1abc' } }));

    expect(accountService.selectAccount).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();

    await act(async () => useDappRequestStore.getState().setActive(null));

    expect(accountService.selectAccount).toHaveBeenCalledWith('acc-2');
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('Main', { screen: 'Wallet', params: { tab: 'activity' } }, { pop: true });
  });

  it('keeps a held tap when a relay push is tapped before the dApp request closes', async () => {
    const navigate = jest.spyOn(navigationRef, 'navigate').mockImplementation(() => undefined);

    accountService.findByAddress.mockReturnValue({ id: 'acc-2' } as never);
    accountService.getCurrentAccount.mockReturnValue({ id: 'acc-1' } as never);
    jest.spyOn(navigationRef, 'isReady').mockReturnValue(true);
    useDappRequestStore.setState({ active: { request: { requestId: 'r1' } as never } });
    await render(true);
    await act(async () => open({ messageId: 'm5', data: { chainId: 'gnoland-1', address: 'g1abc' } }));
    await act(async () => open({ messageId: 'm6', title: 'Adena', data: { type: 'relay_request' } }));
    await act(async () => useDappRequestStore.getState().setActive(null));

    expect(accountService.selectAccount).toHaveBeenCalledWith('acc-2');
    expect(navigate).toHaveBeenCalledTimes(1);
  });
});
