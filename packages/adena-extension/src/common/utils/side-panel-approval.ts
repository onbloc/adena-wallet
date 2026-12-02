import { isSidePanelSurface } from './side-panel';

type SidePanelApprovalCloser = (requestKey?: string) => void;

let sidePanelApprovalCloser: SidePanelApprovalCloser | null = null;

export const setSidePanelApprovalCloser = (closer: SidePanelApprovalCloser | null): void => {
  sidePanelApprovalCloser = closer;
};

/**
 * Ends an approval screen. In a popup window that closes the window; in the
 * side panel it leaves the screen instead, and the background rejects the
 * request if the screen did not answer it.
 *
 * Pass the key of the request the screen is handling. The panel can move on to
 * a newer request while an older one is still finishing (e.g. awaiting a
 * Ledger), and the key keeps that late call from closing the newer screen.
 */
export const closeApprovalSurface = (requestKey?: string): void => {
  if (isSidePanelSurface()) {
    sidePanelApprovalCloser?.(requestKey);
    return;
  }
  window.close();
};
