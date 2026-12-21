// Scripted HTTP responses served through both `fetch` and `XMLHttpRequest`, so a test
// drives the same download (headers, streamed chunks, end, failure) whichever one the app uses.
export interface FakeSvgRequest {
  url: string;
  aborted: boolean;
  // Sends the status line and headers.
  head(status?: number, headers?: Record<string, string>): void;
  // Streams part of the body.
  chunk(text: string): void;
  end(): void;
  fail(): void;
  // Headers, the whole body and the end at once.
  respond(body: string, status?: number, headers?: Record<string, string>): void;
}

export interface FakeSvgServer {
  requests(url?: string): FakeSvgRequest[];
  last(url: string): FakeSvgRequest;
  count(url?: string): number;
  // Answers every later request at once with this body; null turns it off.
  autoRespond(body: string | null): void;
  // Makes XHR progress events keep reporting the byte count from before the body was read,
  // as React Native's Android networking module does.
  staleProgress(on: boolean): void;
}

const HEADERS_RECEIVED = 2;
const LOADING = 3;
const DONE = 4;

const utf8Length = (text: string): number => new TextEncoder().encode(text).length;

export const installFakeSvgServer = (): FakeSvgServer => {
  const all: FakeSvgRequest[] = [];
  let autoBody: string | null = null;
  let progressIsStale = false;

  const track = (request: FakeSvgRequest): void => {
    all.push(request);

    if (autoBody !== null) {
      request.respond(autoBody);
    }
  };

  global.fetch = jest.fn((url: string) => new Promise((resolve, reject) => {
    let body = '';
    let finishBody: ((text: string) => void) | undefined;
    let failBody: ((error: Error) => void) | undefined;
    const text = new Promise<string>((done, fail) => {
      finishBody = done;
      failBody = fail;
    });
    let headed = false;

    const request: FakeSvgRequest = {
      url,
      aborted: false,
      head: (status = 200) => {
        headed = true;
        resolve({ ok: status >= 200 && status < 300, status, text: () => text });
      },
      chunk: (part) => {
        body += part;
      },
      end: () => finishBody?.(body),
      fail: () => (headed ? failBody?.(new Error('network')) : reject(new Error('network'))),
      respond: (whole, status = 200, headers) => {
        request.head(status, headers);
        request.chunk(whole);
        request.end();
      },
    };

    track(request);
  })) as unknown as typeof fetch;

  class FakeXMLHttpRequest {
    readyState = 0;
    status = 0;
    responseText = '';
    responseType = '';
    onreadystatechange: (() => void) | null = null;
    onprogress: ((event: { loaded: number; total: number; lengthComputable: boolean }) => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;
    ontimeout: (() => void) | null = null;
    onload: (() => void) | null = null;
    onloadend: (() => void) | null = null;
    private headers: Record<string, string> = {};
    private loaded = 0;
    private url = '';
    private request: FakeSvgRequest | null = null;

    open(_method: string, url: string): void {
      this.url = url;
      this.readyState = 1;
    }

    getResponseHeader(name: string): string | null {
      const key = Object.keys(this.headers).find(header => header.toLowerCase() === name.toLowerCase());

      return key === undefined ? null : this.headers[key];
    }

    send(): void {
      const live = (): boolean => !request.aborted && this.readyState !== DONE;
      const setState = (state: number): void => {
        this.readyState = state;
        this.onreadystatechange?.();
      };
      const request: FakeSvgRequest = {
        url: this.url,
        aborted: false,
        head: (status = 200, headers = {}) => {
          if (!live()) {
            return;
          }

          this.status = status;
          this.headers = headers;
          setState(HEADERS_RECEIVED);
        },
        chunk: (part) => {
          if (!live()) {
            return;
          }

          this.responseText += part;
          this.loaded += utf8Length(part);
          setState(LOADING);

          if (live()) {
            this.onprogress?.({ loaded: progressIsStale ? 0 : this.loaded, total: -1, lengthComputable: false });
          }
        },
        end: () => {
          if (!live()) {
            return;
          }

          setState(DONE);
          this.onload?.();
          this.onloadend?.();
        },
        // Like React Native: the status stays, the error message replaces the body, and
        // readystatechange(DONE) fires before the error event.
        fail: () => {
          if (!live()) {
            return;
          }

          this.responseText = 'The network connection was lost.';
          setState(DONE);
          this.onerror?.();
          this.onloadend?.();
        },
        respond: (whole, status = 200, headers) => {
          request.head(status, headers);
          request.chunk(whole);
          request.end();
        },
      };

      this.request = request;
      track(request);
    }

    abort(): void {
      if (!this.request || this.request.aborted || this.readyState === DONE) {
        return;
      }

      this.request.aborted = true;
      this.readyState = DONE;
      this.status = 0;
      this.responseText = '';
      this.onreadystatechange?.();
      this.onabort?.();
      this.onloadend?.();
    }
  }

  (global as unknown as { XMLHttpRequest: unknown }).XMLHttpRequest = FakeXMLHttpRequest;

  return {
    requests: url => all.filter(request => url === undefined || request.url === url),
    last: (url) => {
      const matching = all.filter(request => request.url === url);

      if (matching.length === 0) {
        throw new Error(`No request for ${url}`);
      }

      return matching[matching.length - 1];
    },
    count: url => all.filter(request => url === undefined || request.url === url).length,
    autoRespond: (body) => {
      autoBody = body;
    },
    staleProgress: (on) => {
      progressIsStale = on;
    },
  };
};
