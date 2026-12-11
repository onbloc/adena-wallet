import { parse } from 'react-native-svg';

// Loaded artwork of remote SVGs, so a card mounted again (e.g. lifted above the
// long-press menu) draws what is already on screen instead of fetching it anew.
const MAX_UNUSED_ENTRIES = 32;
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

// Forgets artwork that could not be drawn, so a retry fetches it again.
export const evictLoadedSvg = (uri: string, xml: string): void => {
  if (loaded.get(uri) === xml) {
    loaded.delete(uri);
  }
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

  const request = fetch(uri)
    .then(async (response) => {
      if (!response.ok) {
        throw new Error(`Failed to load ${uri}: ${response.status}`);
      }

      return response.text();
    })
    .then((xml) => {
      // A 200 without a drawable <svg> root (blank body, HTML error page) is a
      // failed load: it renders nothing and must not be cached, so a retry refetches.
      if (parse(xml)?.tag !== 'svg') {
        throw new Error(`No SVG root in ${uri}`);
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
