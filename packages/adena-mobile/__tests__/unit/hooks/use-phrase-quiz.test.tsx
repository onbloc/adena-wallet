import { act, renderHook } from '@testing-library/react-native';

import { usePhraseQuiz } from '../../../src/hooks/use-phrase-quiz';

const WORDS = ['abandon', 'ability', 'able', 'abandon'];
// Reverses the order: 3, 2, 1, 0.
const reverse = (): number => 0;

describe('usePhraseQuiz', () => {
  it('fills the next empty slot with each picked chip', async () => {
    const { result } = await renderHook(() => usePhraseQuiz(WORDS, reverse));
    const chipFor = (word: string, skip: number[] = []) => result.current.chips.find(chip => chip.word === word && !chip.used && !skip.includes(chip.key))!.key;

    expect(result.current.chips.map(chip => chip.word)).toHaveLength(4);
    expect(result.current.slots).toEqual([null, null, null, null]);

    const first = chipFor('abandon');

    await act(() => result.current.pick(first));
    await act(() => result.current.pick(chipFor('ability')));
    await act(() => result.current.pick(chipFor('able')));
    expect(result.current.complete).toBe(false);
    // A used chip cannot be placed twice.
    await act(() => result.current.pick(first));
    expect(result.current.slots).toEqual(['abandon', 'ability', 'able', null]);

    await act(() => result.current.pick(chipFor('abandon')));
    expect(result.current.complete).toBe(true);
    expect(result.current.correct).toBe(true);
  });

  it('reports a wrong order and lets a filled slot be cleared', async () => {
    const { result } = await renderHook(() => usePhraseQuiz(WORDS, reverse));

    for (const chip of result.current.chips) {
      await act(() => result.current.pick(chip.key));
    }

    expect(result.current.complete).toBe(true);
    expect(result.current.correct).toBe(false);

    await act(() => result.current.clear(1));
    expect(result.current.slots[1]).toBeNull();
    expect(result.current.complete).toBe(false);
    expect(result.current.chips.filter(chip => !chip.used)).toHaveLength(1);
  });

  it('starts over for another phrase', async () => {
    const { result, rerender } = await renderHook(({ words }: { words: string[] }) => usePhraseQuiz(words, reverse), { initialProps: { words: WORDS } });

    await act(() => result.current.pick(result.current.chips[0].key));
    await rerender({ words: ['zoo', 'zone'] });

    expect(result.current.slots).toEqual([null, null]);
    expect(result.current.chips.map(chip => chip.word).sort()).toEqual(['zone', 'zoo']);
  });
});
