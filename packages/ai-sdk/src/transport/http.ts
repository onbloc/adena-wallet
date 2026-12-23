import { abortError, raceAbort, throwIfAborted } from './abort';
import { AiServiceError, errorFromResponse } from './errors';

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface HttpRequest {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  token?: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export interface HttpTransport {
  json(path: string, request?: HttpRequest): Promise<unknown>;
  stream(path: string, request?: HttpRequest): Promise<AsyncGenerator<Uint8Array, void, undefined>>;
}

export interface HttpTransportOptions {
  baseUrl: string;
  fetch: FetchLike;
  now: () => number;
  requestTimeoutMs: number;
  /** The server sends keepalive comments, so a silent stream is a dead connection. */
  streamIdleTimeoutMs: number;
}

/** Encodes an id for a path. URL parsing would resolve dot segments to another endpoint. */
export const pathSegment = (id: string): string => {
  if (!id || id === '.' || id === '..') throw new AiServiceError('rejected', 'Invalid id');
  return encodeURIComponent(id);
};

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

const normalizeBaseUrl = (baseUrl: string): string => {
  const url = new URL(baseUrl);
  const isLocal = url.protocol === 'http:' && LOCAL_HOSTS.includes(url.hostname);
  if ((url.protocol !== 'https:' && !isLocal) || url.username || url.password || url.search || url.hash) {
    throw new Error('The AI service URL must be a plain https URL (http only for localhost)');
  }
  return url.href.replace(/\/+$/, '');
};

export const createHttpTransport = (options: HttpTransportOptions): HttpTransport => {
  const { fetch: fetchImpl, now, requestTimeoutMs, streamIdleTimeoutMs } = options;
  const baseUrl = normalizeBaseUrl(options.baseUrl);

  /** Runs one request under a controller that the caller's signal or a timeout aborts. */
  const open = async (
    path: string,
    { method = 'GET', body, token, headers, signal }: HttpRequest,
  ): Promise<{ response: Response; controller: AbortController; release: () => void; fail: (cause: unknown) => Error }> => {
    throwIfAborted(signal);
    const controller = new AbortController();
    const onAbort = (): void => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(onAbort, requestTimeoutMs);
    const release = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const fail = (cause: unknown): Error => {
      if (signal?.aborted) return abortError();
      return cause instanceof AiServiceError
        ? cause
        : new AiServiceError('network', 'Could not reach the AI service', { cause });
    };

    try {
      const response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: {
          ...headers,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
      });
      if (!response.ok) {
        response.body?.cancel().catch(() => undefined);
        throw errorFromResponse(response, now());
      }
      return { response, controller, release, fail };
    }
    catch (cause) {
      release();
      throw fail(cause);
    }
  };

  const transport: HttpTransport = {
    json: async (path, request = {}) => {
      const { response, release, fail } = await open(path, request);
      try {
        const text = await response.text();
        if (text === '') return null;
        try {
          return JSON.parse(text) as unknown;
        }
        catch (cause) {
          throw new AiServiceError('invalid_response', 'The AI service sent invalid JSON', { cause });
        }
      }
      catch (cause) {
        throw fail(cause);
      }
      finally {
        release();
      }
    },

    stream: async (path, request = {}) => {
      const { signal } = request;
      const { response, controller, release, fail } = await open(path, {
        ...request,
        headers: { ...request.headers, Accept: 'text/event-stream' },
      });
      release();
      const reader = response.body?.getReader();
      if (!reader || !response.headers.get('Content-Type')?.toLowerCase().startsWith('text/event-stream')) {
        controller.abort();
        throw new AiServiceError('invalid_response', 'The AI service did not send an event stream');
      }

      return (async function* (): AsyncGenerator<Uint8Array, void, undefined> {
        const onAbort = (): void => controller.abort();
        signal?.addEventListener('abort', onAbort, { once: true });
        try {
          while (true) {
            throwIfAborted(signal);
            const timer = setTimeout(onAbort, streamIdleTimeoutMs);
            let result;
            try {
              result = await raceAbort(reader.read(), controller.signal);
            }
            catch (cause) {
              throw fail(cause);
            }
            finally {
              clearTimeout(timer);
            }
            if (result.done) return;
            yield result.value;
          }
        }
        finally {
          signal?.removeEventListener('abort', onAbort);
          controller.abort();
        }
      })();
    },
  };
  return transport;
};
