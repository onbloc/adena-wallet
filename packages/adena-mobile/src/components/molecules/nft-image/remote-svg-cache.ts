import { fetchLimitedText } from '../../../infrastructure/http/fetch-limited-text';
import { MAX_SVG_BYTES, parseSafeSvg } from '../../../utils/safe-svg';

// Loaded artwork of remote SVGs, so a card mounted again (e.g. lifted above the
// long-press menu) draws what is already on screen instead of fetching it anew.
const MAX_UNUSED_ENTRIES = 32;
// A host that never finishes the body must not keep the artwork loading forever.
const SVG_LOAD_TIMEOUT_MS = 15_000;

const loaded = new Map<string, string>();
const loading = new Map<string, Promise<string>>();
// Mounted images per URI; their artwork is never evicted while they show it.
const users = new Map<string, number>();

// Drops the oldest entries no mounted image uses, beyond the limit.
const trim = (): void => {
  let unused = [...loaded.keys()].filter(uri => !users.has(uri)).length;

  for (const uri of loaded.keys()) {
    if (unused <= MAX_UNUSED_ENTRIES) {
      return;
    }

    if (!users.has(uri)) {
      loaded.delete(uri);
      unused -= 1;
    }
  }
};

export const getLoadedSvg = (uri: string): string | undefined => loaded.get(uri);

// Keeps the URI's artwork cached while the returned release has not been called.
export const retainSvg = (uri: string): (() => void) => {
  users.set(uri, (users.get(uri) ?? 0) + 1);

  return () => {
    const count = (users.get(uri) ?? 1) - 1;

    if (count > 0) {
      users.set(uri, count);
    }
    else {
      users.delete(uri);
    }

    trim();
  };
};

// Fetches once per URI, shares an in-flight request, and keeps only successes so a retry fetches again.
export const loadSvg = (uri: string): Promise<string> => {
  const hit = loaded.get(uri);

  if (hit !== undefined) {
    return Promise.resolve(hit);
  }

  const pending = loading.get(uri);

  if (pending) {
    return pending;
  }

  const request = fetchLimitedText(uri, { maxBytes: MAX_SVG_BYTES, timeoutMs: SVG_LOAD_TIMEOUT_MS })
    .then((xml) => {
      // A 200 without a whole, drawable <svg> document (blank body, HTML error page, a
      // truncated or over-complex download) is a failed load: it is not cached, so a retry refetches.
      // The markup is kept rather than the parsed tree, which is far larger.
      if (parseSafeSvg(xml) === null) {
        throw new Error(`No drawable SVG in ${uri}`);
      }

      loaded.delete(uri);
      loaded.set(uri, xml);
      trim();

      return xml;
    })
    .finally(() => loading.delete(uri));

  loading.set(uri, request);

  return request;
};

export const clearLoadedSvgsForTest = (): void => {
  loaded.clear();
  loading.clear();
  users.clear();
};
