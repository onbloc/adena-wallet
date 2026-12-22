import React, { ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { Dialog, SHEET_EXIT_MS } from '../components/molecules';
import NativeAdenaScreenshot from '../native/NativeAdenaScreenshot';
import { isOnTop, OnTopNavigation } from './use-when-on-top';

export interface ScreenshotWarning {
  // The dialog; the screen renders it.
  warning: ReactElement | null;
  // Runs a step that leaves the screen now, or after a pending warning is acknowledged.
  afterWarning: (step: () => void) => void;
}

// Warns after a screenshot of a screen holding a secret in clear (iOS only; release Android blocks screenshots).
// `shown`: the secret is on screen now.
export const useScreenshotWarning = (navigation: OnTopNavigation, routeKey: string, shown: boolean): ScreenshotWarning => {
  const [taken, setTaken] = useState(false);
  const [focused, setFocused] = useState(true);
  const takenRef = useRef(false);
  const stepRef = useRef<(() => void) | null>(null);
  const shownRef = useRef(shown);

  shownRef.current = shown;

  const mark = useCallback((value: boolean): void => {
    takenRef.current = value;
    setTaken(value);
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'ios') {
      return undefined;
    }

    const screenshot = NativeAdenaScreenshot?.onScreenshot(() => {
      // Its own sheet over the screen leaves the secret visible behind it.
      if (shownRef.current && isOnTop(navigation, routeKey, false)) {
        mark(true);
      }
    });
    // The dialog waits for a covering sheet to close, and is dropped once the screen is left, unless a step waits on it.
    let covered = false;
    let sheetExit: ReturnType<typeof setTimeout> | undefined;
    const unsubscribeFocus = navigation.addListener('focus', () => {
      // iOS refuses a Modal while the sheet is still leaving, and the sheet does not report its end.
      sheetExit = setTimeout(() => setFocused(true), covered ? SHEET_EXIT_MS : 0);
    });
    const unsubscribeBlur = navigation.addListener('blur', () => {
      clearTimeout(sheetExit);
      covered = isOnTop(navigation, routeKey, false) || stepRef.current !== null;
      setFocused(false);

      if (!covered) {
        mark(false);
      }
    });

    return (): void => {
      clearTimeout(sheetExit);
      stepRef.current = null;
      screenshot?.remove();
      unsubscribeFocus();
      unsubscribeBlur();
    };
  }, [navigation, routeKey, mark]);

  const acknowledge = (): void => {
    const step = stepRef.current;

    stepRef.current = null;
    mark(false);
    step?.();
  };

  const afterWarning = useCallback((step: () => void): void => {
    if (takenRef.current) {
      stepRef.current = step;
    }
    else {
      step();
    }
  }, []);

  const warning = Platform.OS !== 'ios'
    ? null
    : (
        <Dialog
          visible={taken && focused}
          title='Screenshot taken'
          description='Anyone with this screenshot can take your funds. Delete it from Photos, and from iCloud Photos if it syncs.'
          confirmLabel='OK'
          hideCancel
          onConfirm={acknowledge}
          onCancel={acknowledge}
        />
      );

  return { warning, afterWarning };
};
