import { classifyOrigin, DappMethod, DappResponseStatus, DappRisk, isOriginBound, OriginPolicy } from '../../../src/domain/dapp';

describe('dapp enums', () => {
  it('exposes the wire values', () => {
    expect(Object.values(DappMethod)).toEqual(['connect', 'sign-transaction', 'sign-and-broadcast', 'sign-arbitrary']);
    expect(Object.values(DappResponseStatus)).toEqual(['success', 'failure']);
  });
});

describe('classifyOrigin', () => {
  const policy: OriginPolicy = { verified: ['gnoswap.io', 'Gno.Land'], blocked: ['evil.example'] };
  const bound = (origin: string, method: DappMethod = DappMethod.CONNECT): { method: DappMethod; callbackOrigin: string; callbackUrl: string } =>
    ({ method, callbackOrigin: origin, callbackUrl: `${origin}/callback?x=1` });

  it('verifies a listed domain and its subdomains when the answer goes back to it', () => {
    expect(classifyOrigin(bound('https://gnoswap.io'), policy)).toBe(DappRisk.VERIFIED);
    expect(classifyOrigin(bound('https://app.gnoswap.io'), policy)).toBe(DappRisk.VERIFIED);
    expect(classifyOrigin(bound('https://beta.gno.land:8443'), policy)).toBe(DappRisk.VERIFIED);
  });

  it('keeps look-alike, plain or unlisted sites unverified', () => {
    expect(classifyOrigin(bound('https://notgnoswap.io'), policy)).toBe(DappRisk.UNVERIFIED);
    expect(classifyOrigin(bound('https://gnoswap.io.evil.example2'), policy)).toBe(DappRisk.UNVERIFIED);
    expect(classifyOrigin({ method: DappMethod.CONNECT, callbackOrigin: 'gnoswap:', callbackUrl: 'gnoswap://cb' }, policy)).toBe(DappRisk.UNVERIFIED);
  });

  it('never verifies an origin the answer does not go back to', () => {
    // Relay sessions and callback-less broadcasts only declare their origin.
    expect(classifyOrigin({ method: DappMethod.CONNECT, callbackOrigin: 'https://gnoswap.io', callbackUrl: 'adena://relay/abc' }, policy)).toBe(DappRisk.UNVERIFIED);
    expect(classifyOrigin({ method: DappMethod.CONNECT, callbackOrigin: 'https://gnoswap.io' }, policy)).toBe(DappRisk.UNVERIFIED);
    expect(classifyOrigin({ method: DappMethod.CONNECT, callbackOrigin: 'https://gnoswap.io', callbackUrl: 'https://evil.example2/cb' }, policy)).toBe(DappRisk.UNVERIFIED);
  });

  it('flags a blocked site even when it is only claimed', () => {
    expect(classifyOrigin(bound('https://evil.example'), policy)).toBe(DappRisk.MALICIOUS);
    expect(classifyOrigin({ method: DappMethod.CONNECT, callbackOrigin: 'https://app.evil.example', callbackUrl: 'adena://relay/abc' }, policy)).toBe(DappRisk.MALICIOUS);
  });

  it('verifies the site only for requests whose only output is the answer', () => {
    expect(classifyOrigin(bound('https://app.gnoswap.io', DappMethod.CONNECT), policy)).toBe(DappRisk.VERIFIED);
    expect(classifyOrigin(bound('https://app.gnoswap.io', DappMethod.SIGN_ARBITRARY), policy)).toBe(DappRisk.VERIFIED);
    // A transaction signature takes effect wherever the answer goes, so the callback vouches for nothing.
    expect(classifyOrigin(bound('https://app.gnoswap.io', DappMethod.SIGN_TRANSACTION), policy)).toBe(DappRisk.UNVERIFIED);
    expect(classifyOrigin(bound('https://app.gnoswap.io', DappMethod.SIGN_AND_BROADCAST), policy)).toBe(DappRisk.UNVERIFIED);
    expect(classifyOrigin({ method: DappMethod.SIGN_AND_BROADCAST, callbackOrigin: 'https://gnoswap.io' }, policy)).toBe(DappRisk.UNVERIFIED);
    expect(classifyOrigin({ ...bound('https://gnoswap.io'), method: 'unknown' as DappMethod }, policy)).toBe(DappRisk.UNVERIFIED);
  });

  it('flags a blocked site on transaction requests too', () => {
    expect(classifyOrigin(bound('https://evil.example', DappMethod.SIGN_TRANSACTION), policy)).toBe(DappRisk.MALICIOUS);
    expect(classifyOrigin(bound('https://app.evil.example', DappMethod.SIGN_AND_BROADCAST), policy)).toBe(DappRisk.MALICIOUS);
    expect(classifyOrigin({ method: DappMethod.SIGN_AND_BROADCAST, callbackOrigin: 'https://evil.example' }, policy)).toBe(DappRisk.MALICIOUS);
  });

  it('binds only an https callback on the same origin', () => {
    expect(isOriginBound(bound('https://a.example:8443'))).toBe(true);
    expect(isOriginBound({ callbackOrigin: 'https://a.example', callbackUrl: 'https://a.example:8443/cb' })).toBe(false);
    expect(isOriginBound({ callbackOrigin: 'exampleapp:', callbackUrl: 'exampleapp://cb' })).toBe(false);
  });
});
