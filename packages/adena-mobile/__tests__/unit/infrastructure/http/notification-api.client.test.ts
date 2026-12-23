import { HttpRequest } from '../../../../src/infrastructure/http/http-client';
import { NotificationApiClient } from '../../../../src/infrastructure/http/notification-api.client';
import { FakeHttpClient } from '../../../helpers/fake-http';

const IDENTITY = { installationId: 'abc', deviceSecret: 'secret' };
const URL = 'https://push.test/v1/devices/abc';

describe('NotificationApiClient', () => {
  it('authenticates with the device secret and attaches the App Check token', async () => {
    const http = new FakeHttpClient();
    const requests: unknown[] = [];

    http.on(URL, (init?: HttpRequest) => {
      requests.push(init);
      return undefined;
    });
    const client = new NotificationApiClient(http, 'https://push.test/', async () => 'attest');

    await client.register(IDENTITY, { token: 't', platform: 'ios', subscriptions: [], topics: [], locale: 'en' });
    await client.unregister(IDENTITY);

    expect(requests).toEqual([
      expect.objectContaining({ method: 'PUT', headers: { Authorization: 'Bearer secret', 'X-Firebase-AppCheck': 'attest' } }),
      expect.objectContaining({ method: 'DELETE', headers: { Authorization: 'Bearer secret', 'X-Firebase-AppCheck': 'attest' } }),
    ]);
  });

  it('omits the App Check header on builds without Firebase', async () => {
    const http = new FakeHttpClient();
    let headers: unknown;

    http.on(URL, (init?: HttpRequest) => {
      headers = init?.headers;
      return undefined;
    });
    await new NotificationApiClient(http, 'https://push.test').unregister(IDENTITY);

    expect(headers).toEqual({ Authorization: 'Bearer secret' });
  });
});
