import { isApprovalActedOn, markApprovalActedOn } from './approval-response';
import { isSidePanelSurface } from './side-panel';

type SidePanelApprovalCloser = (requestKey?: string) => void;
type SidePanelApprovalActiveKeyReader = () => string | null;
type SidePanelApprovalReserver = (requestKey: string) => Promise<boolean>;

let sidePanelApprovalCloser: SidePanelApprovalCloser | null = null;
let sidePanelApprovalActiveKeyReader: SidePanelApprovalActiveKeyReader | null = null;
let sidePanelApprovalReserver: SidePanelApprovalReserver | null = null;

export const setSidePanelApprovalCloser = (closer: SidePanelApprovalCloser | null): void => {
  sidePanelApprovalCloser = closer;
};

/** Registers how to read the key of the approval the background still holds for this panel. */
export const setSidePanelApprovalActiveKeyReader = (
  reader: SidePanelApprovalActiveKeyReader | null,
): void => {
  sidePanelApprovalActiveKeyReader = reader;
};

/** Registers how to ask the background to hold an approval for this panel until it is answered. */
export const setSidePanelApprovalReserver = (reserver: SidePanelApprovalReserver | null): void => {
  sidePanelApprovalReserver = reserver;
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
 * Popup only: closes the window when it already acted on this request, which
 * a result screen kept open, so its history can lead back to the approval.
 * The side panel relies on the background's active request instead.
 */
export const closeIfPopupActedOn = (requestKey: string | undefined): boolean => {
  if (isSidePanelSurface() || !isApprovalActedOn(requestKey)) {
    return false;
  }
  window.close();
  return true;
};

/**
 * Popup only: records that this window answered its request without passing
 * beginAnsweringApproval (e.g. a send that stopped before broadcasting).
 */
export const noteApprovalAnsweredInPopup = (requestKey: string | undefined): void => {
  if (!isSidePanelSurface()) {
    markApprovalActedOn(requestKey);
  }
};

/**
 * Call before an approval acts on its request (connects, broadcasts, adds a
 * network). In the side panel the background may already have ended the
 * request, e.g. a newer one replaced it; the screen is left instead and true
 * is returned. A popup that already acted on its request is closed the same
 * way: a result keeps the popup open, so the back button or a reload can reach
 * the approval again.
 */
export const leaveIfApprovalEnded = (requestKey: string | undefined): boolean => {
  if (closeIfPopupActedOn(requestKey)) {
    return true;
  }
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
 * Call right before an approval starts its irreversible step (e.g. broadcast),
 * after any signing or other wait, and proceed only on true.
 *
 * In the side panel the background is asked to hold the request for this
 * screen. It agrees only while it still holds the request here, and then no
 * newer request replaces it; a dropped connection afterwards keeps the screen
 * so its outcome stays visible. When the request ended, or the background did
 * not agree (it may have replaced the request before the panel heard of it),
 * the screen is left and false is returned. A popup window always proceeds.
 */
export const beginAnsweringApproval = async (requestKey: string | undefined): Promise<boolean> => {
  if (leaveIfApprovalEnded(requestKey)) {
    return false;
  }
  if (!isSidePanelSurface()) {
    markApprovalActedOn(requestKey);
    return true;
  }
  if (requestKey === undefined || !sidePanelApprovalReserver) {
    return true;
  }
  if (await sidePanelApprovalReserver(requestKey)) {
    return true;
  }
  sidePanelApprovalCloser?.(requestKey);
  return false;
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
