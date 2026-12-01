import { isSidePanelSurface } from './side-panel';

let sidePanelApprovalCloser: (() => void) | null = null;

export const setSidePanelApprovalCloser = (closer: (() => void) | null): void => {
  sidePanelApprovalCloser = closer;
};

/**
 * Ends an approval screen. In a popup window that closes the window; in the
 * side panel it leaves the screen instead, and the background rejects the
 * request if the screen did not answer it.
 */
export const closeApprovalSurface = (): void => {
  if (isSidePanelSurface()) {
    sidePanelApprovalCloser?.();
    return;
  }
  window.close();
};
