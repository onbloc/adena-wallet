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

// Small lists kept in the window's sessionStorage, which outlives a reload and
// going back in the window's history but not the window itself.
const MAX_WINDOW_RECORDS = 50;

const readWindowRecords = (storageKey: string): string[] => {
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(storageKey) ?? '[]');
    return Array.isArray(stored) ? stored.filter((item): item is string => typeof item === 'string') : [];
  }
  catch {
    return [];
  }
};

const addWindowRecord = (storageKey: string, value: string | undefined): void => {
  if (!value) {
    return;
  }
  const records = readWindowRecords(storageKey);
  if (records.includes(value)) {
    return;
  }
  try {
    window.sessionStorage.setItem(
      storageKey,
      JSON.stringify([...records, value].slice(-MAX_WINDOW_RECORDS)),
    );
  }
  catch {
    // Storage unavailable: the in-screen once-guards still hold.
  }
};

const hasWindowRecord = (storageKey: string, value: string | undefined): boolean =>
  !!value && readWindowRecords(storageKey).includes(value);

// Requests a popup window began carrying out (broadcast, connect) or answered.
// A popup serves one request, so its request key is enough.
const ACTED_APPROVALS_KEY = 'ADENA_ACTED_APPROVALS';
export const markApprovalActedOn = (requestKey: string | undefined): void =>
  addWindowRecord(ACTED_APPROVALS_KEY, requestKey);
export const isApprovalActedOn = (requestKey: string | undefined): boolean =>
  hasWindowRecord(ACTED_APPROVALS_KEY, requestKey);

// Result screens (router history entries) that already sent their answer, so
// coming back to one does not send it again. A new request gets a new entry.
const ANSWERED_RESULTS_KEY = 'ADENA_ANSWERED_RESULTS';
export const markResultAnswered = (entryKey: string | undefined): void =>
  addWindowRecord(ANSWERED_RESULTS_KEY, entryKey);
export const isResultAnswered = (entryKey: string | undefined): boolean =>
  hasWindowRecord(ANSWERED_RESULTS_KEY, entryKey);
