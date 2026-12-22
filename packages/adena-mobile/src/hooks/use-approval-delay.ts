import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { APP_CONFIG } from '../config/app';

export interface ApprovalDelay {
  // The content shown has been up long enough to be approved.
  ready: boolean;
  // The same, read at call time, so a callback from an earlier render cannot skip the delay.
  isReady: () => boolean;
  current: () => string | null;
}

// Holds approval back after new content appears or the app returns, so a tap aimed at what was there before cannot approve it.
// `content` is null while there is nothing to approve yet.
export const useApprovalDelay = (content: string | null): ApprovalDelay => {
  const delay: number = APP_CONFIG.dappApproveDelayMs;
  const [shown, setShown] = useState<string | null>(null);
  const [returns, setReturns] = useState(0);
  const shownRef = useRef<string | null>(null);
  const contentRef = useRef(content);

  contentRef.current = content;

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        shownRef.current = null;
        setShown(null);
        setReturns(count => count + 1);
      }
    });

    return (): void => subscription.remove();
  }, []);

  useEffect(() => {
    if (content === null || delay <= 0) {
      return;
    }

    const timer = setTimeout(() => {
      shownRef.current = content;
      setShown(content);
    }, delay);

    return (): void => {
      clearTimeout(timer);
      shownRef.current = null;
      setShown(null);
    };
  }, [content, delay, returns]);

  return {
    ready: delay <= 0 || (content !== null && shown === content),
    isReady: () => delay <= 0 || contentRef.current === null || shownRef.current === contentRef.current,
    current: () => contentRef.current,
  };
};
