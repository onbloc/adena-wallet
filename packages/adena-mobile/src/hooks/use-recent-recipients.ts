import { useEffect, useMemo } from 'react';

import { Account } from '../domain/account';
import { ActivityFilterKind } from '../domain/activity';
import { Network } from '../domain/network';
import { recentRecipients } from '../presenters/activity.presenter';
import { useActivitiesQuery } from '../queries/activity.queries';

const ALL_ACTIVITY = { kind: ActivityFilterKind.ALL } as const;

// History pages looked through for recipients; pages Activity loaded beyond this are ignored, so the result does not depend on them.
export const RECENT_RECIPIENT_PAGES = 5;

// Latest distinct recipients of the account's successful sends, reading further history pages (shared with Activity)
// until `limit` are found or the lookup bound is reached.
export const useRecentRecipients = (account: Account | null, network: Network, limit: number, exclude: string[]): string[] => {
  const history = useActivitiesQuery(account, network, ALL_ACTIVITY);
  const pages = history.data?.pages;
  const excludeKey = exclude.join('\n');
  const recipients = useMemo(
    () => recentRecipients(pages?.slice(0, RECENT_RECIPIENT_PAGES), limit, excludeKey ? excludeKey.split('\n') : []),
    [pages, limit, excludeKey],
  );
  const loadedPages = pages?.length ?? 0;
  // Idle (not fetching or paused) and not failed, so an error or an offline wait never turns into a request loop.
  const lookFurther = recipients.length < limit && loadedPages > 0 && loadedPages < RECENT_RECIPIENT_PAGES
    && history.hasNextPage && history.fetchStatus === 'idle' && !history.isError;
  const { fetchNextPage } = history;

  useEffect(() => {
    if (lookFurther) {
      void fetchNextPage({ cancelRefetch: false });
    }
  }, [lookFurther, loadedPages, fetchNextPage]);

  return recipients;
};
