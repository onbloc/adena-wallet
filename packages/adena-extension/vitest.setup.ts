import '@testing-library/jest-dom/vitest';
import './src/common/config/bignumber';

// jsdom does not implement ResizeObserver. Components such as the main token
// balance auto-shrink construct one on mount, so provide a no-op shim.
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
}

// jsdom does not implement Web Locks. One queue per name is enough for a test page.
if (!('locks' in navigator)) {
  const queues = new Map<string, Promise<unknown>>();
  Object.defineProperty(navigator, 'locks', {
    value: {
      request: (name: string, task: () => Promise<unknown>): Promise<unknown> => {
        const next = (queues.get(name) ?? Promise.resolve()).then(task);
        queues.set(name, next.catch(() => undefined));
        return next;
      },
    },
  });
}
