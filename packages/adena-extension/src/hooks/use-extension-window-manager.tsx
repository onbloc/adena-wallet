import React from 'react';

interface UseExtensionWindowManagerReturn {
  closeAllExtensionWindows: () => Promise<void>;
}

const useExtensionWindowManager = (): UseExtensionWindowManagerReturn => {
  const closeAllExtensionWindows = React.useCallback(async () => {
    const current = await chrome.windows.getCurrent();
    const windows = await chrome.windows.getAll();
    for (const window of windows) {
      // Closing the window that runs this would stop what follows.
      if (window.type === 'popup' && window.id && window.id !== current.id) {
        // One that is already gone rejects.
        await chrome.windows.remove(window.id).catch(console.warn);
      }
    }
  }, []);

  return { closeAllExtensionWindows };
};

export default useExtensionWindowManager;
