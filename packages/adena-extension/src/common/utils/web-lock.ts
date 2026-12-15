/**
 * Runs `task` while holding the named Web Lock, which is shared by all of this
 * extension's pages and its worker. Without Web Locks (e.g. tests) it runs at once.
 */
export const runExclusive = <T>(name: string, task: () => Promise<T>): Promise<T> => {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(name, task) : task();
};
