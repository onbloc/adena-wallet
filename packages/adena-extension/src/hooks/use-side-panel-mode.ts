import { isFirefox, isToolbarPanel } from '@common/utils/browser-utils';
import {
  getSidePanelMode,
  isSidePanelSupported,
  isSidePanelSurface,
  openSidePanel,
  setSidePanelMode,
} from '@common/utils/side-panel';
import { useCallback, useEffect, useRef, useState } from 'react';

export type UseSidePanelModeReturn = {
  supported: boolean;
  enabled: boolean;
  toggle: (enabled: boolean) => void;
};

export const useSidePanelMode = (): UseSidePanelModeReturn => {
  const [enabled, setEnabled] = useState(false);
  // Resolved ahead of the click: sidePanel.open must run inside the user gesture.
  const windowIdRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    getSidePanelMode()
      .then(setEnabled)
      .catch(() => setEnabled(false));
    chrome.windows
      .getCurrent()
      .then((window) => {
        windowIdRef.current = window.id;
      })
      .catch(() => undefined);
  }, []);

  const toggle = useCallback((next: boolean): void => {
    const shouldOpen = next && !isSidePanelSurface();
    // Chrome opens the panel by window id; ignore a click that comes before it is known.
    if (shouldOpen && !isFirefox() && windowIdRef.current === undefined) {
      return;
    }

    if (shouldOpen) {
      // Opening the panel closes this popup at once, so the preference is saved
      // in the same click rather than after the panel opened; undone if it fails.
      const opening = openSidePanel(windowIdRef.current);
      const saving = setSidePanelMode(true);
      setEnabled(true);
      Promise.all([opening, saving])
        .then(() => {
          if (isToolbarPanel()) {
            window.close();
          }
        })
        .catch((error) => {
          console.warn(error);
          setEnabled(false);
          setSidePanelMode(false).catch(console.warn);
        });
      return;
    }

    setEnabled(next);
    setSidePanelMode(next)
      .then(() => {
        // Switching back to the popup from inside the panel closes the panel.
        if (!next && isSidePanelSurface()) {
          window.close();
        }
      })
      .catch(console.warn);
  }, []);

  return { supported: isSidePanelSupported(), enabled, toggle };
};
