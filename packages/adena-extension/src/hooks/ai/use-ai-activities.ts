import { AiActivity, AiActivityOwner, AiActivitySource, deviceActivitySource } from '@common/ai/ai-activity';
import { AI_ACTIVITY_REFRESH } from '@common/ai/ai-transaction-messages';
import { useEffect, useState } from 'react';

/** Undefined until read, null when it could not be. Follows changes from any window. */
export const useAiActivities = (
  account: AiActivityOwner | null,
  source: AiActivitySource = deviceActivitySource,
): AiActivity[] | null | undefined => {
  const { chainId, owner } = account ?? {};
  const [activities, setActivities] = useState<AiActivity[] | null>();

  useEffect(() => {
    if (!chainId || !owner) return;
    let current = 0;
    const load = (): void => {
      const read = ++current;
      source.list({ chainId, owner })
        .catch(() => null)
        .then(value => read === current && setActivities(value));
    };
    const unwatch = source.watch(load);
    load();
    return (): void => {
      current = -1;
      unwatch();
    };
  }, [source, chainId, owner]);

  // The background looks again for results it has not found yet.
  useEffect(() => {
    if (!owner) return;
    chrome.runtime.sendMessage({ type: AI_ACTIVITY_REFRESH }).catch(() => undefined);
  }, [owner]);

  return activities;
};
