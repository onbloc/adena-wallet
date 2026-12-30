/** How many characters must change to get from one path to the other. */
const distance = (from: string, to: string): number => {
  let row = Array.from({ length: to.length + 1 }, (_, index) => index);
  for (let i = 1; i <= from.length; i++) {
    const next = [i];
    for (let j = 1; j <= to.length; j++) {
      next.push(Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (from[i - 1] === to[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  return row[to.length];
};

/** Why a realm is offered in place of the paths that were not found. */
export const describeDifference = (path: string, notFound: readonly string[]): string => {
  return notFound.some(missing => distance(missing, path) === 1) ? '1 character different' : 'similar name';
};
