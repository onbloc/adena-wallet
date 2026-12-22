/** Whether the page runs in a phone or tablet browser, where Adena can be opened by a link. */
export const isMobileBrowser = (): boolean => {
  if (typeof navigator === 'undefined') {
    return false;
  }

  // iPadOS presents itself as a Mac; no Mac has a touch screen.
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
};

export const openLink = (url: string): void => {
  if (typeof window !== 'undefined') {
    window.location.href = url;
  }
};
