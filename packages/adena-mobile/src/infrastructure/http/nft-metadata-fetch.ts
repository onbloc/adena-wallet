import { MetadataFetcher, MetadataFetchResult } from '../../utils/nft-artwork';

const MAX_METADATA_CHARS = 256 * 1024;
const TIMEOUT_MS = 8_000;
const HEADERS_RECEIVED = 2;
const DONE = 4;

// Reads token metadata from an address chosen by a token's issuer: bounded in time and size, JSON only.
// XHR rather than fetch, because React Native's fetch has no streaming body: the size is checked as data arrives
// and the request is dropped once it exceeds the bound. An image answer stops after the headers.
// React Native may lack Promise.withResolvers, so the executor form stays.
export const fetchNftMetadata: MetadataFetcher = url => new Promise<MetadataFetchResult>((resolve) => {
  const xhr = new XMLHttpRequest();
  let settled = false;
  const finish = (result: MetadataFetchResult): void => {
    if (settled) {
      return;
    }

    settled = true;
    clearTimeout(timer);

    if (xhr.readyState !== DONE) {
      xhr.abort();
    }

    resolve(result);
  };
  const timer = setTimeout(() => finish(null), TIMEOUT_MS);

  try {
    xhr.open('GET', url);
    xhr.responseType = 'text';
    xhr.setRequestHeader('Accept', 'application/json, image/*;q=0.5');
    xhr.onreadystatechange = (): void => {
      if (xhr.readyState !== HEADERS_RECEIVED) {
        return;
      }

      if (xhr.status < 200 || xhr.status >= 300) {
        finish(null);
      }
      else if (/^image\//i.test(xhr.getResponseHeader('content-type') ?? '')) {
        finish({ image: true });
      }
      // A header that already exceeds the bound saves reading the body.
      else if (Number(xhr.getResponseHeader('content-length')) > MAX_METADATA_CHARS) {
        finish(null);
      }
    };

    xhr.onprogress = (): void => {
      if ((xhr.responseText?.length ?? 0) > MAX_METADATA_CHARS) {
        finish(null);
      }
    };

    xhr.onload = (): void => {
      try {
        finish(xhr.status >= 200 && xhr.status < 300 ? { json: JSON.parse(xhr.responseText) } : null);
      }
      catch {
        finish(null);
      }
    };

    xhr.onerror = (): void => finish(null);
    xhr.ontimeout = (): void => finish(null);
    xhr.onabort = (): void => finish(null);
    xhr.send();
  }
  catch {
    finish(null);
  }
});
