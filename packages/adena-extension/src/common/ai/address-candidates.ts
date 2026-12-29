import { compareRecipients, RecentRecipient } from './recent-recipients';
import { SavedAddress, suggestAddresses } from './saved-addresses';

export interface AddressCandidate {
  address: string;
  /** The name this device has for it. */
  saved: SavedAddress | null;
  sent: RecentRecipient | null;
}

// A Persian non-joiner is often left out. A joiner stays: with or without it are different emoji.
const fold = (name: string): string =>
  name.normalize('NFKC').toLowerCase().replace(/\u200c/g, '').replace(/\s+/g, ' ').trim();

/** Whether this device has an entry of exactly this name, apart from case and non-joiners. */
export const hasSavedName = (saved: readonly SavedAddress[], name: string): boolean =>
  saved.some(entry => fold(entry.name) === fold(name));

/** Names close to the request first, then by how often and how lately the account sent there. */
export const addressCandidates = (
  request: string,
  saved: readonly SavedAddress[],
  recent: readonly RecentRecipient[],
): { likely: AddressCandidate[]; others: AddressCandidate[] } => {
  const sentTo = new Map(recent.map(sent => [sent.address, sent]));
  const toCandidate = (entry: SavedAddress): AddressCandidate =>
    ({ address: entry.address, saved: entry, sent: sentTo.get(entry.address) ?? null });
  const bySends = (a: AddressCandidate, b: AddressCandidate): number => {
    if (a.sent && b.sent) return compareRecipients(a.sent, b.sent);
    return Number(!!b.sent) - Number(!!a.sent);
  };
  const { likely, others } = suggestAddresses(request, saved);
  // An address this account may not send to is not offered because it once did.
  const known = new Set(saved.map(({ address }) => address));
  const unsaved = recent
    .filter(({ address }) => !known.has(address))
    .map((sent): AddressCandidate => ({ address: sent.address, saved: null, sent }));
  return {
    likely: likely.map(toCandidate).sort(bySends),
    others: [...others.map(toCandidate), ...unsaved].sort(bySends),
  };
};
