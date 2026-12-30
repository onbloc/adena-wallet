import { AiTabHandoff, takeAiTabHandoff } from '@common/ai/ai-tab';
import type { AiAccount } from '@common/provider/ai/ai-context';
import { useEffect } from 'react';
import { useLocation } from 'react-router';

/** Takes over what the page that opened this tab left for it. */
export const useAiTabHandoff = (account: AiAccount | null, apply: (handoff: AiTabHandoff) => void): void => {
  const { pathname } = useLocation();
  useEffect(() => {
    if (!account) return;
    takeAiTabHandoff(account.key, pathname)
      .then(handoff => handoff && apply(handoff))
      .catch(console.warn);
  }, [account?.key]);
};
