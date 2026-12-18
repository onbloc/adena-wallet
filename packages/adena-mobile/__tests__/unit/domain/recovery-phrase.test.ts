import { isPhraseOrderCorrect, shuffleWordOrder } from '../../../src/domain/recovery-phrase';

const sequence = (...values: number[]) => {
  let index = 0;

  return (): number => values[index++ % values.length];
};

describe('shuffleWordOrder', () => {
  it('returns every position once', () => {
    for (const total of [12, 24]) {
      const order = shuffleWordOrder(total);

      expect([...order].sort((a, b) => a - b)).toEqual(Array.from({ length: total }, (_, index) => index));
    }
  });

  it('never keeps the original order', () => {
    // A random source that always picks the last slot leaves every position in place.
    expect(shuffleWordOrder(12, sequence(0.999))).not.toEqual(Array.from({ length: 12 }, (_, index) => index));
    expect(shuffleWordOrder(2, sequence(0.999))).toEqual([1, 0]);
  });

  it('handles tiny phrases', () => {
    expect(shuffleWordOrder(0)).toEqual([]);
    expect(shuffleWordOrder(1)).toEqual([0]);
  });
});

describe('isPhraseOrderCorrect', () => {
  const words = ['abandon', 'ability', 'abandon'];

  it('accepts the phrase in order, including repeated words', () => {
    expect(isPhraseOrderCorrect(words, ['abandon', 'ability', 'abandon'])).toBe(true);
  });

  it('rejects a wrong order, an empty slot or a different length', () => {
    expect(isPhraseOrderCorrect(words, ['ability', 'abandon', 'abandon'])).toBe(false);
    expect(isPhraseOrderCorrect(words, ['abandon', 'ability', null])).toBe(false);
    expect(isPhraseOrderCorrect(words, ['abandon', 'ability'])).toBe(false);
    expect(isPhraseOrderCorrect([], [])).toBe(false);
  });
});
