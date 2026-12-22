import { act, renderHook } from '@testing-library/react-native';
import { AppState, AppStateStatus } from 'react-native';

import { openDappCallback } from '../../../src/deeplink/open-dapp-callback';
import { DappMethod, DappRequest } from '../../../src/domain/dapp';
import { useRelay } from '../../../src/hooks/use-relay';
import { RelayPairingError, RelayRequestHandler } from '../../../src/services/relay.service';
import { useDappRequestStore } from '../../../src/stores/dapp-request.store';
import { SessionStatus, useSessionStore } from '../../../src/stores/session.store';
import { useToastStore } from '../../../src/stores/toast.store';
import { createWrapper } from '../../helpers/query-wrapper';

const REQUEST: DappRequest = {
  requestId: 'r1',
  method: DappMethod.CONNECT,
  callbackUrl: `adena://relay/${'a'.repeat(64)}`,
  callbackOrigin: 'https://gnoswap.io',
  dapp: { name: 'GnoSwap' },
  receivedAt: 0,
};

describe('useRelay', () => {
  let handler: RelayRequestHandler | null = null;
  let sessionsChanged: () => void = () => undefined;
  let appStateListener: (state: AppStateStatus) => void = () => undefined;
  const relayService = {
    isAvailable: jest.fn(() => true),
    start: jest.fn(),
    stop: jest.fn(),
    setRequestHandler: jest.fn((next: RelayRequestHandler | null) => {
      handler = next;
    }),
    handleCallback: jest.fn(async () => true),
    onSessionsChanged: jest.fn((listener: () => void) => {
      sessionsChanged = listener;
      return () => undefined;
    }),
  };
  const notificationService = { sync: jest.fn(async () => undefined) };

  const render = () => {
    const { Wrapper } = createWrapper({ relayService, notificationService });

    return renderHook(() => useRelay(), { wrapper: Wrapper });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    handler = null;
    useSessionStore.setState({ status: SessionStatus.LOCKED });
    useDappRequestStore.setState({ queue: [], active: null, inFlight: false });
    useToastStore.getState().dismiss();
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
      appStateListener = listener as (state: AppStateStatus) => void;
      return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
  });

  afterEach(() => jest.restoreAllMocks());

  it('connects while in front, even locked, and queues relay requests', async () => {
    await render();

    expect(relayService.start).toHaveBeenCalledTimes(1);
    expect(handler?.(REQUEST)).toBe('queued');
    expect(useDappRequestStore.getState().queue).toEqual([REQUEST]);

    await act(async () => appStateListener('inactive'));
    expect(relayService.stop).not.toHaveBeenCalled();
    await act(async () => appStateListener('background'));
    expect(relayService.stop).toHaveBeenCalledTimes(1);
    await act(async () => appStateListener('active'));
    expect(relayService.start).toHaveBeenCalledTimes(2);
  });

  it('sends relay answers and reports when the app cannot be reached', async () => {
    await render();
    const url = `${REQUEST.callbackUrl}#response=x`;

    await act(() => openDappCallback(url));
    expect(relayService.handleCallback).toHaveBeenCalledWith(url);
    expect(useToastStore.getState().toast).toBeNull();

    relayService.handleCallback.mockRejectedValueOnce(new Error('offline'));
    await act(() => openDappCallback(url));
    expect(useToastStore.getState().toast).toMatchObject({ tone: 'error', message: 'Could not reach the app yet. Adena will send the result once the connection is back.' });

    // A failed pairing is not sent later, so the toast does not promise it.
    relayService.handleCallback.mockRejectedValueOnce(new RelayPairingError());
    await act(() => openDappCallback(url));
    expect(useToastStore.getState().toast).toMatchObject({ tone: 'error', message: new RelayPairingError().message });
  });

  it('re-registers push when sessions change', async () => {
    await render();

    sessionsChanged();
    expect(notificationService.sync).toHaveBeenCalledTimes(1);
  });

  it('does nothing without a wallet', async () => {
    useSessionStore.setState({ status: SessionStatus.EMPTY });
    await render();

    expect(relayService.start).not.toHaveBeenCalled();
  });

  it('does nothing without a relay', async () => {
    relayService.isAvailable.mockReturnValue(false);
    await render();
    relayService.isAvailable.mockReturnValue(true);

    expect(relayService.start).not.toHaveBeenCalled();
  });

  it('disconnects and releases its handlers on unmount', async () => {
    const { unmount } = await render();

    await act(async () => unmount());
    await act(() => openDappCallback(`${REQUEST.callbackUrl}#response=x`));

    expect(relayService.stop).toHaveBeenCalled();
    expect(relayService.setRequestHandler).toHaveBeenLastCalledWith(null);
    expect(relayService.handleCallback).not.toHaveBeenCalled();
  });
});
