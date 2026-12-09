import { isPhraseWordAt, pickVerifyIndexes } from '../../../src/domain/recovery-phrase';

describe('pickVerifyIndexes', () => {
  it('returns two distinct sorted indexes within the phrase', () => {
    for (let run = 0; run < 200; run += 1) {
      const [first, second] = pickVerifyIndexes(12);

      expect(first).toBeGreaterThanOrEqual(0);
      expect(second).toBeLessThan(12);
      expect(first).toBeLessThan(second);
    }
  });

  it('skips past the first pick so both ends stay reachable', () => {
    const sequence = (...values: number[]) => () => values.shift() ?? 0;

    expect(pickVerifyIndexes(12, sequence(0, 0))).toEqual([0, 1]);
    expect(pickVerifyIndexes(12, sequence(0.99, 0.99))).toEqual([10, 11]);
    expect(pickVerifyIndexes(24, sequence(0.5, 0.99))).toEqual([12, 23]);
  });

  it('returns nothing for a phrase too short to check', () => {
    expect(pickVerifyIndexes(0)).toEqual([]);
    expect(pickVerifyIndexes(1)).toEqual([]);
  });
});

describe('isPhraseWordAt', () => {
  const words = ['abandon', 'ability', 'abandon'];

  it('matches the word at the asked position, ignoring case and outer spaces', () => {
    expect(isPhraseWordAt(words, 1, ' Ability ')).toBe(true);
    expect(isPhraseWordAt(words, 2, 'abandon')).toBe(true);
  });

  it('rejects other words, blanks and positions outside the phrase', () => {
    expect(isPhraseWordAt(words, 1, 'abandon')).toBe(false);
    expect(isPhraseWordAt(words, 0, '')).toBe(false);
    expect(isPhraseWordAt(words, 5, '')).toBe(false);
  });
});
