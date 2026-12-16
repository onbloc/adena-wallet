import { AppError, AppErrorCode } from '../../core/errors';
import { HttpStatusError } from '../http/http-client';

export interface SseEvent {
  event: string;
  data: string;
  id?: string;
}

// Incremental Server-Sent Events parser: feed it text as it arrives, get the events that completed.
export class SseParser {
  private buffer = '';
  private event = '';
  private data: string[] = [];
  private id?: string;

  push(chunk: string): SseEvent[] {
    let text = this.buffer + chunk;
    // A trailing CR may be the first half of a CRLF split across chunks; wait for the next byte.
    const heldCr = text.endsWith('\r');

    if (heldCr) {
      text = text.slice(0, -1);
    }

    const lines = text.split(/\r\n|\r|\n/);
    const events: SseEvent[] = [];

    // The last piece may be a line that is still arriving.
    this.buffer = (lines.pop() ?? '') + (heldCr ? '\r' : '');

    for (const line of lines) {
      if (line === '') {
        if (this.data.length > 0) {
          events.push({ event: this.event || 'message', data: this.data.join('\n'), ...(this.id !== undefined && { id: this.id }) });
        }

        this.event = '';
        this.data = [];
        this.id = undefined;
        continue;
      }

      if (line.startsWith(':')) {
        continue;
      }

      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');

      if (field === 'event') {
        this.event = value;
      }
      else if (field === 'data') {
        this.data.push(value);
      }
      else if (field === 'id') {
        this.id = value;
      }
    }

    return events;
  }
}

export interface SseRequest {
  url: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  onEvent: (event: SseEvent) => void;
}

// Reads one event stream (GET) until the server closes it.
export type SseTransport = (request: SseRequest) => Promise<void>;

const abortError = (): Error => Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });

export const isAbortError = (error: unknown): boolean => error instanceof Error && error.name === 'AbortError';

const isSuccess = (status: number): boolean => status >= 200 && status < 300;

// React Native's fetch cannot stream a body, so events are read from the text an XHR has received so far.
// The executor form stays: React Native may lack Promise.withResolvers.
export const createXhrSseTransport = (createXhr: () => XMLHttpRequest = () => new XMLHttpRequest()): SseTransport => request => new Promise<void>((resolve, reject) => {
  const { url, headers = {}, signal, onEvent } = request;

  if (signal?.aborted) {
    reject(abortError());
    return;
  }

  const xhr = createXhr();
  const parser = new SseParser();
  let received = 0;
  let settled = false;

  const finish = (error?: Error): void => {
    if (settled) {
      return;
    }

    settled = true;
    signal?.removeEventListener('abort', onAbort);

    if (error) {
      reject(error);
    }
    else {
      resolve();
    }
  };

  // An error response carries no events; its body is read once the request ends.
  const drain = (): void => {
    const text = xhr.responseText ?? '';

    if (!isSuccess(xhr.status) || text.length <= received) {
      return;
    }

    const chunk = text.slice(received);

    received = text.length;
    parser.push(chunk).forEach(onEvent);
  };

  const failWith = (error: unknown): void => {
    // Settled first: aborting the request fires its own abort event, which must not replace the cause.
    finish(error instanceof Error ? error : new Error('Stream handler failed'));
    xhr.abort();
  };

  function onAbort(): void {
    xhr.abort();
    finish(abortError());
  }

  xhr.open('GET', url);
  xhr.responseType = 'text';
  Object.entries(headers).forEach(([name, value]) => xhr.setRequestHeader(name, value));
  xhr.onprogress = (): void => {
    try {
      drain();
    }
    catch (error) {
      failWith(error);
    }
  };

  xhr.onload = (): void => {
    try {
      drain();
    }
    catch (error) {
      failWith(error);
      return;
    }

    if (isSuccess(xhr.status)) {
      finish();
      return;
    }

    let body: unknown = null;

    try {
      body = JSON.parse(xhr.responseText ?? '');
    }
    catch {
      // Not JSON: the status says enough.
    }

    finish(new HttpStatusError(xhr.status, body));
  };

  xhr.onerror = (): void => finish(new AppError(AppErrorCode.NETWORK_ERROR, 'Network request failed'));
  xhr.ontimeout = (): void => finish(new AppError(AppErrorCode.NETWORK_ERROR, 'Network request timed out'));
  xhr.onabort = (): void => finish(abortError());
  signal?.addEventListener('abort', onAbort, { once: true });
  xhr.send(null);
});

export const xhrSseTransport = createXhrSseTransport();
