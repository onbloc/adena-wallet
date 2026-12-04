import { fetchNftMetadata } from '../../../../src/infrastructure/http/nft-metadata-fetch';

class FakeXhr {
  static last: FakeXhr;

  readyState = 0;
  status = 200;
  responseText = '';
  responseType = '';
  aborted = false;
  headers: Record<string, string> = {};
  onreadystatechange: (() => void) | null = null;
  onprogress: (() => void) | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  onabort: (() => void) | null = null;

  constructor() {
    FakeXhr.last = this;
  }

  open(): void {}

  setRequestHeader(): void {}

  send(): void {}

  getResponseHeader(name: string): string | null {
    return this.headers[name.toLowerCase()] ?? null;
  }

  abort(): void {
    this.aborted = true;
    this.onabort?.();
  }

  head(headers: Record<string, string> = {}, status = 200): void {
    this.status = status;
    this.headers = headers;
    this.readyState = 2;
    this.onreadystatechange?.();
  }

  chunk(text: string): void {
    this.responseText += text;
    this.onprogress?.();
  }

  finish(): void {
    this.readyState = 4;
    this.onload?.();
  }
}

const globals = globalThis as unknown as { XMLHttpRequest: unknown };
const MAX_CHARS = 256 * 1024;
const URL = 'https://meta.example/1.json';

describe('fetchNftMetadata', () => {
  const original = globals.XMLHttpRequest;

  beforeEach(() => {
    globals.XMLHttpRequest = FakeXhr;
  });

  afterEach(() => {
    globals.XMLHttpRequest = original;
    jest.useRealTimers();
  });

  it('parses the JSON body once it has loaded', async () => {
    const pending = fetchNftMetadata(URL);

    FakeXhr.last.head({ 'content-type': 'application/json' });
    FakeXhr.last.chunk('{"image":"https://img.example/1.png"}');
    FakeXhr.last.finish();

    await expect(pending).resolves.toEqual({ json: { image: 'https://img.example/1.png' } });
  });

  it('stops after the headers when the address answers with an image', async () => {
    const pending = fetchNftMetadata(URL);

    FakeXhr.last.head({ 'content-type': 'image/png' });

    await expect(pending).resolves.toEqual({ image: true });
    expect(FakeXhr.last.aborted).toBe(true);
  });

  it('drops a body that outgrows the bound while it is still arriving, without a Content-Length', async () => {
    const pending = fetchNftMetadata(URL);

    FakeXhr.last.head({ 'content-type': 'application/json' });
    FakeXhr.last.chunk('a'.repeat(MAX_CHARS + 1));

    await expect(pending).resolves.toBeNull();
    expect(FakeXhr.last.aborted).toBe(true);
  });

  it('drops a body that declares more than the bound before reading it', async () => {
    const pending = fetchNftMetadata(URL);

    FakeXhr.last.head({ 'content-length': String(MAX_CHARS + 1) });

    await expect(pending).resolves.toBeNull();
    expect(FakeXhr.last.aborted).toBe(true);
  });

  it('reads an error status or invalid JSON as no metadata', async () => {
    const missing = fetchNftMetadata(URL);

    FakeXhr.last.head({}, 404);
    await expect(missing).resolves.toBeNull();

    const broken = fetchNftMetadata(URL);

    FakeXhr.last.head({ 'content-type': 'application/json' });
    FakeXhr.last.chunk('{not json');
    FakeXhr.last.finish();
    await expect(broken).resolves.toBeNull();
  });

  it('reads a network error as no metadata', async () => {
    const pending = fetchNftMetadata(URL);

    FakeXhr.last.onerror?.();

    await expect(pending).resolves.toBeNull();
  });

  it('gives up on a server that never finishes answering', async () => {
    jest.useFakeTimers();
    const pending = fetchNftMetadata(URL);

    FakeXhr.last.head({ 'content-type': 'application/json' });
    jest.advanceTimersByTime(8_000);

    await expect(pending).resolves.toBeNull();
    expect(FakeXhr.last.aborted).toBe(true);
  });
});
