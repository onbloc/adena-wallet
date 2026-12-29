import { withDataConsent } from './consent-fetch';

const DATA = ['financialAndPaymentInfo', 'personalCommunications', 'locationInfo'];

describe('withDataConsent', () => {
  const response = new Response('ok');
  const send = vi.fn(async () => response);
  const request = (signal?: AbortSignal): Promise<Response> => withDataConsent(send)('https://ai.example', { signal });
  const stubPermissions = (getAll: () => Promise<unknown>): void => {
    vi.stubGlobal('browser', { permissions: { getAll } });
  };

  beforeEach(() => {
    send.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends where the browser has no such consent', async () => {
    await expect(request()).resolves.toBe(response);
  });

  it('sends while every data permission is granted', async () => {
    stubPermissions(async () => ({ data_collection: DATA }));
    await expect(request(new AbortController().signal)).resolves.toBe(response);
  });

  it('sends nothing once a data permission is removed', async () => {
    stubPermissions(async () => ({ data_collection: [] }));
    await expect(request()).rejects.toMatchObject({ kind: 'signed_out' });
    expect(send).not.toHaveBeenCalled();
  });

  it('sends nothing when the permissions cannot be read', async () => {
    stubPermissions(async () => {
      throw new Error('no');
    });
    await expect(request()).rejects.toThrow('no');
    expect(send).not.toHaveBeenCalled();
  });

  it('gives up as soon as the request is cancelled while the permissions are read', async () => {
    stubPermissions(() => new Promise(() => undefined));
    const controller = new AbortController();
    const sent = request(controller.signal);
    controller.abort();
    await expect(sent).rejects.toMatchObject({ name: 'AbortError' });
    expect(send).not.toHaveBeenCalled();
  });

  it('does not send a request that was cancelled before it', async () => {
    stubPermissions(async () => ({ data_collection: DATA }));
    const controller = new AbortController();
    controller.abort();
    await expect(request(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(send).not.toHaveBeenCalled();
  });
});
