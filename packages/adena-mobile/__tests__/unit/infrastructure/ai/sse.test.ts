import { AppErrorCode } from '../../../../src/core/errors';
import { createXhrSseTransport, isAbortError, SseEvent, SseParser } from '../../../../src/infrastructure/ai/sse';
import { HttpStatusError } from '../../../../src/infrastructure/http/http-client';

describe('SseParser', () => {
  it('reads an event whose id comes after its data, as the agent server sends it', () => {
    const parser = new SseParser();

    expect(parser.push('event: end\ndata: {"status":"success"}\nid: run_event_27\n\n')).toEqual([
      { event: 'end', data: '{"status":"success"}', id: 'run_event_27' },
    ]);
  });

  it('holds back a line that is still arriving and joins it with the rest', () => {
    const parser = new SseParser();

    expect(parser.push('event: messages\nda')).toEqual([]);
    expect(parser.push('ta: [1,')).toEqual([]);
    expect(parser.push('2]\n\nevent: end\ndata: {}\n\n')).toEqual([
      { event: 'messages', data: '[1,2]' },
      { event: 'end', data: '{}' },
    ]);
  });

  it('accepts CRLF line ends, joins data lines and skips comments and events without data', () => {
    const parser = new SseParser();

    expect(parser.push(': keep-alive\r\n\r\nevent: x\r\ndata: a\r\ndata: b\r\n\r\n')).toEqual([{ event: 'x', data: 'a\nb' }]);
  });

  it('keeps the same events wherever a CRLF stream is split into chunks', () => {
    const stream = 'id: 7\r\nevent: x\r\ndata: a\r\n\r\ndata: b\r\n\r\n';
    const expected = [{ event: 'x', data: 'a', id: '7' }, { event: 'message', data: 'b' }];

    for (let cut = 0; cut <= stream.length; cut++) {
      const parser = new SseParser();

      expect([...parser.push(stream.slice(0, cut)), ...parser.push(stream.slice(cut))]).toEqual(expected);
    }
  });

  it('names an event without a name "message" and does not carry an id into the next event', () => {
    const parser = new SseParser();

    expect(parser.push('id: 1\ndata: one\n\ndata: two\n\n')).toEqual([
      { event: 'message', data: 'one', id: '1' },
      { event: 'message', data: 'two' },
    ]);
  });
});

class FakeXhr {
  status = 0;
  responseText = '';
  responseType = '';
  readonly headers: Record<string, string> = {};
  onprogress: (() => void) | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  aborted = false;
  opened?: [string, string];

  open(method: string, url: string): void {
    this.opened = [method, url];
  }

  setRequestHeader(name: string, value: string): void {
    this.headers[name] = value;
  }

  send(): void {}

  abort(): void {
    this.aborted = true;
    this.onabort?.();
  }

  receive(text: string, status = 200): void {
    this.status = status;
    this.responseText += text;
    this.onprogress?.();
  }

  finish(): void {
    this.onload?.();
  }
}

const setup = () => {
  const xhr = new FakeXhr();
  const events: SseEvent[] = [];
  const transport = createXhrSseTransport(() => xhr as unknown as XMLHttpRequest);
  const start = (signal?: AbortSignal) => transport({ url: 'https://ai.test/stream', headers: { 'Last-Event-ID': '0' }, signal, onEvent: event => events.push(event) });

  return { xhr, events, start };
};

describe('createXhrSseTransport', () => {
  it('delivers events as the text arrives and resolves once the server closes the stream', async () => {
    const { xhr, events, start } = setup();
    const done = start();

    expect(xhr.opened).toEqual(['GET', 'https://ai.test/stream']);
    expect(xhr.headers['Last-Event-ID']).toBe('0');
    xhr.receive('event: messages\ndata: {"a":1}\n\nevent: mes');
    expect(events).toEqual([{ event: 'messages', data: '{"a":1}' }]);

    xhr.receive('sages\ndata: {"a":2}\n\n');
    xhr.finish();
    await done;

    expect(events.map(event => event.data)).toEqual(['{"a":1}', '{"a":2}']);
  });

  it('rejects with the status of an error response and delivers none of its body as events', async () => {
    const { xhr, events, start } = setup();
    const done = start();

    xhr.receive('{"detail":"Run not found"}', 404);
    xhr.finish();

    await expect(done).rejects.toMatchObject({ status: 404, body: { detail: 'Run not found' } });
    await expect(done).rejects.toBeInstanceOf(HttpStatusError);
    expect(events).toEqual([]);
  });

  it('rejects with a network error when the connection fails', async () => {
    const { xhr, start } = setup();
    const done = start();

    xhr.onerror?.();

    await expect(done).rejects.toMatchObject({ code: AppErrorCode.NETWORK_ERROR });
  });

  it('stops the request and rejects as aborted when the signal fires, and never starts when it already has', async () => {
    const { xhr, start } = setup();
    const controller = new AbortController();
    const done = start(controller.signal);

    controller.abort();

    const error = await done.catch((caught: unknown) => caught);

    expect(isAbortError(error)).toBe(true);
    expect(xhr.aborted).toBe(true);

    const late = setup();

    await expect(late.start(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(late.xhr.opened).toBeUndefined();
  });

  it('stops the request when the event handler throws', async () => {
    const xhr = new FakeXhr();
    const transport = createXhrSseTransport(() => xhr as unknown as XMLHttpRequest);
    const failing = (): never => {
      throw new Error('handler failed');
    };
    const done = transport({ url: 'https://ai.test/stream', onEvent: failing });

    xhr.receive('data: x\n\n');

    await expect(done).rejects.toThrow('handler failed');
    expect(xhr.aborted).toBe(true);
  });
});
