import { holdsPrivateKey, holdsSeedPhrase } from './secret-text';

const SEED = `${'abandon '.repeat(11)}about`;
const LONG_SEED = `${'abandon '.repeat(23)}art`;
const KEY = 'aB'.repeat(32);

describe('holdsSeedPhrase', () => {
  it.each([
    SEED,
    LONG_SEED,
    `my seed is ${SEED}`,
    `${SEED} thanks`,
    // Words around it that are in the list too.
    `because ${LONG_SEED} thank you`,
    SEED.toUpperCase().replace(/ /g, '\n'),
    SEED.split(' ').map((word, index) => `${index + 1}. ${word}`).join(', '),
  ])('finds one in %j', (text) => {
    expect(holdsSeedPhrase(text)).toBe(true);
  });

  it.each(['', 'about the wallet I made last year', 'abandon '.repeat(12), SEED.replace('about', 'x about')])(
    'finds none in %j',
    text => expect(holdsSeedPhrase(text)).toBe(false),
  );
});

describe('holdsPrivateKey', () => {
  it.each([[KEY, true], [`key: 0x${KEY}.`, true], [KEY.slice(1), false], [`${KEY}0`, false]])('%s: %s', (text, found) => {
    expect(holdsPrivateKey(text)).toBe(found);
  });
});
