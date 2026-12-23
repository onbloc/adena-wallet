import { formatDeltaPct, formatRelativeTime, formatRisingActivity, formatTransfers } from '../../../src/presenters/explore.presenter';

const NOW = Date.parse('2026-11-30T12:00:00Z');

describe('explore presenter', () => {
  it.each([
    ['2026-11-30T11:59:30Z', 'just now'],
    ['2026-11-30T11:55:00Z', '5m ago'],
    ['2026-11-30T09:00:00Z', '3h ago'],
    ['2026-11-18T12:00:00Z', '12d ago'],
    ['2026-12-01T00:00:00Z', 'just now'],
  ])('formats %s as %s', (iso, label) => {
    expect(formatRelativeTime(iso, NOW)).toBe(label);
  });

  it('leaves missing or invalid times empty', () => {
    expect(formatRelativeTime(undefined, NOW)).toBeUndefined();
    expect(formatRelativeTime('nope', NOW)).toBeUndefined();
  });

  it('formats deltas, transfers and rising activity', () => {
    expect(formatDeltaPct(15.5)).toBe('+15.5%');
    expect(formatDeltaPct(-11.4)).toBe('-11.4%');
    expect(formatDeltaPct(null)).toBe('New');
    expect(formatDeltaPct(undefined)).toBeUndefined();
    expect(formatTransfers({ id: 'a', packagePath: 'p', name: 'A', symbol: 'A', transfers24h: 1 })).toBe('1 transfer');
    expect(formatRisingActivity({ collectionId: 'c', packagePath: 'p', name: 'C', mints24h: 1, newHolders24h: 0, transfers24h: 2 })).toBe('+1 mint · 2 transfers');
    expect(formatRisingActivity({ collectionId: 'c', packagePath: 'p', name: 'C', mints24h: 3, newHolders24h: 1, transfers24h: 2 })).toBe('+3 mints · +1 holder');
  });
});
