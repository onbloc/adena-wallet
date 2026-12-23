import { LedgerAccountCandidate } from './ledger.service';

export const LEDGER_ACCOUNT_PAGE_SIZE = 5;

// A page of only known accounts reads the next one, up to this many pages per request.
const MAX_PAGES_PER_LOAD = 4;

export interface LedgerAccountPage {
  // Accounts not in the wallet yet, by index.
  accounts: LedgerAccountCandidate[];
  // Index the next page starts at.
  next: number;
}

// Reads Ledger accounts five at a time from `from`, skipping keys the wallet already has. Pages holding only known
// accounts are passed over, so the list never shows an empty page while new accounts follow.
export const loadLedgerAccountPage = async (
  load: (from: number, count: number) => Promise<LedgerAccountCandidate[]>,
  from: number,
  isExisting: (publicKey: string) => boolean,
  pageSize = LEDGER_ACCOUNT_PAGE_SIZE,
): Promise<LedgerAccountPage> => {
  let next = from;

  for (let page = 0; page < MAX_PAGES_PER_LOAD; page++) {
    const candidates = await load(next, pageSize);

    next += pageSize;
    const fresh = candidates.filter(candidate => !isExisting(candidate.publicKey));

    if (fresh.length > 0 || candidates.length < pageSize) {
      return { accounts: fresh, next };
    }
  }

  return { accounts: [], next };
};
