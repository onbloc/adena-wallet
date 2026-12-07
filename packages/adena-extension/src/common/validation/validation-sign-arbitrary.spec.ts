import { MAX_ARBITRARY_MESSAGE_BYTES } from '@inject/types';

import { getSignArbitraryParamsError, validateSignArbitraryParams } from './validation-sign-arbitrary';

const SIGNER = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const PURPOSE = 'auth/SignIn';

describe('validateSignArbitraryParams', () => {
  it('accepts a well-formed request', () => {
    expect(validateSignArbitraryParams({ signer: SIGNER, data: 'hello', purpose: PURPOSE })).toBe(true);
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'hello'],
    ['a missing signer', { data: 'hello', purpose: PURPOSE }],
    ['a missing message', { signer: SIGNER, purpose: PURPOSE }],
    ['a missing purpose', { signer: SIGNER, data: 'hello' }],
    ['a non-string signer', { signer: 1, data: 'hello', purpose: PURPOSE }],
    ['a non-string message', { signer: SIGNER, data: 1, purpose: PURPOSE }],
    ['a non-string purpose', { signer: SIGNER, data: 'hello', purpose: 1 }],
    ['a purpose with a space', { signer: SIGNER, data: 'hello', purpose: 'sign in' }],
    ['a purpose over 64 bytes', { signer: SIGNER, data: 'hello', purpose: 'x'.repeat(65) }],
    ['a message with a tab', { signer: SIGNER, data: 'a\tb', purpose: PURPOSE }],
    ['a message with U+2028', { signer: SIGNER, data: 'a\u2028b', purpose: PURPOSE }],
    ['an address that is not bech32', { signer: 'not-an-address', data: 'hello', purpose: PURPOSE }],
  ])('rejects %s', (_label, params) => {
    expect(validateSignArbitraryParams(params)).toBe(false);
  });

  // An empty message would produce a signature over a document that asserts
  // nothing, and ADR-036 verifiers reject empty data outright.
  it('rejects an empty message', () => {
    expect(validateSignArbitraryParams({ signer: SIGNER, data: '', purpose: PURPOSE })).toBe(false);
  });

  it('accepts a message at the size limit', () => {
    const data = 'x'.repeat(MAX_ARBITRARY_MESSAGE_BYTES);
    expect(validateSignArbitraryParams({ signer: SIGNER, data, purpose: PURPOSE })).toBe(true);
  });

  it('rejects a message over the size limit', () => {
    const data = 'x'.repeat(MAX_ARBITRARY_MESSAGE_BYTES + 1);
    expect(validateSignArbitraryParams({ signer: SIGNER, data, purpose: PURPOSE })).toBe(false);
  });

  // The cap exists to protect a URL budget that is spent in bytes, so a
  // character count would let a multi-byte message through at several times
  // the intended size.
  it('measures the limit in UTF-8 bytes, not characters', () => {
    const data = '🔑'.repeat(MAX_ARBITRARY_MESSAGE_BYTES / 4 + 1);
    expect(data.length).toBeLessThan(MAX_ARBITRARY_MESSAGE_BYTES);
    expect(validateSignArbitraryParams({ signer: SIGNER, data, purpose: PURPOSE })).toBe(false);
  });

  it.each([
    ['no params', undefined, 'SignArbitrary expects { signer, data, purpose }'],
    ['a non-bech32 signer', { signer: 'nope', data: 'hello', purpose: PURPOSE }, 'signer must be a bech32 address'],
    ['a non-string message', { signer: SIGNER, data: 1, purpose: PURPOSE }, 'data must be a string'],
    [
      'a message over the size limit',
      { signer: SIGNER, data: 'x'.repeat(MAX_ARBITRARY_MESSAGE_BYTES + 1), purpose: PURPOSE },
      `data is over ${MAX_ARBITRARY_MESSAGE_BYTES} UTF-8 bytes`,
    ],
    ['a non-string purpose', { signer: SIGNER, data: 'hello', purpose: 1 }, 'purpose must be a string'],
  ])('names the reason for %s', (_label, params, reason) => {
    expect(getSignArbitraryParamsError(params)).toBe(reason);
  });

  it('names the offending character and where it is', () => {
    expect(getSignArbitraryParamsError({ signer: SIGNER, data: 'a\tb', purpose: PURPOSE })).toContain(
      'U+0009 at index 1',
    );
  });

  it('tells a request without purpose that the format changed', () => {
    expect(getSignArbitraryParamsError({ signer: SIGNER, data: 'hello' })).toMatch(/^purpose is required/);
  });
});
