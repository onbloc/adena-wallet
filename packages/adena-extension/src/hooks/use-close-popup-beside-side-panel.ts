import { isToolbarPanel } from '@common/utils/browser-utils';
import { SIDE_PANEL_OPEN_QUERY, SidePanelOpenQuery } from '@common/utils/side-panel';
import { useEffect } from 'react';

/** The toolbar popup steps aside when this window already shows the wallet in its side panel. */
export const useClosePopupBesideSidePanel = (): void => {
  useEffect(() => {
    if (!isToolbarPanel()) {
      return;
    }
    chrome.windows
      .getCurrent()
      .then(async ({ id: windowId }) => {
        if (windowId === undefined) {
          return;
        }
        const query: SidePanelOpenQuery = { type: SIDE_PANEL_OPEN_QUERY, windowId };
        if ((await chrome.runtime.sendMessage(query)) === true) {
          window.close();
        }
      })
      .catch(() => undefined);
  }, []);
};
