import { isSidePanelSurface } from './side-panel';

type SidePanelApprovalCloser = (requestKey?: string) => void;
type SidePanelApprovalActiveCheck = (requestKey: string | undefined) => boolean;
type SidePanelApprovalAnsweredMarker = (requestKey: string) => void;

let sidePanelApprovalCloser: SidePanelApprovalCloser | null = null;
let sidePanelApprovalActiveCheck: SidePanelApprovalActiveCheck | null = null;
let sidePanelApprovalAnsweredMarker: SidePanelApprovalAnsweredMarker | null = null;

export const setSidePanelApprovalCloser = (closer: SidePanelApprovalCloser | null): void => {
  sidePanelApprovalCloser = closer;
};

export const setSidePanelApprovalActiveCheck = (check: SidePanelApprovalActiveCheck | null): void => {
  sidePanelApprovalActiveCheck = check;
};

export const setSidePanelApprovalAnsweredMarker = (
  marker: SidePanelApprovalAnsweredMarker | null,
): void => {
  sidePanelApprovalAnsweredMarker = marker;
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

/**
 * Call before an approval acts on its request (connects, broadcasts, adds a
 * network). In the side panel the background may already have ended the
 * request, e.g. a newer one replaced it; the screen is left instead and true
 * is returned. A popup window is closed when its request ends, so it never is.
 */
export const leaveIfApprovalEnded = (requestKey: string | undefined): boolean => {
  // Without a key there is nothing to match, and closing would end whichever approval is active.
  if (!isSidePanelSurface() || !sidePanelApprovalActiveCheck || requestKey === undefined) {
    return false;
  }
  if (sidePanelApprovalActiveCheck(requestKey)) {
    return false;
  }
  sidePanelApprovalCloser?.(requestKey);
  return true;
};

/**
 * Call once an approval starts carrying out its request (e.g. broadcasting) and
 * will show the outcome itself. If the background connection then drops, the
 * side panel keeps the screen so the outcome stays visible.
 */
export const markApprovalAnswered = (requestKey: string | undefined): void => {
  if (requestKey !== undefined && isSidePanelSurface()) {
    sidePanelApprovalAnsweredMarker?.(requestKey);
  }
};

/**
 * Call right before an approval starts its irreversible step (e.g. broadcast),
 * after any signing or other wait. Returns false, leaving the screen, when the
 * request ended meanwhile; otherwise marks it answered and returns true.
 */
export const beginAnsweringApproval = (requestKey: string | undefined): boolean => {
  if (leaveIfApprovalEnded(requestKey)) {
    return false;
  }
  markApprovalAnswered(requestKey);
  return true;
};
