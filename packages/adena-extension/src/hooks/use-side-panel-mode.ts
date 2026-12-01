import { isToolbarPanel } from '@common/utils/browser-utils';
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
    const opening = next && !isSidePanelSurface() ? openSidePanel(windowIdRef.current) : null;

    setEnabled(next);
    const saving = setSidePanelMode(next);

    if (!opening) {
      saving.catch(console.warn);
      return;
    }

    // Hand off from the toolbar popup to the panel, as other wallets do.
    Promise.all([opening, saving])
      .then(() => {
        if (isToolbarPanel()) {
          window.close();
        }
      })
      .catch(console.warn);
  }, []);

  return { supported: isSidePanelSupported(), enabled, toggle };
};
