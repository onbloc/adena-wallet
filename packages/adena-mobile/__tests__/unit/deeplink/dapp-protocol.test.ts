import { readFileSync } from 'fs';
import { join } from 'path';

import { APP_CONFIG } from '../../../src/config/app';
import { AppErrorCode, isAppError } from '../../../src/core/errors';
import { decodeBase64Url, encodeBase64Url } from '../../../src/deeplink/base64url';
import { PACKAGE_NAME_PATTERN } from '../../../src/deeplink/callback-delivery';
import {
  BLOCKED_CALLBACK_SCHEMES,
  buildCallbackUrl,
  buildDappRequestUrl,
  DappRequestPayload,
  getCallbackOrigin,
  getQueryParam,
  isDappRequestUrl,
  parseDappRequestPayload,
  parseDappRequestUrl,
  PROTOCOL_VERSION,
  REQUEST_HOST,
} from '../../../src/deeplink/dapp-protocol';
import { computeRequestMac } from '../../../src/deeplink/request-mac';
import { DappMethod, DappResponseStatus } from '../../../src/domain/dapp';
import { PROCESSED_REQUEST_TTL_MS } from '../../../src/repositories/processed-dapp-request.repository';
import { HOSTILE_TEXT } from '../../helpers/hostile-text';

const NOW = 1_700_000_000_000;

const connect = (overrides: Partial<DappRequestPayload> = {}): DappRequestPayload => ({
  version: PROTOCOL_VERSION,
  id: 'req-1',
  method: DappMethod.CONNECT,
  callback: 'https://App.Example.com/cb?x=1',
  dapp: { name: 'Example' },
  ...overrides,
});

const sign = (overrides: Partial<DappRequestPayload> = {}): DappRequestPayload => connect({
  method: DappMethod.SIGN_AND_BROADCAST,
  chainId: 'gnoland1',
  expiresAt: NOW + 60_000,
  params: { messages: [{ type: '/bank.MsgSend' }] },
  ...overrides,
});

const rawUrl = (value: unknown): string => `adena://request?payload=${encodeURIComponent(encodeBase64Url(JSON.stringify(value)))}`;

const expectInvalid = (fn: () => unknown, message?: string | RegExp, code: AppErrorCode = AppErrorCode.INVALID_REQUEST): void => {
  let thrown: unknown;

  try {
    fn();
  }
  catch (error) {
    thrown = error;
  }

  expect(isAppError(thrown, code)).toBe(true);

  if (message) {
    expect((thrown as Error).message).toMatch(message);
  }
};

describe('constants', () => {
  it('exposes protocol constants', () => {
    expect(PROTOCOL_VERSION).toBe(2);
    expect(REQUEST_HOST).toBe('request');
  });
});

describe('getCallbackOrigin', () => {
  it('normalizes https origins', () => {
    expect(getCallbackOrigin('HTTPS://App.Example.COM:8443/path?q#h')).toBe('https://app.example.com:8443');
    expect(getCallbackOrigin('https://example.com')).toBe('https://example.com');
    expect(getCallbackOrigin('https://example.com#frag')).toBe('https://example.com');
  });

  it('returns the scheme for app callbacks', () => {
    expect(getCallbackOrigin('MyApp://callback')).toBe('myapp:');
    expect(getCallbackOrigin('com.example.app:/cb')).toBe('com.example.app:');
  });

  it.each([
    'http://example.com',
    'javascript:alert(1)',
    'data:text/html,x',
    'file:///etc',
    'about:blank',
    'blob:https://x',
    'intent://x#Intent;end',
    'content://x',
    'android-app://x',
    'itms-services://?action=download-manifest&url=https://x',
    'itms-apps://x',
    'tel:+100',
    'sms:+100',
    'mailto:a@b.c',
    'market://details?id=x',
    'facetime:x',
    'adena://request',
    'ADENA://request',
    'no-scheme',
    '',
    '1abc://x',
  ])('blocks %p', (url) => {
    expectInvalid(() => getCallbackOrigin(url), 'callback must use https or an app scheme');
  });

  it.each([
    'https://',
    'https://user@example.com',
    'https:example.com',
    'https:// example.com',
    'https://evil.example\\.gnoswap.io/cb',
    'https://evil.example%2f.gnoswap.io',
    'https://gnoswap.io\tevil.example',
    'https://gnosw\u0430p.io/cb',
    'https://gnoswap..io',
    'https://gnoswap.io:/cb',
  ])('rejects malformed https url %p', (url) => {
    expectInvalid(() => getCallbackOrigin(url), 'callback is not a valid https URL');
  });
});

describe('isDappRequestUrl', () => {
  it('matches the request host case-insensitively', () => {
    expect(isDappRequestUrl('adena://request?payload=x')).toBe(true);
    expect(isDappRequestUrl('ADENA://REQUEST')).toBe(true);
    expect(isDappRequestUrl('adena://other')).toBe(false);
    expect(isDappRequestUrl('https://request')).toBe(false);
    expect(isDappRequestUrl('')).toBe(false);
  });
});

describe('parseDappRequestUrl', () => {
  it('parses a connect request', () => {
    const request = parseDappRequestUrl(buildDappRequestUrl(connect({ dapp: { name: 'Ex', url: 'https://ex', icon: 'https://ex/i.png' }, chainId: 'c1', expiresAt: NOW })), NOW);

    expect(request).toEqual({
      requestId: 'req-1',
      method: DappMethod.CONNECT,
      callbackUrl: 'https://App.Example.com/cb?x=1',
      callbackOrigin: 'https://app.example.com',
      dapp: { name: 'Ex', url: 'https://ex', icon: 'https://ex/i.png' },
      chainId: 'c1',
      expiresAt: NOW,
      receivedAt: NOW,
    });
  });

  it('defaults receivedAt to the current time', () => {
    jest.spyOn(Date, 'now').mockReturnValueOnce(42);
    expect(parseDappRequestUrl(buildDappRequestUrl(connect())).receivedAt).toBe(42);
  });

  it('parses transaction requests with optional params', () => {
    const request = parseDappRequestUrl(buildDappRequestUrl(sign({ params: { messages: [], memo: 'hi', gasWanted: '100', gasFee: '1ugnot' } })), NOW);

    expect(request).toMatchObject({ method: DappMethod.SIGN_AND_BROADCAST, chainId: 'gnoland1', messages: [], memo: 'hi', gasWanted: '100', gasFee: '1ugnot' });
  });

  it('defaults the memo and leaves gas fields undefined', () => {
    const request = parseDappRequestUrl(buildDappRequestUrl(sign({ method: DappMethod.SIGN_TRANSACTION, params: { messages: [1], memo: null as unknown as string } })), NOW);

    expect(request).toMatchObject({ method: DappMethod.SIGN_TRANSACTION, memo: '', messages: [1] });
    expect(request).toHaveProperty('gasWanted', undefined);
    expect(request).toHaveProperty('gasFee', undefined);
  });

  it.each([DappMethod.SIGN_AND_BROADCAST, DappMethod.SIGN_TRANSACTION])('requires a bounded expiresAt for %s', (method) => {
    expectInvalid(() => parseDappRequestUrl(buildDappRequestUrl(sign({ method, expiresAt: undefined })), NOW), 'expiresAt is required for transaction requests');
    expectInvalid(() => parseDappRequestUrl(buildDappRequestUrl(sign({ method, expiresAt: NOW + APP_CONFIG.dappRequestTtlMs + 1 })), NOW), 'expiresAt must be within 24 hours');
    expect(parseDappRequestUrl(buildDappRequestUrl(sign({ method, expiresAt: NOW + APP_CONFIG.dappRequestTtlMs })), NOW).expiresAt).toBe(NOW + APP_CONFIG.dappRequestTtlMs);
  });

  it('keeps expiresAt optional and unbounded for connect', () => {
    expect(parseDappRequestUrl(buildDappRequestUrl(connect()), NOW).expiresAt).toBeUndefined();
    expect(parseDappRequestUrl(buildDappRequestUrl(connect({ expiresAt: NOW + 2 * APP_CONFIG.dappRequestTtlMs })), NOW).requestId).toBe('req-1');
  });

  it('cannot expire a transaction request after its processed mark is forgotten', () => {
    expect(APP_CONFIG.dappRequestTtlMs).toBe(PROCESSED_REQUEST_TTL_MS);
  });

  it('ignores a non-numeric expiresAt', () => {
    expect(parseDappRequestUrl(buildDappRequestUrl(connect({ expiresAt: '1' as unknown as number })), NOW).expiresAt).toBeUndefined();
  });

  it('rejects expired requests', () => {
    expectInvalid(() => parseDappRequestUrl(buildDappRequestUrl(connect({ expiresAt: NOW - 1 })), NOW), 'This request has expired', AppErrorCode.REQUEST_EXPIRED);
  });

  it('finds the payload among other params and ignores the fragment', () => {
    const encoded = encodeURIComponent(encodeBase64Url(JSON.stringify(connect())));

    expect(parseDappRequestUrl(`adena://request?foo=bar&payload=${encoded}#ignored`, NOW).requestId).toBe('req-1');
  });

  it('rejects links that are not adena requests', () => {
    expectInvalid(() => parseDappRequestUrl('https://example.com?payload=x'), 'Not an Adena request link');
  });

  it.each(['adena://request', 'adena://request?', 'adena://request?foo=bar', 'adena://request#payload=x'])('rejects a missing payload in %p', (url) => {
    expectInvalid(() => parseDappRequestUrl(url), 'payload is missing');
  });

  it('rejects oversized payloads', () => {
    expectInvalid(() => parseDappRequestUrl(`adena://request?payload=${'a'.repeat(64 * 1024 + 1)}`), 'payload is too large');
  });

  it.each(['@@@', encodeBase64Url('not json'), encodeBase64Url('{"a":')])('rejects undecodable payload %p', (payload) => {
    expectInvalid(() => parseDappRequestUrl(`adena://request?payload=${payload}`), 'payload is not valid base64url JSON');
  });

  it.each([null, 1, 'str', true])('rejects non-object payload %p', (value) => {
    expectInvalid(() => parseDappRequestUrl(rawUrl(value)), 'payload must be an object');
  });

  it.each([0, 1, '2', undefined])('rejects protocol version %p', (version) => {
    expectInvalid(() => parseDappRequestUrl(rawUrl({ ...connect(), version })), /Unsupported protocol version/);
  });

  it.each(['sign', '', undefined, 'CONNECT', HOSTILE_TEXT])('rejects method %p without echoing it', (method) => {
    expectInvalid(() => parseDappRequestUrl(rawUrl({ ...connect(), method })), /^Unsupported method$/);
  });

  it('validates required and optional strings', () => {
    expectInvalid(() => parseDappRequestUrl(rawUrl({ ...connect(), callback: undefined }), NOW), 'callback is required');
    expectInvalid(() => parseDappRequestUrl(rawUrl({ ...connect(), callback: 5 }), NOW), 'callback must be a string up to 2048 characters');
    expectInvalid(() => parseDappRequestUrl(rawUrl({ ...connect(), callback: `https://x/${'a'.repeat(2048)}` }), NOW), /callback must be a string/);
    expectInvalid(() => parseDappRequestUrl(rawUrl({ ...connect(), id: '' }), NOW), 'id is required');
    expectInvalid(() => parseDappRequestUrl(rawUrl({ ...connect(), id: 'x'.repeat(129) }), NOW), 'id must be a string up to 128 characters');
    expectInvalid(() => parseDappRequestUrl(rawUrl({ ...connect(), dapp: undefined }), NOW), 'dapp.name is required');
    expectInvalid(() => parseDappRequestUrl(rawUrl({ ...connect(), dapp: { name: 'x'.repeat(65) } }), NOW), /dapp.name must be/);
    expectInvalid(() => parseDappRequestUrl(rawUrl({ ...connect(), dapp: { name: 'x', url: 1 } }), NOW), /dapp.url must be/);
    expectInvalid(() => parseDappRequestUrl(rawUrl({ ...connect(), dapp: { name: 'x', icon: 'i'.repeat(513) } }), NOW), /dapp.icon must be/);
    expectInvalid(() => parseDappRequestUrl(rawUrl({ ...connect(), chainId: 'c'.repeat(65) }), NOW), /chainId must be/);
  });

  it('rejects blocked callbacks', () => {
    expectInvalid(() => parseDappRequestUrl(buildDappRequestUrl(connect({ callback: 'javascript:alert(1)' })), NOW), 'callback must use https or an app scheme');
  });

  it('lets sign-and-broadcast leave the callback out, taking no origin from dapp.url', () => {
    for (const callback of [undefined, '']) {
      const request = parseDappRequestUrl(rawUrl({ ...sign({ dapp: { name: 'Example', url: 'https://App.Example.com/swap' } }), callback }), NOW);

      expect(request.callbackUrl).toBeUndefined();
      expect(request.callbackOrigin).toBe('');
    }

    expect(parseDappRequestUrl(rawUrl({ ...sign(), callback: undefined }), NOW).callbackOrigin).toBe('');
    expectInvalid(() => parseDappRequestUrl(rawUrl({ ...sign({ method: DappMethod.SIGN_TRANSACTION }), callback: undefined }), NOW), 'callback is required');
    expectInvalid(() => parseDappRequestUrl(rawUrl({ ...connect(), callback: '' }), NOW), 'callback is required');
  });

  it('validates transaction params', () => {
    expectInvalid(() => parseDappRequestUrl(buildDappRequestUrl(sign({ params: undefined })), NOW), 'params are required');
    expectInvalid(() => parseDappRequestUrl(buildDappRequestUrl(sign({ chainId: undefined })), NOW), 'chainId is required');
    expectInvalid(() => parseDappRequestUrl(rawUrl({ ...sign(), params: { messages: {} } }), NOW), 'params.messages must be an array');
    expectInvalid(() => parseDappRequestUrl(rawUrl({ ...sign(), params: { messages: [], memo: 'm'.repeat(1025) } }), NOW), /params.memo must be/);
    expectInvalid(() => parseDappRequestUrl(rawUrl({ ...sign(), params: { messages: [], gasWanted: 100 } }), NOW), /params.gasWanted must be/);
    expectInvalid(() => parseDappRequestUrl(rawUrl({ ...sign(), params: { messages: [], gasFee: 'f'.repeat(65) } }), NOW), /params.gasFee must be/);
  });

  it('appends the session and a MAC of the payload value when built for a session', () => {
    const session = { id: 'session-id', key: encodeBase64Url('k'.repeat(32)) };
    const url = buildDappRequestUrl(sign(), session);

    expect(getQueryParam(url, 'session')).toBe('session-id');
    expect(getQueryParam(url, 'mac')).toBe(computeRequestMac(session.key, getQueryParam(url, 'payload')!));
    expect(buildDappRequestUrl(sign())).not.toMatch(/session=|mac=/);
  });

  it('keeps unicode metadata', () => {
    expect(parseDappRequestUrl(buildDappRequestUrl(connect({ dapp: { name: '아데나 🙂' } })), NOW).dapp.name).toBe('아데나 🙂');
  });

  it.todo('malformed percent-encoding in the query should throw INVALID_REQUEST (currently a raw URIError from decodeURIComponent)');
});

describe('a callback with a fragment', () => {
  it.each(['https://dapp.example.com/cb#state', 'https://dapp.example.com/cb#', 'myapp://cb?a=1#response=x'])('is refused: %s', (callback) => {
    expect(() => parseDappRequestUrl(buildDappRequestUrl({ version: 2, id: 'req-1', method: 'connect', callback, dapp: { name: 'Example' } }))).toThrow('callback must not contain a fragment');
  });
});

describe('buildCallbackUrl', () => {
  const response = { requestId: 'r', status: DappResponseStatus.SUCCESS, data: { address: 'g1' } };

  const decodeResponse = (url: string): unknown =>
    JSON.parse(decodeBase64Url(decodeURIComponent(/#response=([^&]+)/.exec(url)?.[1] ?? '')));

  it('puts the response in the fragment and leaves the query untouched', () => {
    expect(buildCallbackUrl('https://x/cb', response)).toMatch(/^https:\/\/x\/cb#response=[\w-]+$/);
    expect(buildCallbackUrl('https://x/cb?a=1&response=theirs', response)).toMatch(/^https:\/\/x\/cb\?a=1&response=theirs#response=[\w-]+$/);
    expect(buildCallbackUrl('myapp://cb', response)).toMatch(/^myapp:\/\/cb#response=[\w-]+$/);
    expect(decodeResponse(buildCallbackUrl('https://x/cb?a=1', response))).toEqual(response);
  });
});

describe('buildDappRequestUrl', () => {
  it('builds a link that parses back to the payload', () => {
    const url = buildDappRequestUrl(connect());

    expect(url.startsWith('adena://request?payload=')).toBe(true);
    expect(parseDappRequestUrl(url, NOW).requestId).toBe('req-1');
  });
});

describe('callback scheme blocklist', () => {
  it('keeps custom app callback schemes allowed', () => {
    expect(getCallbackOrigin('exampleapp://adena/cb')).toBe('exampleapp:');
    expect(getCallbackOrigin('com.example.app://cb')).toBe('com.example.app:');
  });

  it('matches the Android inject sheet blocklist', () => {
    const kotlin = readFileSync(join(__dirname, '../../../android/app/src/main/java/com/adena/injectsheet/AdenaInjectSheetModule.kt'), 'utf8');
    const block = /BLOCKED_SCHEMES = setOf\(([\s\S]*?)\)/.exec(kotlin)?.[1] ?? '';
    const native = [...block.matchAll(/"([^"]+)"/g)].map(match => match[1]);

    expect(native.length).toBeGreaterThan(10);
    expect([...native].sort()).toEqual([...BLOCKED_CALLBACK_SCHEMES].sort());
  });

  // The launcher JS scopes connections to must be the one native pins answers to.
  it('accepts the same Android launcher packages as the inject sheet', () => {
    const kotlin = readFileSync(join(__dirname, '../../../android/app/src/main/java/com/adena/injectsheet/InjectSheetActivity.kt'), 'utf8');
    const pattern = /PACKAGE_NAME = Regex\("""(.+?)""", RegexOption\.IGNORE_CASE\)/.exec(kotlin)?.[1];

    expect(pattern).toBe(PACKAGE_NAME_PATTERN.source);
    expect(PACKAGE_NAME_PATTERN.flags).toBe('i');
  });
});

describe('parseDappRequestPayload', () => {
  it('takes the origin from the transport and ignores any callback', () => {
    const request = parseDappRequestPayload(connect({ callback: 'https://evil.example/cb', dapp: { name: 'Ex' } }), { now: NOW, origin: 'https://app.example' });

    expect(request.callbackOrigin).toBe('https://app.example');
    expect(request.callbackUrl).toBeUndefined();
  });

  it('applies the same transaction rules', () => {
    const payload = connect({ method: DappMethod.SIGN_TRANSACTION, chainId: 'c1', params: { messages: [] } });

    expect(() => parseDappRequestPayload(payload, { now: NOW, origin: 'https://app.example' })).toThrow('expiresAt is required for transaction requests');
  });
});

describe('sign-arbitrary requests', () => {
  const signArbitrary = (params: Record<string, unknown>, overrides: Partial<DappRequestPayload> = {}): DappRequestPayload => connect({
    method: DappMethod.SIGN_ARBITRARY,
    expiresAt: NOW + 60_000,
    params: params as DappRequestPayload['params'],
    ...overrides,
  });

  it('reads the signer, data and purpose', () => {
    const request = parseDappRequestUrl(buildDappRequestUrl(signArbitrary({ signer: 'g1abc', data: 'Sign in', purpose: 'auth/SignIn' })), NOW);

    expect(request).toMatchObject({
      method: DappMethod.SIGN_ARBITRARY,
      callbackOrigin: 'https://app.example.com',
      signer: 'g1abc',
      data: 'Sign in',
      purpose: 'auth/SignIn',
    });
  });

  it('requires a purpose, a callback and a deadline', () => {
    expectInvalid(() => parseDappRequestUrl(buildDappRequestUrl(signArbitrary({ signer: 'g1abc', data: 'x' })), NOW), /purpose is required/);
    expectInvalid(() => parseDappRequestUrl(buildDappRequestUrl(signArbitrary({ signer: 'g1abc', data: 'x', purpose: 'p' }, { callback: undefined, dapp: { name: 'Ex', url: 'https://app.example.com' } })), NOW), 'callback is required');
    expectInvalid(() => parseDappRequestUrl(buildDappRequestUrl(signArbitrary({ signer: 'g1abc', data: 'x', purpose: 'p' }, { expiresAt: undefined })), NOW), 'expiresAt is required for sign requests');
  });

  it('refuses fields that are not strings', () => {
    expectInvalid(() => parseDappRequestUrl(buildDappRequestUrl(signArbitrary({ signer: 'g1abc', data: 42, purpose: 'p' })), NOW), /params.data must be a string/);
    expectInvalid(() => parseDappRequestUrl(buildDappRequestUrl(signArbitrary({ data: 'x', purpose: 'p' })), NOW), /params.signer must be a string/);
  });
});
