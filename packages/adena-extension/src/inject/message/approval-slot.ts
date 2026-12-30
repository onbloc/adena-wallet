import { existsAdenaPopups } from '@inject/agent-host/agent-popup';
import { hasSidePanelApprovals } from '@inject/side-panel/side-panel-host';

// Held from the check until the approval ends. A window takes a moment to
// appear, so looking at open windows alone would let two requests through.
let held: symbol | null = null;

/**
 * Takes the one slot agent approvals and AI sends share. Returns its release,
 * or null while any approval is open in Adena.
 */
export const takeApprovalSlot = async (): Promise<(() => void) | null> => {
  if (held) {
    return null;
  }
  const slot = Symbol('approval');
  held = slot;
  const release = (): void => {
    if (held === slot) {
      held = null;
    }
  };
  try {
    if (hasSidePanelApprovals() || (await existsAdenaPopups())) {
      release();
      return null;
    }
  }
  catch (error) {
    release();
    throw error;
  }
  return release;
};
