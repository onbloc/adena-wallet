import { renderHook, waitFor } from '@testing-library/react-native';

import { Activity } from '../../../src/domain/activity';
import { Page } from '../../../src/domain/nft';
import { RECENT_RECIPIENT_PAGES, useRecentRecipients } from '../../../src/hooks/use-recent-recipients';
import { queryKeys } from '../../../src/queries/query-keys';
import { ACCOUNT, createWrapper, NETWORK } from '../../helpers/query-wrapper';

const sent = (hash: string, to: string): Activity => ({ hash, type: 'TRANSFER', title: 'Sent', status: 'SUCCESS', direction: 'out', to });
const received = (hash: string): Activity => ({ hash, type: 'TRANSFER', title: 'Received', status: 'SUCCESS', direction: 'in', from: 'g1other', to: 'g1self' });
const call = (hash: string): Activity => ({ hash, type: 'CONTRACT_CALL', title: 'Call', status: 'SUCCESS', direction: 'none' });

const page = (items: Activity[], index: number, last: number): Page<Activity> => ({ items, cursor: index < last ? `c${index + 1}` : null, hasNext: index < last });

// A history of `pages`, served by cursor ("c1", "c2", ...).
const historyOf = (pages: Activity[][]) => jest.fn(async (_account: unknown, _network: unknown, _filter: unknown, cursor?: string | null) => {
  const index = cursor ? Number(cursor.slice(1)) : 0;

  return page(pages[index] ?? [], index, pages.length - 1);
});

type GetActivities = (account: unknown, network: unknown, filter: unknown, cursor?: string | null) => Promise<Page<Activity>>;

const setup = (getActivities: GetActivities, limit = 3, seed?: Page<Activity>[]) => {
  const { Wrapper, client } = createWrapper({ activityService: { isSupported: () => true, getActivities } });

  if (seed) {
    client.setQueryData(queryKeys.activities(NETWORK.id, ACCOUNT.id, 'all'), { pages: seed, pageParams: seed.map((_, index) => (index === 0 ? null : `c${index}`)) });
  }

  return renderHook(() => useRecentRecipients(ACCOUNT, NETWORK, limit, ['g1self']), { wrapper: Wrapper });
};

const cursorsOf = (mock: jest.Mock): (string | null | undefined)[] => mock.mock.calls.map(args => args[3]);

// Lets pending fetches settle, so a request that should not happen has the chance to.
const settle = async (): Promise<void> => {
  for (let index = 0; index < 5; index += 1) {
    await new Promise<void>(resolve => setImmediate(resolve));
  }
};

describe('useRecentRecipients', () => {
  it('reads further pages when the first has no outgoing transfer, and stops once enough are found', async () => {
    const getActivities = historyOf([
      [received('r1'), call('c1')],
      [sent('s1', 'g1a'), sent('s2', 'g1self')],
      [sent('s3', 'g1b'), sent('s4', 'g1a'), sent('s5', 'g1c')],
      [sent('s6', 'g1d')],
    ]);
    const { result } = await setup(getActivities);

    await waitFor(() => expect(result.current).toEqual(['g1a', 'g1b', 'g1c']));
    await settle();
    expect(cursorsOf(getActivities)).toEqual([null, 'c1', 'c2']);
  });

  it('looks through a bounded number of pages and stops at the end of the history', async () => {
    const endless = jest.fn(async (_a: unknown, _n: unknown, _f: unknown, cursor?: string | null) => {
      const index = cursor ? Number(cursor.slice(1)) : 0;

      return { items: [received(`r${index}`)], cursor: `c${index + 1}`, hasNext: true };
    });
    const { result } = await setup(endless);

    await waitFor(() => expect(endless).toHaveBeenCalledTimes(RECENT_RECIPIENT_PAGES));
    await settle();
    expect(endless).toHaveBeenCalledTimes(RECENT_RECIPIENT_PAGES);
    expect(result.current).toEqual([]);

    const short = historyOf([[call('c1')], [sent('s1', 'g1a')]]);
    const second = await setup(short);

    await waitFor(() => expect(second.result.current).toEqual(['g1a']));
    await settle();
    expect(short).toHaveBeenCalledTimes(2);
  });

  it('gives the same recipients whether or not Activity paged further before', async () => {
    const pages = [[call('p0')], [call('p1')], [call('p2')], [call('p3')], [sent('s4', 'g1a')], [sent('s5', 'g1b')], [sent('s6', 'g1c')], [sent('s7', 'g1d')]];
    const fresh = historyOf(pages);
    const { result } = await setup(fresh);

    await waitFor(() => expect(fresh).toHaveBeenCalledTimes(RECENT_RECIPIENT_PAGES));
    await settle();
    expect(result.current).toEqual(['g1a']);

    // Activity already loaded seven pages: recipients past the lookup bound are not used, and no page is added.
    const paged = historyOf(pages);
    const seeded = await setup(paged, 3, pages.slice(0, 7).map((items, index) => page(items, index, pages.length - 1)));

    expect(seeded.result.current).toEqual(['g1a']);
    await settle();
    expect(seeded.result.current).toEqual(['g1a']);
    expect(cursorsOf(paged)).not.toContain('c7');
  });

  it('stops looking after a failed page instead of retrying in a loop', async () => {
    const getActivities = jest.fn(async (_a: unknown, _n: unknown, _f: unknown, cursor?: string | null) => {
      if (cursor) {
        throw new Error('network down');
      }

      return { items: [sent('s1', 'g1a')], cursor: 'c1', hasNext: true };
    });
    const { result } = await setup(getActivities);

    await waitFor(() => expect(getActivities).toHaveBeenCalledTimes(2));
    await settle();
    expect(getActivities).toHaveBeenCalledTimes(2);
    expect(result.current).toEqual(['g1a']);
  });

  it('requests nothing further once unmounted during a page fetch', async () => {
    let releaseSecond: (value: Page<Activity>) => void = () => undefined;
    const getActivities = jest.fn((_a: unknown, _n: unknown, _f: unknown, cursor?: string | null): Promise<Page<Activity>> => {
      if (!cursor) {
        return Promise.resolve({ items: [call('c0')], cursor: 'c1', hasNext: true });
      }

      return cursor === 'c1'
        ? new Promise((resolve) => {
            releaseSecond = resolve;
          })
        : Promise.resolve({ items: [], cursor: null, hasNext: false });
    });
    const { unmount } = await setup(getActivities);

    await waitFor(() => expect(getActivities).toHaveBeenCalledTimes(2));
    await unmount();
    releaseSecond({ items: [call('c1')], cursor: 'c2', hasNext: true });
    await settle();
    expect(getActivities).toHaveBeenCalledTimes(2);
  });
});
