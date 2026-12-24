import { closeUnlessSidePanel } from '@common/utils/side-panel';
import type { RouteParams, RoutePath } from '@types';

import { holdsPrivateKey, holdsSeedPhrase } from './secret-text';

const HANDOFF_PREFIX = 'ADENA_AI_TAB_HANDOFF:';
const HANDOFF_AGE_MS = 60_000;

/** What a new tab takes over from the page that opened it. */
export interface AiTabHandoff {
  /** The account and network it belongs to. */
  accountKey: string;
  path: string;
  /** What is typed and not sent. */
  text: string;
  state?: RouteParams[RoutePath.AiChat];
}

const tabParams = (): URLSearchParams =>
  new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);

export const isAiTab = (): boolean => tabParams().get('view') === 'tab';

type StoredHandoff = AiTabHandoff & { at: number };

const isFresh = ({ at }: StoredHandoff): boolean => Date.now() - at < HANDOFF_AGE_MS;

/** A tab that was closed before it read leaves its entry behind. */
const dropStaleHandoffs = async (): Promise<void> => {
  const stale = Object.entries(await chrome.storage.session.get(null))
    .filter(([key, value]) => key.startsWith(HANDOFF_PREFIX) && !isFresh(value as StoredHandoff))
    .map(([key]) => key);
  if (stale.length > 0) await chrome.storage.session.remove(stale);
};

/** Opens the AI screen as a full page. A popup closes, the side panel stays. */
export const openAiTab = async ({ text, ...handoff }: AiTabHandoff): Promise<void> => {
  // What may be a secret is written nowhere.
  const kept = holdsSeedPhrase(text) || holdsPrivateKey(text) ? '' : text;
  // Each tab has its own entry, so another AI tab cannot take it.
  const id = crypto.randomUUID();
  await dropStaleHandoffs();
  // Written first: the popup is gone once the tab has the focus.
  await chrome.storage.session.set({ [HANDOFF_PREFIX + id]: { ...handoff, text: kept, at: Date.now() } });
  await chrome.tabs.create({ url: chrome.runtime.getURL(`popup.html?view=tab&handoff=${id}#${handoff.path}`) });
  closeUnlessSidePanel();
};

/** Read once, by the tab it was opened for, on the account and screen it was left for. */
export const takeAiTabHandoff = async (accountKey: string, path: string): Promise<AiTabHandoff | null> => {
  const id = tabParams().get('handoff');
  if (!isAiTab() || !id) return null;
  const key = HANDOFF_PREFIX + id;
  const value = (await chrome.storage.session.get(key))[key] as StoredHandoff | undefined;
  if (!value || value.accountKey !== accountKey || value.path !== path) return null;
  await chrome.storage.session.remove(key);
  return isFresh(value) ? value : null;
};
