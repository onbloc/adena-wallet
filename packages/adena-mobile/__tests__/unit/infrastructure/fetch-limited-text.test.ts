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

  it('aborts on the bytes received while progress events report a stale count', async () => {
    server.staleProgress(true);

    const result = fetchLimitedText(URL, LIMITS);
    const request = server.last(URL);

    request.head(200);

    // 400 three-byte characters: 1200 bytes, but only 400 UTF-16 units.
    for (let index = 0; index < 4 && !request.aborted; index++) {
      request.chunk('€'.repeat(100));
    }

    expect(request.aborted).toBe(true);
    await expect(result).rejects.toThrow('Too large');
  });

  it('counts a character split across chunks once', async () => {
    server.staleProgress(true);

    const result = fetchLimitedText(URL, { ...LIMITS, maxBytes: 8 });
    const emoji = '😀';

    server.last(URL).head(200);
    server.last(URL).chunk(emoji[0]);
    server.last(URL).chunk(emoji[1]);
    server.last(URL).chunk(emoji);
    server.last(URL).end();

    await expect(result).resolves.toBe(`${emoji}${emoji}`);
  });
});
