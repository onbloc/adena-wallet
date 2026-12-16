import { useQuery } from '@tanstack/react-query';

import { useContainer } from '../di/container-provider';
import { Account } from '../domain/account';
import { Activity, ActivityFilterKind } from '../domain/activity';
import { Network } from '../domain/network';
import { Page } from '../domain/nft';
import { recentRecipients } from '../presenters/activity.presenter';
import { queryKeys } from '../queries/query-keys';

const ALL_ACTIVITY = { kind: ActivityFilterKind.ALL } as const;

// History pages looked through for recipients.
export const RECENT_RECIPIENT_PAGES = 5;

// Latest distinct recipients of the account's successful sends. Its own bounded lookup, so Activity's paging neither
// changes the result nor gets extra pages to refresh.
export const useRecentRecipients = (account: Account | null, network: Network, limit: number, exclude: string[]): string[] => {
  const { activityService } = useContainer();
  const excludeKey = [...exclude].sort().join(',');
  const query = useQuery({
    queryKey: [...queryKeys.activities(network.id, account?.id ?? '', 'recent-recipients'), limit, excludeKey],
    queryFn: async ({ signal }): Promise<string[]> => {
      const pages: Page<Activity>[] = [];
      let cursor: string | null = null;

      while (pages.length < RECENT_RECIPIENT_PAGES && !signal.aborted) {
        let page: Page<Activity>;

        try {
          page = await activityService.getActivities(account as Account, network, ALL_ACTIVITY, cursor);
        }
        catch (error) {
          // A later page failing keeps what the earlier ones found.
          if (pages.length === 0) {
            throw error;
          }

          break;
        }

        pages.push(page);

        if (recentRecipients(pages, limit, exclude).length >= limit || !page.hasNext || !page.cursor) {
          break;
        }

        cursor = page.cursor;
      }

      return recentRecipients(pages, limit, exclude);
    },
    enabled: Boolean(account) && activityService.isSupported(network),
  });

  return query.data ?? [];
};
