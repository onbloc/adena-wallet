// Popups that answered their request and only show its result until the user
// closes them. They hold no pending approval, so a new request leaves them open.
// Kept in session storage so a restarted service worker still knows them.
const SETTLED_RESULT_POPUPS_KEY = 'SETTLED_RESULT_POPUPS';

// Every read and write of the list runs in order. The window inventory is taken
// inside the same step as the pruning, so a popup that settles meanwhile is
// added after it and never pruned by an older inventory.
let queue: Promise<unknown> = Promise.resolve();

// Settled in this worker, possibly not written yet. Read when each popup is
// judged, so a cleanup already holding an inventory sees an answer accepted since.
const settledInThisWorker = new Set<number>();

const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
  const next = queue.then(task);
  queue = next.catch(() => undefined);
  return next;
};

const readIds = async (): Promise<number[]> => {
  const stored = (await chrome.storage.session.get(SETTLED_RESULT_POPUPS_KEY))[
    SETTLED_RESULT_POPUPS_KEY
  ];
  return Array.isArray(stored) ? stored.filter((id): id is number => typeof id === 'number') : [];
};

const writeIds = async (ids: number[]): Promise<void> => {
  if (ids.length > 0) {
    await chrome.storage.session.set({ [SETTLED_RESULT_POPUPS_KEY]: ids });
    return;
  }
  await chrome.storage.session.remove(SETTLED_RESULT_POPUPS_KEY);
};

const updateIds = (update: (ids: number[]) => number[]): Promise<void> =>
  enqueue(async () => {
    const ids = await readIds();
    const updated = update(ids);
    if (updated.length !== ids.length || updated.some((id, index) => id !== ids[index])) {
      await writeIds(updated);
    }
  });

export const keepSettledResultPopup = (windowId: number): void => {
  if (settledInThisWorker.has(windowId)) {
    return;
  }
  settledInThisWorker.add(windowId);
  updateIds(ids => (ids.includes(windowId) ? ids : [...ids, windowId])).catch(() => undefined);
  const forget = (removedId: number): void => {
    if (removedId === windowId) {
      settledInThisWorker.delete(windowId);
      updateIds(ids => ids.filter(id => id !== windowId)).catch(() => undefined);
      chrome.windows.onRemoved.removeListener(forget);
    }
  };
  chrome.windows.onRemoved.addListener(forget);
};

/**
 * Clears session storage for auto-lock but keeps the settled result popups:
 * those windows still show their result and hold no approval. The stored list
 * is taken into worker memory first, which every popup check reads, so a
 * cleanup that reads the emptied storage still sees them. After the clear the
 * list is written back together with every settlement in memory, so one
 * written around the clear is not lost. The lock never waits for the queue or a
 * window lookup.
 */
export const clearSessionStorageKeepingSettledPopups = async (): Promise<void> => {
  const stored = await readIds().catch((): number[] => []);
  stored.forEach(keepSettledResultPopup);
  await chrome.storage.session.clear();
  // Written at once too, so a worker stopped before the queue gets to it keeps the list.
  await writeIds([...settledInThisWorker]).catch(() => undefined);
  updateIds((ids) => {
    const missing = [...settledInThisWorker].filter(id => !ids.includes(id));
    return missing.length > 0 ? [...ids, ...missing] : ids;
  }).catch(() => undefined);
};

export interface PopupInventory {
  windows: chrome.windows.Window[];
  settled: Set<number>;
}

/**
 * Lists the open windows with the settled result popups among them. Ids of
 * windows that no longer exist (closed while the worker was stopped) are
 * dropped. An unreadable list counts every other popup as pending.
 */
export const readPopupInventory = (): Promise<PopupInventory> =>
  enqueue(async () => {
    const windows = await chrome.windows.getAll({ populate: true });
    let open: number[] = [];
    try {
      const ids = await readIds();
      open = ids.filter(id => windows.some(window => window.id === id));
      if (open.length !== ids.length) {
        await writeIds(open);
      }
    }
    catch {
      // Unreadable: only the popups settled in this worker are known.
    }
    return { windows, settled: new Set(open) };
  });

export const isPendingApprovalPopup = (window: chrome.windows.Window, settled: Set<number>): boolean =>
  window.type === 'popup'
  && (window.id === undefined || (!settled.has(window.id) && !settledInThisWorker.has(window.id)));
