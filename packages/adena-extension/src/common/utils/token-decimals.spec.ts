import { parseTokenDecimals } from './token-decimals';

describe('parseTokenDecimals', () => {
  it.each([
    [6, 6],
    [0, 0],
    ['6', 6],
    ['18', 18],
    [255, 255],
  ])('accepts %j', (value, expected) => {
    expect(parseTokenDecimals(value)).toBe(expected);
  });

  // Number() coerces each of these to a finite integer, which would shift amounts wrongly.
  it.each([
    null,
    '',
    ' ',
    '6 ',
    '-1',
    -1,
    1.5,
    '1.5',
    256,
    '99999999999999999999',
    Number.NaN,
    Infinity,
    undefined,
    true,
    {},
  ])(
    'rejects %j',
    (value) => {
      expect(parseTokenDecimals(value)).toBeNull();
    },
  );
});
