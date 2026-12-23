// A random order of the phrase's word positions; never the original order when another one exists,
// so the quiz cannot be answered by tapping the chips left to right.
export const shuffleWordOrder = (total: number, random: () => number = Math.random): number[] => {
  const order = Array.from({ length: total }, (_, index) => index);

  for (let index = total - 1; index > 0; index--) {
    const swap = Math.floor(random() * (index + 1));

    [order[index], order[swap]] = [order[swap], order[index]];
  }

  if (total > 1 && order.every((position, index) => position === index)) {
    [order[0], order[1]] = [order[1], order[0]];
  }

  return order;
};

// Compared by word, so a word that appears twice in the phrase may fill either of its slots.
export const isPhraseOrderCorrect = (phrase: string[], picked: (string | null)[]): boolean =>
  phrase.length > 0 && picked.length === phrase.length && picked.every((word, index) => word === phrase[index]);
