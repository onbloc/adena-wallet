// Two distinct word indexes in [0, total), sorted, each pair equally likely (as in the extension's backup check).
export const pickVerifyIndexes = (total: number, random: () => number = Math.random): number[] => {
  if (total < 2) {
    return [];
  }

  const first = Math.floor(random() * total);
  const second = Math.floor(random() * (total - 1));

  return [first, second >= first ? second + 1 : second].sort((a, b) => a - b);
};

// Compared by position, so a word that appears twice in the phrase only matches where it was asked.
export const isPhraseWordAt = (words: string[], index: number, input: string): boolean =>
  words[index] !== undefined && words[index] === input.trim().toLowerCase();
