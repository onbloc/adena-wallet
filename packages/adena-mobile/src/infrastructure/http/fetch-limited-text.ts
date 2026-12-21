export interface LimitedTextOptions {
  maxBytes: number;
  timeoutMs: number;
  signal?: AbortSignal;
}

const HEADERS_RECEIVED = 2;
const LOADING = 3;

const isSuccess = (status: number): boolean => status >= 200 && status < 300;

// The text is counted as UTF-8, which is never smaller than the bytes the transport read for
// UTF-8, single-byte and multi-byte legacy charsets (invalid input decodes to U+FFFD, three bytes
// counted for one read). Only UTF-16 and UTF-32 bodies would be undercounted, so they are refused.
const WIDE_CHARSET = /charset\s*=\s*["']?\s*(?:utf-?(?:16|32)|ucs-?[24]|unicode)/i;

// Counts the UTF-8 size of a growing text, each part once, stopping once past the limit.
const createByteCounter = (maxBytes: number): ((text: string) => boolean) => {
  let counted = 0;
  let bytes = 0;

  return (text) => {
    // A UTF-16 unit is never more than one byte, so this length alone proves the limit is passed.
    if (text.length > maxBytes) {
      return true;
    }

    let index = counted;

    for (; index < text.length && bytes <= maxBytes; index++) {
      const code = text.charCodeAt(index);

      if (code < 0x80) {
        bytes += 1;
      }
      else if (code < 0x800) {
        bytes += 2;
      }
      else if (code >= 0xd800 && code <= 0xdbff) {
        // Its pair may arrive in the next chunk.
        if (index + 1 >= text.length) {
          break;
        }

        bytes += 4;
        index += 1;
      }
      else {
        bytes += 3;
      }
    }

    counted = index;

    return bytes > maxBytes;
  };
};

// GETs a text body from an untrusted host with a total deadline and a size cap checked
// on the bytes received while the body streams in (Content-Length may lie or be absent); either aborts the request,
// as does the optional signal. XMLHttpRequest is used because React Native's fetch only
// exposes the body once it is complete.
export const fetchLimitedText = (url: string, { maxBytes, timeoutMs, signal }: LimitedTextOptions): Promise<string> => new Promise((resolve, reject) => {
  if (signal?.aborted) {
    reject(new Error(`Cancelled loading: ${url}`));

    return;
  }

  const xhr = new XMLHttpRequest();
  const exceedsBytes = createByteCounter(maxBytes);
  let settled = false;

  const finish = (): boolean => {
    if (settled) {
      return false;
    }

    settled = true;
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);

    return true;
  };

  const fail = (reason: string): void => {
    if (finish()) {
      xhr.abort();
      reject(new Error(`${reason}: ${url}`));
    }
  };

  function cancel(): void {
    fail('Cancelled loading');
  }

  const timer = setTimeout(() => fail('Timed out loading'), timeoutMs);

  signal?.addEventListener('abort', cancel);

  xhr.onreadystatechange = (): void => {
    if (settled) {
      return;
    }

    if (xhr.readyState === HEADERS_RECEIVED) {
      const declared = Number(xhr.getResponseHeader('Content-Length'));

      if (!isSuccess(xhr.status)) {
        fail(`Status ${xhr.status} loading`);
      }
      else if (WIDE_CHARSET.test(xhr.getResponseHeader('Content-Type') ?? '')) {
        fail('Unsupported charset');
      }
      else if (Number.isFinite(declared) && declared > maxBytes) {
        fail('Too large');
      }
    }
    else if (xhr.readyState === LOADING && exceedsBytes(xhr.responseText)) {
      fail('Too large');
    }
  };

  // Listening for progress also makes React Native deliver the body in chunks as it arrives.
  // Its `loaded` can lag behind (Android reports the count from before the body was read),
  // so the size is also counted on the text received.
  xhr.onprogress = (event: ProgressEvent): void => {
    if (event.loaded > maxBytes || (!settled && exceedsBytes(xhr.responseText))) {
      fail('Too large');
    }
  };

  // Only `load` means the body is whole: on a dropped connection React Native first reports
  // DONE with the error message as the body, then fires `error`.
  xhr.onload = (): void => {
    const text = xhr.responseText;

    if (!isSuccess(xhr.status)) {
      fail(`Status ${xhr.status} loading`);
    }
    else if (exceedsBytes(text)) {
      fail('Too large');
    }
    else if (finish()) {
      resolve(text);
    }
  };

  xhr.onerror = (): void => fail('Failed loading');
  xhr.onabort = (): void => fail('Aborted loading');
  xhr.ontimeout = (): void => fail('Timed out loading');
  xhr.onloadend = (): void => fail('Failed loading');

  try {
    xhr.open('GET', url);
    xhr.responseType = 'text';
    // Untrusted hosts get no cookies.
    xhr.withCredentials = false;
    xhr.send();
  }
  catch {
    fail('Failed loading');
  }
});
