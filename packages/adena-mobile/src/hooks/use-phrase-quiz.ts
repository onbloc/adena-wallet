import { useMemo, useState } from 'react';

import { isPhraseOrderCorrect, shuffleWordOrder } from '../domain/recovery-phrase';

export interface PhraseQuizChip {
  // Position in the shuffled list; words can repeat, so the word itself is no identity.
  key: number;
  word: string;
  used: boolean;
}

export interface PhraseQuiz {
  // The word placed in each slot, in phrase order.
  slots: (string | null)[];
  chips: PhraseQuizChip[];
  complete: boolean;
  correct: boolean;
  pick: (chipKey: number) => void;
  clear: (slotIndex: number) => void;
}

interface QuizState {
  words: string[];
  order: number[];
  // Chip key placed in each slot.
  filled: (number | null)[];
}

const start = (words: string[], random?: () => number): QuizState => ({
  words,
  order: shuffleWordOrder(words.length, random),
  filled: words.map(() => null),
});

// Ordered word selection: chips fill the next empty slot, tapping a filled slot empties it.
export const usePhraseQuiz = (words: string[], random?: () => number): PhraseQuiz => {
  const [state, setState] = useState(() => start(words, random));
  // A new phrase starts a new quiz.
  const current = state.words === words || state.words.join(' ') === words.join(' ') ? state : start(words, random);

  if (current !== state) {
    setState(current);
  }

  const { order, filled } = current;

  return useMemo(() => {
    const chips = order.map((position, key) => ({ key, word: words[position], used: filled.includes(key) }));
    const slots = filled.map(key => (key === null ? null : chips[key].word));
    const complete = slots.length > 0 && slots.every(word => word !== null);

    return {
      slots,
      chips,
      complete,
      correct: complete && isPhraseOrderCorrect(words, slots),
      pick: (chipKey: number): void => setState((previous) => {
        const next = previous.filled.indexOf(null);

        if (next < 0 || previous.filled.includes(chipKey) || chipKey < 0 || chipKey >= previous.order.length) {
          return previous;
        }

        return { ...previous, filled: previous.filled.map((key, index) => (index === next ? chipKey : key)) };
      }),
      clear: (slotIndex: number): void => setState(previous => (previous.filled[slotIndex] === null || previous.filled[slotIndex] === undefined
        ? previous
        : { ...previous, filled: previous.filled.map((key, index) => (index === slotIndex ? null : key)) })),
    };
  }, [order, filled, words]);
};
