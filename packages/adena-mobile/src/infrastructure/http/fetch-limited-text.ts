export interface LimitedTextOptions {
  maxBytes: number;
  timeoutMs: number;
}

const HEADERS_RECEIVED = 2;
const LOADING = 3;
const DONE = 4;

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
// while the body streams in (Content-Length may lie or be absent); either aborts the request.
// XMLHttpRequest is used because React Native's fetch only exposes the body once it is complete.
export const fetchLimitedText = (url: string, { maxBytes, timeoutMs }: LimitedTextOptions): Promise<string> => new Promise((resolve, reject) => {
  const xhr = new XMLHttpRequest();
  let settled = false;

  const fail = (reason: string): void => {
    if (settled) {
      return;
    }

    settled = true;
    clearTimeout(timer);
    xhr.abort();
    reject(new Error(`${reason}: ${url}`));
  };

  const timer = setTimeout(() => fail('Timed out loading'), timeoutMs);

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
    else if (xhr.readyState === LOADING) {
      if (xhr.responseText.length > maxBytes) {
        fail('Too large');
      }
    }
    else if (xhr.readyState === DONE) {
      const text = xhr.responseText;

      if (!isSuccess(xhr.status)) {
        fail(`Status ${xhr.status} loading`);
      }
      else if (exceedsBytes(text, maxBytes)) {
        fail('Too large');
      }
      else {
        settled = true;
        clearTimeout(timer);
        resolve(text);
      }
    }
  };

  // Listening for progress also makes React Native deliver the body in chunks as it arrives.
  xhr.onprogress = (event: ProgressEvent): void => {
    if (event.loaded > maxBytes) {
      fail('Too large');
    }
  };

  xhr.onerror = (): void => fail('Failed loading');
  xhr.onabort = (): void => fail('Aborted loading');
  xhr.ontimeout = (): void => fail('Timed out loading');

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
