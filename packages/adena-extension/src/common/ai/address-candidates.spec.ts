import { describe, expect, it } from 'vitest';

import { hasSavedName } from './address-candidates';
import { SavedAddress } from './saved-addresses';

const entry = (name: string): SavedAddress => ({ name, address: 'g1saved', source: 'address_book', sendable: true });

describe('hasSavedName', () => {
  it.each([
    ['\u0631\u0636\u0627\u067e\u0648\u0631', '\u0631\u0636\u0627\u200c\u067e\u0648\u0631'],
    ['\u0631\u0636\u0627\u200c\u067e\u0648\u0631', '\u0631\u0636\u0627\u067e\u0648\u0631'],
    ['Mom \u{1f469}\u200d\u{1f4bb}', 'mom \u{1f469}\u200d\u{1f4bb}'],
  ])('finds %j when the name is written %j', (saved, written) => {
    expect(hasSavedName([entry(saved)], written)).toBe(true);
  });

  it.each([
    ['Jin', 'Min'],
    // One emoji and two emoji.
    ['Alex \u{1f469}\u200d\u{1f4bb}', 'Alex \u{1f469}\u{1f4bb}'],
    ['Alex \u{1f469}\u{1f4bb}', 'Alex \u{1f469}\u200d\u{1f4bb}'],
  ])('does not take %j for %j', (saved, written) => {
    expect(hasSavedName([entry(saved)], written)).toBe(false);
  });
});
