// Wallet-only flag on an approval's answer: the screen answers when its result
// shows and stays open until the user closes it. Never forwarded to the dApp.
const KEEP_OPEN_FIELD = 'keepApprovalOpen';

/** Marks an answer sent while its result screen stays on screen. */
export const keepingApprovalOpen = <T extends object>(response: T): T & { keepApprovalOpen: true } => ({
  ...response,
  [KEEP_OPEN_FIELD]: true as const,
});

/** Splits the flag off an approval's answer before it is passed to the dApp. */
export const takeKeepApprovalOpen = (message: unknown): { response: unknown; keepOpen: boolean } => {
  if (message !== null && typeof message === 'object' && KEEP_OPEN_FIELD in message) {
    const { [KEEP_OPEN_FIELD]: keepOpen, ...response } = message as Record<string, unknown>;
    return { response, keepOpen: keepOpen === true };
  }
  return { response: message, keepOpen: false };
};
