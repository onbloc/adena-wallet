import { RefObject, useCallback, useEffect, useMemo, useRef } from 'react';
import { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent, ScrollViewInstance, TextInput } from 'react-native';

// Room kept between the focused field and the edge of the visible area.
const MARGIN = 16;

export interface KeepFocusedInputVisible {
  onFocusCapture: () => void;
  onLayout: (event: LayoutChangeEvent) => void;
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
}

// iOS only scrolls a field into view when the keyboard first appears, not when focus moves to the next field
// (e.g. via the return key) or the footer shrinks the visible area, so a lower field could stay under the footer.
export const useKeepFocusedInputVisible = (scrollRef: RefObject<ScrollViewInstance | null>): KeepFocusedInputVisible => {
  const offsetRef = useRef(0);
  const heightRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  const reveal = useCallback((): void => {
    const scrollView = scrollRef.current;
    const input = TextInput.State.currentlyFocusedInput();
    const content = scrollView?.getInnerViewRef();

    if (!scrollView || !input || !content || heightRef.current === 0) {
      return;
    }

    // Fails for a field outside this scroll view, which is then left alone.
    input.measureLayout(content, (_left, top, _width, fieldHeight) => {
      const visibleTop = offsetRef.current;
      const visibleBottom = visibleTop + heightRef.current;

      if (top + fieldHeight + MARGIN > visibleBottom) {
        scrollView.scrollTo({ y: top + fieldHeight + MARGIN - heightRef.current, animated: true });
      }
      else if (top - MARGIN < visibleTop) {
        scrollView.scrollTo({ y: Math.max(0, top - MARGIN), animated: true });
      }
    }, () => undefined);
  }, [scrollRef]);

  // The focused input is only recorded once its own focus handler has run, after this capture phase.
  const revealSoon = useCallback((): void => {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(reveal, 0);
  }, [reveal]);

  useEffect(() => (): void => clearTimeout(timerRef.current), []);

  return useMemo(() => ({
    onFocusCapture: revealSoon,
    onLayout: (event: LayoutChangeEvent): void => {
      heightRef.current = event.nativeEvent.layout.height;
      revealSoon();
    },
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>): void => {
      offsetRef.current = event.nativeEvent.contentOffset.y;
    },
  }), [revealSoon]);
};
