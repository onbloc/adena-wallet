import { RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

const TOP_GAP = 12;
const END_TOLERANCE = 24;

/**
 * Moves the last question to the top when it is asked and then leaves the scroll
 * position to the user: a long answer grows below instead of running away.
 */
export const usePinnedTurn = (turnCount: number): {
  bodyRef: RefObject<HTMLDivElement | null>;
  lastTurnRef: RefObject<HTMLElement | null>;
  hasMoreBelow: boolean;
  onScroll: () => void;
  scrollToEnd: () => void;
  scrollToEarlier: () => void;
} => {
  const bodyRef = useRef<HTMLDivElement>(null);
  const lastTurnRef = useRef<HTMLElement>(null);
  const [hasMoreBelow, setHasMoreBelow] = useState(false);

  useLayoutEffect(() => {
    const body = bodyRef.current;
    const turn = lastTurnRef.current;
    if (!body || !turn) return;
    body.scrollTop += turn.getBoundingClientRect().top - body.getBoundingClientRect().top - TOP_GAP;
  }, [turnCount]);

  const onScroll = useCallback((): void => {
    const body = bodyRef.current;
    if (body) setHasMoreBelow(body.scrollHeight - body.scrollTop - body.clientHeight > END_TOLERANCE);
  }, []);

  // Every render can have added a part of the answer.
  useEffect(onScroll);

  return {
    bodyRef,
    lastTurnRef,
    hasMoreBelow,
    onScroll,
    scrollToEnd: useCallback(() => {
      const body = bodyRef.current;
      body?.scrollTo({ top: body.scrollHeight, behavior: 'smooth' });
    }, []),
    scrollToEarlier: useCallback(() => {
      const body = bodyRef.current;
      body?.scrollBy({ top: -body.clientHeight * 0.8, behavior: 'smooth' });
    }, []),
  };
};
