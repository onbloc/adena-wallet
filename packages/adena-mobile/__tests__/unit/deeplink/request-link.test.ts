import { readFileSync } from 'fs';
import { join } from 'path';

import { APP_CONFIG } from '../../../src/config/app';
import { isBrowserLink, OPEN_HOST } from '../../../src/deeplink/browser-link';
import { buildDappRequestUrl, DappRequestPayload, isDappRequestUrl, parseDappRequestUrl } from '../../../src/deeplink/dapp-protocol';
import { isRelayPairingUrl, PAIR_HOST } from '../../../src/relay/relay-protocol';

const NOW = 1_700_000_000_000;
const root = join(__dirname, '../../..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

const payload = (callback: string): DappRequestPayload => ({ version: 2, id: 'req-1', method: 'connect', callback, dapp: { name: 'Example' } });
const adenaUrl = buildDappRequestUrl(payload('https://dapp.example.com/cb'));
const query = adenaUrl.slice(adenaUrl.indexOf('?'));

describe('https request links', () => {
  it.each(['https://relay.adena.app/request', 'https://relay.adena.app/request/', 'HTTPS://Relay.Adena.App/request'])('reads %s like adena://request', (prefix) => {
    expect(isDappRequestUrl(`${prefix}${query}`)).toBe(true);
    expect(parseDappRequestUrl(`${prefix}${query}`, NOW)).toEqual(parseDappRequestUrl(adenaUrl, NOW));
  });

  it.each([
    'https://adena.app/request',
    'https://relay.adena.app.evil.com/request',
    'https://evil.com/relay.adena.app/request',
    'https://relay.adena.app@evil.com/request',
    'https://user@relay.adena.app/request',
    'https://relay.adena.app:443/request',
    'https://www.relay.adena.app/request',
    'http://relay.adena.app/request',
    'https://relay.adena.app/requests',
    'https://relay.adena.app/request/more',
    'https://relay.adena.app/Request',
    'https://relay.adena.app/',
    'https://relay.adena.app\\@evil.com/request',
  ])('does not take %s', (prefix) => {
    expect(isDappRequestUrl(`${prefix}${query}`)).toBe(false);
  });

  it('keeps pairing links to the app scheme', () => {
    expect(isRelayPairingUrl('https://relay.adena.app/pair?v=1')).toBe(false);
  });

  it.each(['https://relay.adena.app/cb', 'https://Relay.Adena.App/request?x=1', 'https://relay.adena.app:8443/cb'])('refuses the callback %s, which would come back to the wallet', (callback) => {
    expect(() => parseDappRequestUrl(buildDappRequestUrl(payload(callback)), NOW)).toThrow('callback must not be a relay.adena.app link');
  });

  it('allows callbacks on other hosts that only resemble it', () => {
    expect(parseDappRequestUrl(buildDappRequestUrl(payload('https://relay.adena.app.example.com/cb')), NOW).callbackUrl).toBeDefined();
  });
});

describe('native request link settings', () => {
  const host = APP_CONFIG.requestLinkOrigin.replace('https://', '');

  it('verifies the https link on the Android inject sheet, on exactly the two paths', () => {
    const manifest = read('android/app/src/main/AndroidManifest.xml');
    const sheet = /android:name="\.injectsheet\.InjectSheetActivity"[\s\S]*?<\/activity>/.exec(manifest)![0];
    const filter = sheet.split('<intent-filter').find(part => part.includes('autoVerify="true"'))!;

    expect(filter).toContain('android.intent.action.VIEW');
    expect(filter).toContain('android.intent.category.DEFAULT');
    expect(filter).toContain('android.intent.category.BROWSABLE');
    expect(filter).toContain(`android:scheme="https" android:host="${host}" android:path="/request"`);
    expect(filter).toContain(`android:scheme="https" android:host="${host}" android:path="/request/"`);
  });

  it('refuses callbacks on that host natively too', () => {
    expect(read('android/app/src/main/java/com/adena/injectsheet/AdenaInjectSheetModule.kt')).toContain(`REQUEST_LINK_HOST = "${host}"`);
  });

  it('opens the main activity, not the sheet, for the links answered over the relay', () => {
    const activities = read('android/app/src/main/AndroidManifest.xml').match(/<activity[\s\S]*?<\/activity>/g)!;
    const hostsOf = (activity: string): string[] =>
      [...activity.matchAll(/android:scheme="adena" android:host="([^"]+)"/g)].map(match => match[1]);
    const main = activities.find(activity => activity.includes('android:name=".MainActivity"'))!;

    expect(hostsOf(main)).toEqual([PAIR_HOST, OPEN_HOST]);
    activities.filter(activity => activity !== main).forEach((activity) => {
      expect(hostsOf(activity)).not.toEqual(expect.arrayContaining([PAIR_HOST]));
      expect(hostsOf(activity)).not.toEqual(expect.arrayContaining([OPEN_HOST]));
    });
    expect(read('android/app/src/main/java/com/adena/MainActivity.kt')).toContain(`BROWSER_LINK_HOSTS = setOf("${PAIR_HOST}", "${OPEN_HOST}")`);
  });

  it.each([
    ['adena://open', true],
    ['adena://pair?v=1', true],
    ['adena://request?payload=x', false],
    ['adena://opener', false],
    ['https://relay.adena.app/open', false],
  ])('tells whether a web page opened %s to be answered over the relay', (url, expected) => {
    expect(isBrowserLink(url)).toBe(expected);
  });

  it('declares the associated domain on iOS', () => {
    expect(read('ios/AdenaMobile/AdenaMobile.entitlements')).toContain(`<string>applinks:${host}</string>`);
  });
});
