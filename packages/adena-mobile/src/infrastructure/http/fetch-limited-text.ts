export interface LimitedTextOptions {
  maxBytes: number;
  timeoutMs: number;
  signal?: AbortSignal;
}

const HEADERS_RECEIVED = 2;
const LOADING = 3;

const isSuccess = (status: number): boolean => status >= 200 && status < 300;

// UTF-8 size, stopping once it passes the limit.
const exceedsBytes = (text: string, maxBytes: number): boolean => {
  if (text.length > maxBytes) {
    return true;
  }

  let bytes = 0;

  for (let index = 0; index < text.length && bytes <= maxBytes; index++) {
    const code = text.charCodeAt(index);

    if (code < 0x80) {
      bytes += 1;
    }
    else if (code < 0x800) {
      bytes += 2;
    }
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      index += 1;
    }
    else {
      bytes += 3;
    }
  }

  return bytes > maxBytes;
};

// GETs a text body from an untrusted host with a total deadline and a size cap checked
// while the body streams in (Content-Length may lie or be absent); either aborts the request,
// as does the optional signal. XMLHttpRequest is used because React Native's fetch only
// exposes the body once it is complete.
export const fetchLimitedText = (url: string, { maxBytes, timeoutMs, signal }: LimitedTextOptions): Promise<string> => new Promise((resolve, reject) => {
  if (signal?.aborted) {
    reject(new Error(`Cancelled loading: ${url}`));

    return;
  }

  const xhr = new XMLHttpRequest();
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
      else if (Number.isFinite(declared) && declared > maxBytes) {
        fail('Too large');
      }
    }
    else if (xhr.readyState === LOADING && xhr.responseText.length > maxBytes) {
      fail('Too large');
    }
  };

  // Listening for progress also makes React Native deliver the body in chunks as it arrives.
  xhr.onprogress = (event: ProgressEvent): void => {
    if (event.loaded > maxBytes) {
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
    else if (exceedsBytes(text, maxBytes)) {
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
