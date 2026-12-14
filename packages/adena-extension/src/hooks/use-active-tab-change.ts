import { useEffect, useState } from 'react';

/**
 * A counter that bumps whenever the page beside the side panel may have
 * changed: another tab is activated, the active tab navigates, or the panel
 * regains focus (e.g. after a connection was approved in a popup window).
 * The toolbar popup closes on all of these, so it never needs it.
 */
export const useActiveTabChange = (enabled: boolean): number => {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const bump = (): void => setTick(value => value + 1);
    const onUpdated = (_tabId: number, changeInfo: chrome.tabs.OnUpdatedInfo, tab: chrome.tabs.Tab): void => {
      if (tab.active && (changeInfo.url || changeInfo.status === 'complete')) {
        bump();
      }
    };

    chrome.tabs.onActivated.addListener(bump);
    chrome.tabs.onUpdated.addListener(onUpdated);
    window.addEventListener('focus', bump);
    return (): void => {
      chrome.tabs.onActivated.removeListener(bump);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      window.removeEventListener('focus', bump);
    };
  }, [enabled]);

  return tick;
};
