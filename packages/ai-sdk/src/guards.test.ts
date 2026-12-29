import { describe, expect, it } from 'vitest';

import { isLine, isStrictLine } from './guards';
import { HIDDEN_JOINER_TEXTS, VISIBLE_JOINER_TEXTS } from './testing/joiners';

describe('isLine', () => {
  it.each(VISIBLE_JOINER_TEXTS)('accepts a joiner between visible characters: %j', (text) => {
    expect(isLine(text)).toBe(true);
  });

  it.each(HIDDEN_JOINER_TEXTS)('refuses what the user cannot see: %j', (text) => {
    expect(isLine(text)).toBe(false);
  });
});

describe('isStrictLine', () => {
  it.each([...VISIBLE_JOINER_TEXTS, ...HIDDEN_JOINER_TEXTS])('refuses every joiner: %j', (text) => {
    expect(isStrictLine(text)).toBe(false);
  });

  it('accepts a plain line with an emoji', () => {
    expect(isStrictLine('GNOT \u2764\ufe0f')).toBe(true);
  });
});
