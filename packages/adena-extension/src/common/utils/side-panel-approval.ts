import { isSidePanelSurface } from './side-panel';

type SidePanelApprovalCloser = (requestKey?: string) => void;
type SidePanelApprovalActiveKeyReader = () => string | null;
type SidePanelApprovalAnsweredMarker = (requestKey: string) => void;

let sidePanelApprovalCloser: SidePanelApprovalCloser | null = null;
let sidePanelApprovalActiveKeyReader: SidePanelApprovalActiveKeyReader | null = null;
let sidePanelApprovalAnsweredMarker: SidePanelApprovalAnsweredMarker | null = null;

export const setSidePanelApprovalCloser = (closer: SidePanelApprovalCloser | null): void => {
  sidePanelApprovalCloser = closer;
};

/** Registers how to read the key of the approval the background still holds for this panel. */
export const setSidePanelApprovalActiveKeyReader = (
  reader: SidePanelApprovalActiveKeyReader | null,
): void => {
  sidePanelApprovalActiveKeyReader = reader;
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
  if (!isSidePanelSurface() || !sidePanelApprovalActiveKeyReader || requestKey === undefined) {
    return false;
  }
  if (sidePanelApprovalActiveKeyReader() === requestKey) {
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

/**
 * True once the side panel has moved on to a newer approval, even before React
 * has replaced this screen. A dropped connection leaves no approval active and
 * does not count, so an answered screen can still show its result.
 */
export const isApprovalSuperseded = (requestKey: string | undefined): boolean => {
  if (!isSidePanelSurface() || !sidePanelApprovalActiveKeyReader) {
    return false;
  }
  const activeKey = sidePanelApprovalActiveKeyReader();
  return activeKey !== null && activeKey !== requestKey;
};
