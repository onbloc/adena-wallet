import { act, renderHook } from '@testing-library/react-native';

import { useNotificationSync } from '../../../src/hooks/use-notification-sync';
import { PushMessage } from '../../../src/services/notification.service';
import { SessionStatus, useSessionStore } from '../../../src/stores/session.store';
import { useToastStore } from '../../../src/stores/toast.store';
import { createWrapper } from '../../helpers/query-wrapper';

describe('useNotificationSync', () => {
  let deliver: (message: PushMessage) => void = () => undefined;
  const notificationService = {
    sync: jest.fn(async () => undefined),
    onTokenRefresh: jest.fn(() => () => undefined),
    onForegroundMessage: jest.fn((listener: (message: PushMessage) => void) => {
      deliver = listener;
      return () => {
        deliver = () => undefined;
      };
    }),
    onNotificationOpened: jest.fn(() => () => undefined),
    getInitialNotification: jest.fn(async () => null),
  };

  const render = () => {
    const { Wrapper } = createWrapper({ notificationService });

    return renderHook(() => useNotificationSync(false), { wrapper: Wrapper });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    useToastStore.getState().dismiss();
    useSessionStore.setState({ status: SessionStatus.UNLOCKED, revision: 0 });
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
});
