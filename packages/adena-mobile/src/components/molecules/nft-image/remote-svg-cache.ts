// Loaded artwork of remote SVGs, so a card mounted again (e.g. lifted above the
// long-press menu) draws what is already on screen instead of fetching it anew.
const MAX_ENTRIES = 32;
const loaded = new Map<string, string>();
const loading = new Map<string, Promise<string>>();

export const getLoadedSvg = (uri: string): string | undefined => loaded.get(uri);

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
      loaded.delete(uri);
      loaded.set(uri, xml);

      if (loaded.size > MAX_ENTRIES) {
        const oldest = loaded.keys().next().value;

        if (oldest !== undefined) {
          loaded.delete(oldest);
        }
      }

      return xml;
    })
    .finally(() => loading.delete(uri));

  loading.set(uri, request);

  return request;
};

export const clearLoadedSvgsForTest = (): void => {
  loaded.clear();
  loading.clear();
};
