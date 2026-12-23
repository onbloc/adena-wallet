import { fetchLimitedText } from '../../../infrastructure/http/fetch-limited-text';
import { MAX_SVG_BYTES, parseSafeSvg } from '../../../utils/safe-svg';

// Loaded artwork of remote SVGs, so a card mounted again (e.g. lifted above the
// long-press menu) draws what is already on screen instead of fetching it anew.
const MAX_UNUSED_ENTRIES = 32;
// A host that never finishes the body must not keep the artwork loading forever. The
// deadline starts when the load is requested, so waiting for a download slot counts too.
const SVG_LOAD_TIMEOUT_MS = 15_000;
// Bounds the bodies held in memory at once when many large SVGs are on screen.
const MAX_CONCURRENT_LOADS = 4;

const loaded = new Map<string, string>();
const loading = new Map<string, { request: Promise<string>; controller: AbortController }>();
// Mounted images per URI; their artwork is never evicted while they show it.
const users = new Map<string, number>();

let activeLoads = 0;
const waitingLoads: (() => void)[] = [];
// Bumped by the test reset, so slots of loads started before it are not returned twice.
let generation = 0;

// Waits for a free download slot; a cancelled wait gives up its place in the queue.
const takeSlot = (signal: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
  const start = (): void => {
    signal.removeEventListener('abort', leave);
    activeLoads += 1;
    resolve();
  };

  function leave(): void {
    const index = waitingLoads.indexOf(start);

    if (index >= 0) {
      waitingLoads.splice(index, 1);
    }

    reject(new Error('Cancelled'));
  }

  if (activeLoads < MAX_CONCURRENT_LOADS) {
    start();

    return;
  }

  waitingLoads.push(start);
  signal.addEventListener('abort', leave);
});

const freeSlot = (slotGeneration: number): void => {
  if (slotGeneration !== generation) {
    return;
  }

  activeLoads -= 1;
  waitingLoads.shift()?.();
};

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

// Forgets artwork that failed to draw, so a retry fetches it again; a newer copy stays.
export const evictSvg = (uri: string, xml: string): void => {
  if (loaded.get(uri) === xml) {
    loaded.delete(uri);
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

      // No mounted image needs the download any more; a later mount starts a new one.
      const pending = loading.get(uri);

      if (pending) {
        loading.delete(uri);
        pending.controller.abort();
      }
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
    return pending.request;
  }

  const controller = new AbortController();
  const slotGeneration = generation;
  const deadline = Date.now() + SVG_LOAD_TIMEOUT_MS;
  // Aborting leaves the queue without starting, or cancels the download in progress.
  const timer = setTimeout(() => controller.abort(), SVG_LOAD_TIMEOUT_MS);
  const request: Promise<string> = takeSlot(controller.signal)
    .then(() => fetchLimitedText(uri, { maxBytes: MAX_SVG_BYTES, timeoutMs: Math.max(1, deadline - Date.now()), signal: controller.signal })
      .finally(() => freeSlot(slotGeneration)))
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
    .finally(() => {
      clearTimeout(timer);

      if (loading.get(uri)?.request === request) {
        loading.delete(uri);
      }
    });

  loading.set(uri, { request, controller });

  return request;
};

export const clearLoadedSvgsForTest = (): void => {
  loading.forEach(pending => pending.controller.abort());
  loaded.clear();
  loading.clear();
  users.clear();
  generation += 1;
  activeLoads = 0;
  waitingLoads.length = 0;
};
