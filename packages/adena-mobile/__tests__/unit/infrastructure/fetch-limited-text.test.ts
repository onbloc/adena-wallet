import { fetchLimitedText } from '../../../src/infrastructure/http/fetch-limited-text';
import { FakeSvgServer, installFakeSvgServer } from '../../helpers/fake-svg-server';

const URL = 'https://host.example/art.svg';
const LIMITS = { maxBytes: 1024, timeoutMs: 1_000 };

describe('fetchLimitedText', () => {
  let server: FakeSvgServer;

  beforeEach(() => {
    server = installFakeSvgServer();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('resolves the body of a finished 2xx response', async () => {
    const result = fetchLimitedText(URL, LIMITS);

    server.last(URL).respond('<svg/>');

    await expect(result).resolves.toBe('<svg/>');
  });

  it('rejects when the connection drops after a 200 header, instead of resolving the error text', async () => {
    const result = fetchLimitedText(URL, LIMITS);

    server.last(URL).head(200);
    server.last(URL).chunk('<svg>');
    server.last(URL).fail();

    await expect(result).rejects.toThrow();
  });

  it('rejects when the connection drops before any response', async () => {
    const result = fetchLimitedText(URL, LIMITS);

    server.last(URL).fail();

    await expect(result).rejects.toThrow();
  });

  it('aborts the request when the signal aborts', async () => {
    const controller = new AbortController();
    const result = fetchLimitedText(URL, { ...LIMITS, signal: controller.signal });

    server.last(URL).head(200);
    controller.abort();

    expect(server.last(URL).aborted).toBe(true);
    await expect(result).rejects.toThrow();
  });

  it('does not send a request for an already aborted signal', async () => {
    const controller = new AbortController();

    controller.abort();

    await expect(fetchLimitedText(URL, { ...LIMITS, signal: controller.signal })).rejects.toThrow();
    expect(server.count(URL)).toBe(0);
  });

  it('ignores a late abort after it resolved', async () => {
    const controller = new AbortController();
    const result = fetchLimitedText(URL, { ...LIMITS, signal: controller.signal });

    server.last(URL).respond('<svg/>');
    await expect(result).resolves.toBe('<svg/>');
    controller.abort();
    expect(server.last(URL).aborted).toBe(false);
  });
});
