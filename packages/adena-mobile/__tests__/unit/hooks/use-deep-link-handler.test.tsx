import { act, renderHook } from '@testing-library/react-native';
import React, { PropsWithChildren } from 'react';
import { Linking, Platform } from 'react-native';

import { AppError, AppErrorCode } from '../../../src/core/errors';
import { isOpenedByBrowser, markOpenedByBrowser } from '../../../src/deeplink/browser-link';
import { AppContainer } from '../../../src/di/container';
import { ContainerProvider } from '../../../src/di/container-provider';
import { useDeepLinkHandler } from '../../../src/hooks/use-deep-link-handler';
import { navigationRef } from '../../../src/navigation/navigation-ref';
import { MAX_QUEUED_DAPP_REQUESTS, useDappRequestStore } from '../../../src/stores/dapp-request.store';
import { SessionStatus, useSessionStore } from '../../../src/stores/session.store';
import { useToastStore } from '../../../src/stores/toast.store';

const link = (id: string) => `adena://request?payload=${id}`;

const PAIRING = 'adena://pair?v=1&key=k&pub=p&expiresAt=1';

describe('useDeepLinkHandler', () => {
  let urlListener: (event: { url: string }) => void;
  const remove = jest.fn();
  const parseRequestUrl = jest.fn((url: string) => ({ requestId: url }));
  const isProcessed = jest.fn((_request: unknown) => false);
  const answerDuplicate = jest.fn((request: { requestId: string }) => `cb://duplicate?${request.requestId}`);
  const reconcile = jest.fn((_request: unknown) => Promise.resolve());
  const isAvailable = jest.fn(() => true);
  const pair = jest.fn();
  const refusePairing = jest.fn(async (_request: unknown) => undefined);
  let initialUrl: string | null;
  let navigate: jest.SpyInstance;

  const setup = (navigationReady = true) => {
    const container = { dappService: { parseRequestUrl, isProcessed, answerDuplicate, reconcile }, relayService: { isAvailable, pair, refusePairing } } as unknown as AppContainer;
    const wrapper = ({ children }: PropsWithChildren) => <ContainerProvider container={container}>{children}</ContainerProvider>;

    return renderHook((ready: boolean) => useDeepLinkHandler(ready), { wrapper, initialProps: navigationReady });
  };

  beforeEach(() => {
    urlListener = undefined as never;
    initialUrl = null;
    remove.mockClear();
    isAvailable.mockReset().mockReturnValue(true);
    pair.mockReset().mockResolvedValue({ requestId: 'paired' });
    markOpenedByBrowser(false);
    parseRequestUrl.mockClear();
    isProcessed.mockReset().mockReturnValue(false);
    jest.spyOn(Linking, 'getInitialURL').mockImplementation(() => Promise.resolve(initialUrl));
    jest.spyOn(Linking, 'addEventListener').mockImplementation((_type, handler) => {
      urlListener = handler as (event: { url: string }) => void;

      return { remove } as never;
    });
    jest.spyOn(navigationRef, 'isReady').mockReturnValue(true);
    navigate = jest.spyOn(navigationRef, 'navigate').mockImplementation(() => undefined);
    useDappRequestStore.setState({ queue: [], active: null, inFlight: false });
    useSessionStore.setState({ status: SessionStatus.UNLOCKED });
    useToastStore.setState({ toast: null });
  });

  afterEach(() => jest.restoreAllMocks());

  it('presents the launch link once unlocked', async () => {
    initialUrl = link('initial');
    await setup();
    await act(async () => undefined);
    expect(useDappRequestStore.getState().active).toEqual({ url: link('initial'), request: { requestId: link('initial') } });
    expect(navigate).toHaveBeenCalledWith('DappRequest');
  });

  it('answers an already handled link with an error instead of prompting again', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);

    isProcessed.mockImplementation(request => (request as { requestId: string }).requestId === link('done'));
    await setup();
    await act(async () => {
      urlListener({ url: link('done') });
      urlListener({ url: link('fresh') });
    });
    expect(reconcile).toHaveBeenCalledWith({ requestId: link('done') });
    expect(openURL).toHaveBeenCalledWith(`cb://duplicate?${link('done')}`);
    expect(useToastStore.getState().toast).toMatchObject({ message: 'This request was already handled.' });
    expect(useDappRequestStore.getState().active?.url).toBe(link('fresh'));
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('ignores empty and non-dApp links', async () => {
    await setup();
    await act(async () => {
      urlListener({ url: '' });
      urlListener({ url: 'https://example.com' });
    });
    expect(useDappRequestStore.getState().queue).toEqual([]);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('queues links while locked and presents them after unlock, one at a time', async () => {
    useSessionStore.setState({ status: SessionStatus.LOCKED });
    await setup();
    await act(async () => {
      urlListener({ url: link('a') });
      urlListener({ url: link('b') });
    });
    expect(useDappRequestStore.getState().queue).toEqual([link('a'), link('b')]);
    expect(navigate).not.toHaveBeenCalled();

    await act(async () => useSessionStore.setState({ status: SessionStatus.UNLOCKED }));
    expect(useDappRequestStore.getState().active?.url).toBe(link('a'));
    expect(useDappRequestStore.getState().queue).toEqual([link('b')]);

    await act(async () => useDappRequestStore.getState().setActive(null));
    expect(useDappRequestStore.getState().active?.url).toBe(link('b'));
    expect(navigate).toHaveBeenCalledTimes(2);
  });

  it('requeues an unanswered request when the wallet locks', async () => {
    await setup();
    await act(async () => urlListener({ url: link('a') }));
    expect(useDappRequestStore.getState().active?.url).toBe(link('a'));
    await act(async () => useSessionStore.setState({ status: SessionStatus.LOCKED }));
    expect(useDappRequestStore.getState()).toMatchObject({ active: null, queue: [link('a')] });
  });

  it('keeps an in-flight request across a lock', async () => {
    await setup();
    await act(async () => urlListener({ url: link('a') }));
    await act(async () => useDappRequestStore.getState().setInFlight(true));
    await act(async () => useSessionStore.setState({ status: SessionStatus.LOCKED }));
    expect(useDappRequestStore.getState().active?.url).toBe(link('a'));
  });

  it('waits for the navigation container', async () => {
    const { rerender } = await setup(false);

    await act(async () => urlListener({ url: link('a') }));
    expect(navigate).not.toHaveBeenCalled();

    (navigationRef.isReady as jest.Mock).mockReturnValue(false);
    await rerender(true);
    expect(navigate).not.toHaveBeenCalled();

    (navigationRef.isReady as jest.Mock).mockReturnValue(true);
    await act(async () => urlListener({ url: link('b') }));
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('toasts when the queue is full', async () => {
    useSessionStore.setState({ status: SessionStatus.LOCKED });
    await setup();
    await act(async () => {
      for (let index = 0; index <= MAX_QUEUED_DAPP_REQUESTS; index++) {
        urlListener({ url: link(String(index)) });
      }
    });
    expect(useDappRequestStore.getState().queue).toHaveLength(MAX_QUEUED_DAPP_REQUESTS);
    expect(useToastStore.getState().toast).toMatchObject({ message: 'Too many pending requests. Try again later.', tone: 'error' });
  });

  it('toasts an invalid link instead of navigating', async () => {
    parseRequestUrl.mockImplementationOnce(() => {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'callback is missing');
    }).mockImplementationOnce(() => {
      throw 'raw';
    });
    await setup();
    await act(async () => urlListener({ url: link('bad') }));
    expect(useToastStore.getState().toast?.message).toBe('callback is missing');
    expect(useDappRequestStore.getState().active).toBeNull();
    await act(async () => urlListener({ url: link('bad2') }));
    expect(useToastStore.getState().toast?.message).toBe('Invalid request link');
    expect(navigate).not.toHaveBeenCalled();
  });

  describe('links of a browser on this phone', () => {
    it('presents the connect request of a pairing link, once per link', async () => {
      initialUrl = PAIRING;
      await setup();
      await act(async () => undefined);
      expect(pair).toHaveBeenCalledWith(PAIRING);
      expect(useDappRequestStore.getState().active).toEqual({ request: { requestId: 'paired' } });
      expect(isOpenedByBrowser()).toBe(true);

      await act(async () => urlListener({ url: PAIRING }));
      expect(pair).toHaveBeenCalledTimes(1);
    });

    it('tells the page when too many requests wait', async () => {
      useSessionStore.setState({ status: SessionStatus.LOCKED });
      useDappRequestStore.setState({ queue: Array.from({ length: MAX_QUEUED_DAPP_REQUESTS }, (_, index) => link(String(index))) });
      await setup();
      await act(async () => urlListener({ url: PAIRING }));
      expect(useToastStore.getState().toast).toMatchObject({ message: 'Too many pending requests. Try again later.' });
      expect(refusePairing).toHaveBeenCalledWith({ requestId: 'paired' });
    });

    it('only comes to the front for an open link', async () => {
      await setup();
      await act(async () => urlListener({ url: 'adena://open' }));
      expect(pair).not.toHaveBeenCalled();
      expect(useDappRequestStore.getState().queue).toEqual([]);
      expect(useToastStore.getState().toast).toBeNull();
      expect(isOpenedByBrowser()).toBe(true);
    });

    it('waits for the wallet to load, and pairs while it is locked', async () => {
      useSessionStore.setState({ status: SessionStatus.BOOTING });
      await setup();
      await act(async () => urlListener({ url: PAIRING }));
      expect(pair).not.toHaveBeenCalled();

      await act(async () => useSessionStore.setState({ status: SessionStatus.LOCKED }));
      expect(pair).toHaveBeenCalledTimes(1);
      expect(navigate).not.toHaveBeenCalled();
    });

    it('explains why it cannot connect', async () => {
      const message = () => useToastStore.getState().toast?.message;

      useSessionStore.setState({ status: SessionStatus.EMPTY });
      await setup();
      await act(async () => urlListener({ url: PAIRING }));
      expect(message()).toBe('Set up your wallet first, then connect again from your browser.');

      await act(async () => useSessionStore.setState({ status: SessionStatus.UNLOCKED }));
      isAvailable.mockReturnValue(false);
      await act(async () => urlListener({ url: PAIRING }));
      expect(message()).toBe('Connecting to web apps is not available yet.');
      expect(pair).not.toHaveBeenCalled();

      isAvailable.mockReturnValue(true);
      pair.mockRejectedValueOnce(new AppError(AppErrorCode.REQUEST_EXPIRED, 'expired'));
      await act(async () => urlListener({ url: PAIRING }));
      expect(message()).toBe('The connection link expired or the app did not respond. Connect again from your browser.');

      // The same link may be tried again after a failure.
      pair.mockRejectedValueOnce(new AppError(AppErrorCode.INVALID_REQUEST, 'bad'));
      await act(async () => urlListener({ url: PAIRING }));
      expect(message()).toBe('This connection link is invalid. Connect again from your browser.');
      expect(pair).toHaveBeenCalledTimes(2);
    });
  });

  describe('on Android', () => {
    beforeEach(() => {
      jest.replaceProperty(Platform, 'OS', 'android');
      (Linking.getInitialURL as jest.Mock).mockClear();
      (Linking.addEventListener as jest.Mock).mockClear();
    });

    it('takes no request from the main activity', async () => {
      useSessionStore.setState({ status: SessionStatus.LOCKED });
      initialUrl = link('initial');
      await setup();
      await act(async () => urlListener?.({ url: link('later') }));
      expect(useDappRequestStore.getState().queue).toEqual([]);
    });

    it('pairs from the main activity', async () => {
      await setup();
      await act(async () => urlListener({ url: PAIRING }));
      expect(pair).toHaveBeenCalledWith(PAIRING);
      expect(navigate).toHaveBeenCalledWith('DappRequest');
    });

    it('still presents a request queued by the QR scanner', async () => {
      await setup();
      await act(async () => {
        useDappRequestStore.getState().enqueue(link('scanned'));
      });
      expect(useDappRequestStore.getState().active?.url).toBe(link('scanned'));
      expect(navigate).toHaveBeenCalledWith('DappRequest');
    });
  });

  it('does nothing when the dequeued link vanished', async () => {
    await setup();
    const dequeue = jest.spyOn(useDappRequestStore.getState(), 'dequeue').mockReturnValue(null);

    await act(async () => useDappRequestStore.setState({ queue: [link('ghost')] }));
    expect(dequeue).toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('unsubscribes on unmount', async () => {
    const { unmount } = await setup();

    await unmount();
    expect(remove).toHaveBeenCalled();
  });
});
