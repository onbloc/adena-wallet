import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

import { ActivityScreen } from '../../../src/containers/main/activity-screen';
import { Activity } from '../../../src/domain/activity';
import { DEFAULT_NETWORK_ID } from '../../../src/resources';
import { useSessionStore } from '../../../src/stores/session.store';
import { renderScreen, resetStores, setupWallet } from '../../helpers/render-screen';

jest.setTimeout(20_000);

const activity = (hash: string, title: string): Activity => ({
  hash,
  type: 'CONTRACT_CALL',
  typeName: 'Contract call',
  title,
  status: 'SUCCESS',
  direction: 'none',
  timestamp: '2026-11-20T10:00:00Z',
});

describe('ActivityScreen', () => {
  beforeEach(() => {
    resetStores();
    jest.restoreAllMocks();
  });

  it('pages through history, opens an item and refreshes', async () => {
    const { env } = await setupWallet();
    const first = activity('h1', 'Swap');
    const second = activity('h2', 'Stake');
    const getActivities = jest.spyOn(env.container.activityService, 'getActivities')
      .mockImplementation(async (_account, _network, _filter, cursor) => (cursor
        ? { items: [second], cursor: null, hasNext: false }
        : { items: [first], cursor: 'c1', hasNext: true }));

    jest.spyOn(env.container.tokenService, 'getTokenList').mockResolvedValue([]);
    const { navigation } = await renderScreen(ActivityScreen, { env });

    await fireEvent.press(await screen.findByRole('button', { name: /^Swap/ }));
    expect(navigation.navigate).toHaveBeenCalledWith('ActivityDetail', { activity: first, networkId: DEFAULT_NETWORK_ID });

    await fireEvent.press(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByRole('button', { name: /^Stake/ })).toBeTruthy();
    expect(getActivities).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), { kind: 'all' }, 'c1');

    const calls = getActivities.mock.calls.length;
    const [scroll] = screen.root!.queryAll(node => typeof node.props.refreshControl?.props?.onRefresh === 'function');

    await act(async () => {
      scroll.props.refreshControl.props.onRefresh();
    });
    await waitFor(() => expect(getActivities.mock.calls.length).toBeGreaterThan(calls));
  });

  it('keeps the loaded rows when load more fails and retries the next page', async () => {
    const { env } = await setupWallet();
    let online = false;
    const getActivities = jest.spyOn(env.container.activityService, 'getActivities').mockImplementation(async (_account, _network, _filter, cursor) => {
      if (!cursor) {
        return { items: [activity('h1', 'Swap')], cursor: 'c1', hasNext: true };
      }

      if (!online) {
        throw new Error('offline');
      }

      return { items: [activity('h2', 'Stake')], cursor: null, hasNext: false };
    });

    jest.spyOn(env.container.tokenService, 'getTokenList').mockResolvedValue([]);
    await renderScreen(ActivityScreen, { env });
    await fireEvent.press(await screen.findByRole('button', { name: 'Load more' }));

    expect(await screen.findByText('Couldn’t load more activity.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Swap/ })).toBeTruthy();
    expect(screen.queryByText('Unable to load activity')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();

    online = true;
    await fireEvent.press(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('button', { name: /^Stake/ })).toBeTruthy();
    expect(getActivities).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), { kind: 'all' }, 'c1');
    expect(screen.queryByText('Couldn’t load more activity.')).toBeNull();
  });

  it('keeps the loaded rows when a refresh fails and retries the refresh', async () => {
    const { env } = await setupWallet();
    let online = true;
    const getActivities = jest.spyOn(env.container.activityService, 'getActivities').mockImplementation(async () => {
      if (!online) {
        throw new Error('offline');
      }

      return { items: [activity('h1', 'Swap')], cursor: 'c1', hasNext: true };
    });

    jest.spyOn(env.container.tokenService, 'getTokenList').mockResolvedValue([]);
    await renderScreen(ActivityScreen, { env });
    await screen.findByRole('button', { name: /^Swap/ });
    const [scroll] = screen.root!.queryAll(node => typeof node.props.refreshControl?.props?.onRefresh === 'function');

    online = false;
    await act(async () => {
      scroll.props.refreshControl.props.onRefresh();
    });

    expect(await screen.findByText('Couldn’t refresh activity.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Swap/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Load more' })).toBeTruthy();

    // A retry that fails again keeps the rows and the footer.
    const failedCalls = getActivities.mock.calls.length;

    await fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(getActivities.mock.calls.length).toBeGreaterThan(failedCalls));
    expect(await screen.findByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Swap/ })).toBeTruthy();

    online = true;
    await fireEvent.press(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(screen.queryByText('Couldn’t refresh activity.')).toBeNull());
    expect(getActivities).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), { kind: 'all' }, null);
    expect(screen.getByRole('button', { name: /^Swap/ })).toBeTruthy();
  });

  it('keeps retrying the next page across a background poll that fails or succeeds without loading it', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });

    try {
      const { env } = await setupWallet();
      let nextPageOk = false;
      let pollOk = false;
      let firstPageCalls = 0;
      const getActivities = jest.spyOn(env.container.activityService, 'getActivities').mockImplementation(async (_account, _network, _filter, cursor) => {
        if (!cursor) {
          firstPageCalls += 1;

          // The mount's own first page always succeeds; only the later 15s poll can fail.
          if (firstPageCalls > 1 && !pollOk) {
            throw new Error('poll offline');
          }

          return { items: [activity('h1', 'Swap')], cursor: 'c1', hasNext: true };
        }

        if (!nextPageOk) {
          throw new Error('offline');
        }

        return { items: [activity('h2', 'Stake')], cursor: null, hasNext: false };
      });

      jest.spyOn(env.container.tokenService, 'getTokenList').mockResolvedValue([]);
      await act(async () => {
        await renderScreen(ActivityScreen, { env });
      });
      await fireEvent.press(await screen.findByRole('button', { name: 'Load more' }));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });

      expect(await screen.findByText('Couldn’t load more activity.')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();

      // The 15s poll re-fetches the first page (not the failed next page) and fails too.
      const beforePoll = getActivities.mock.calls.length;

      await act(async () => {
        await jest.advanceTimersByTimeAsync(15_000);
      });
      await waitFor(() => expect(getActivities.mock.calls.length).toBeGreaterThan(beforePoll));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(100);
      });

      // Retry still targets the next page, and Load more stays hidden.
      expect(screen.getByText('Couldn’t load more activity.')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
      await fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(getActivities).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), { kind: 'all' }, 'c1');
      expect(screen.getByText('Couldn’t load more activity.')).toBeTruthy();

      // The next poll succeeds too, but it only re-fetches the first page: the footer and the
      // hidden Load more stay, because the next page itself never loaded.
      pollOk = true;
      await act(async () => {
        await jest.advanceTimersByTimeAsync(15_000);
      });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(100);
      });
      expect(screen.getByText('Couldn’t load more activity.')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();

      // Only retrying the next page itself clears it.
      nextPageOk = true;
      await fireEvent.press(screen.getByRole('button', { name: 'Retry' }));

      expect(await screen.findByRole('button', { name: /^Stake/ })).toBeTruthy();
      expect(screen.queryByText('Couldn’t load more activity.')).toBeNull();
    }
    finally {
      jest.useRealTimers();
    }
  });

  it('forgets a failed next page when the network switches', async () => {
    const { env } = await setupWallet();

    jest.spyOn(env.container.activityService, 'getActivities').mockImplementation(async (_account, _network, _filter, cursor) => (cursor
      ? Promise.reject(new Error('offline'))
      : { items: [activity('h1', 'Swap')], cursor: 'c1', hasNext: true }));
    jest.spyOn(env.container.tokenService, 'getTokenList').mockResolvedValue([]);
    await renderScreen(ActivityScreen, { env });
    await fireEvent.press(await screen.findByRole('button', { name: 'Load more' }));

    expect(await screen.findByText('Couldn’t load more activity.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();

    await act(async () => {
      env.container.networkService.selectNetwork('onyx-1');
      useSessionStore.getState().bumpRevision();
    });

    await waitFor(() => expect(screen.queryByText('Couldn’t load more activity.')).toBeNull());
    expect(await screen.findByRole('button', { name: 'Load more' })).toBeTruthy();
  });
});
