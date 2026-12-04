import { ExploreCollection, ExploreToken } from '../domain/explore';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// "just now", "5m ago", "3h ago", "12d ago"; undefined for missing or unparsable times.
export const formatRelativeTime = (iso: string | undefined, now = Date.now()): string | undefined => {
  const time = iso ? Date.parse(iso) : NaN;

  if (Number.isNaN(time)) {
    return undefined;
  }

  const elapsed = Math.max(0, now - time);

  if (elapsed < MINUTE) return 'just now';

  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)}m ago`;

  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)}h ago`;

  return `${Math.floor(elapsed / DAY)}d ago`;
};

const plural = (count: number, noun: string): string => `${count.toLocaleString('en-US')} ${noun}${count === 1 ? '' : 's'}`;

// null means the previous window had no transfers.
export const formatDeltaPct = (deltaPct: number | null | undefined): string | undefined => {
  if (deltaPct === undefined) return undefined;

  if (deltaPct === null) return 'New';

  return `${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(1)}%`;
};

export const formatTransfers = (token: ExploreToken): string => plural(token.transfers24h ?? 0, 'transfer');

// Like gnoscan: new holders when there are any, otherwise the transfers that moved the collection.
export const formatRisingActivity = (collection: ExploreCollection): string => [
  `+${plural(collection.mints24h, 'mint')}`,
  collection.newHolders24h > 0 ? `+${plural(collection.newHolders24h, 'holder')}` : plural(collection.transfers24h, 'transfer'),
].join(' · ');
