import { swapConfirmationLines } from '../../../src/utils/swap-confirmation';

const GNS = 'gno.land/r/gnoswap/gns.GNS';

describe('swapConfirmationLines', () => {
  it('finds the exact-input and exact-output lines in an inline code span, a code fence or a line of their own', () => {
    expect(swapConfirmationLines(`Send \`10 GNOT -> ${GNS}\` to confirm.`)).toEqual([`10 GNOT -> ${GNS}`]);
    expect(swapConfirmationLines(`Confirm with:\n\`\`\`\nGNOT -> 5.25 ${GNS}\n\`\`\``)).toEqual([`GNOT -> 5.25 ${GNS}`]);
    expect(swapConfirmationLines(`Reply with\n  1 GNOT -> ${GNS}  \n`)).toEqual([`1 GNOT -> ${GNS}`]);
  });

  it('keeps each line once and no more than two', () => {
    expect(swapConfirmationLines('`1 GNOT -> a/b.C` `1 GNOT -> a/b.C`')).toEqual(['1 GNOT -> a/b.C']);
    expect(swapConfirmationLines('`1 GNOT -> a`\n`2 GNOT -> a`\n`3 GNOT -> a`')).toHaveLength(2);
  });

  it('ignores prose around an arrow and lines that are not the swap form', () => {
    expect(swapConfirmationLines(`Then send 10 GNOT -> ${GNS} please`)).toEqual([]);
    expect(swapConfirmationLines('`GNOT -> GNS`')).toEqual([]);
    expect(swapConfirmationLines('`-1 GNOT -> GNS` `01 GNOT -> GNS` `1. GNOT -> GNS` `1 GNOT → GNS`')).toEqual([]);
    expect(swapConfirmationLines('`1 GNOT -> 2 GNS foo`')).toEqual([]);
    expect(swapConfirmationLines('')).toEqual([]);
  });
});
