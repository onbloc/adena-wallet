import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import { ActivityList, ActivityListProps } from '../../../../src/components/molecules';

const props = (overrides: Partial<ActivityListProps> = {}): ActivityListProps => ({
  sections: [
    {
      title: 'Today',
      items: [
        { key: 'h1', title: 'Sent', description: 'To g1abc', amountLabel: '-1 GNOT', tone: 'default', failed: false, icon: 'swap' },
        { key: 'h2', title: 'Call', tone: 'muted', failed: true, extraInfo: 'Increment', icon: 'link' },
      ],
    },
  ],
  loading: false,
  loaded: false,
  loadMoreFailed: false,
  retrying: false,
  onRetry: jest.fn(),
  supported: true,
  hasMore: false,
  loadingMore: false,
  onLoadMore: jest.fn(),
  onOpen: jest.fn(),
  ...overrides,
});

describe('ActivityList', () => {
  it('draws the timeline line only when asked', async () => {
    const { rerender } = await render(<ActivityList {...props()} />);

    expect(screen.queryByTestId('activity-timeline')).toBeNull();
    await rerender(<ActivityList {...props({ timeline: true })} />);
    expect(screen.getByTestId('activity-timeline')).toHaveStyle({ borderLeftWidth: 1 });
    expect(screen.getByText('Today')).toBeTruthy();
  });

  it('shows an unsupported notice first', async () => {
    await render(<ActivityList {...props({ supported: false, loading: true, error: 'x' })} />);
    expect(screen.getByText('History is not available')).toBeTruthy();
  });

  it('shows skeletons while loading', async () => {
    await render(<ActivityList {...props({ loading: true })} />);
    expect(screen.getAllByLabelText('Loading')).toHaveLength(3);
  });

  it('shows the error', async () => {
    await render(<ActivityList {...props({ error: 'Network down' })} />);
    expect(screen.getByText('Unable to load activity')).toBeTruthy();
    expect(screen.getByText('Network down')).toBeTruthy();
  });

  it('shows an empty state for no sections', async () => {
    await render(<ActivityList {...props({ sections: [] })} />);
    expect(screen.getByText('No activity yet')).toBeTruthy();
  });

  it('opens rows by key and hides load more without more pages', async () => {
    const list = props();

    await render(<ActivityList {...list} />);
    expect(screen.getByText('Today')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Sent, To g1abc, -1 GNOT' }));
    expect(list.onOpen).toHaveBeenCalledWith('h1');
    expect(screen.queryByText('Load more')).toBeNull();
  });

  it('loads more and shows the loading label', async () => {
    const list = props({ hasMore: true });
    const { rerender } = await render(<ActivityList {...list} />);

    await fireEvent.press(screen.getByRole('button', { name: 'Load more' }));
    expect(list.onLoadMore).toHaveBeenCalledTimes(1);
    await rerender(<ActivityList {...list} loadingMore />);
    expect(screen.getByText('Loading…')).toBeTruthy();
  });

  it('keeps loaded rows above the retry footer, worded for a failed refresh', async () => {
    const list = props({ error: 'Network down', loaded: true, hasMore: true });

    await render(<ActivityList {...list} />);
    expect(screen.getByRole('button', { name: 'Sent, To g1abc, -1 GNOT' })).toBeTruthy();
    expect(screen.getByText('Couldn’t refresh activity.')).toBeTruthy();
    expect(screen.queryByText('Couldn’t load more activity.')).toBeNull();
    expect(screen.queryByText('Unable to load activity')).toBeNull();
    // A failed refresh leaves the next page reachable.
    expect(screen.getByRole('button', { name: 'Load more' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(list.onRetry).toHaveBeenCalledTimes(1);
    expect(list.onLoadMore).not.toHaveBeenCalled();
  });

  it('replaces load more with the retry footer after a failed page, worded for it', async () => {
    const list = props({ error: 'Network down', loaded: true, hasMore: true, loadMoreFailed: true });
    const { rerender } = await render(<ActivityList {...list} />);

    expect(screen.getByText('Couldn’t load more activity.')).toBeTruthy();
    expect(screen.queryByText('Couldn’t refresh activity.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    await rerender(<ActivityList {...list} retrying />);
    expect(screen.getByText('Retrying…')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(list.onRetry).not.toHaveBeenCalled();
    await rerender(<ActivityList {...list} error={undefined} loadMoreFailed={false} />);
    expect(screen.queryByText('Couldn’t load more activity.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Load more' })).toBeTruthy();
  });

  it('keeps the empty state with a retry when a loaded empty list fails to refresh', async () => {
    await render(<ActivityList {...props({ sections: [], error: 'Network down', loaded: true })} />);
    expect(screen.getByText('No activity yet')).toBeTruthy();
    expect(screen.getByText('Couldn’t refresh activity.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });
});
