import { closeUnlessSidePanel } from '@common/utils/side-panel';
import type { RouteParams, RoutePath } from '@types';

import { holdsPrivateKey, holdsSeedPhrase } from './secret-text';

const TAB_QUERY = 'view=tab';
const HANDOFF_KEY = 'ADENA_AI_TAB_HANDOFF';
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

export const isAiTab = (): boolean =>
  typeof window !== 'undefined' && window.location.search === `?${TAB_QUERY}`;

/** Opens the AI screen as a full page. A popup closes, the side panel stays. */
export const openAiTab = async ({ text, ...handoff }: AiTabHandoff): Promise<void> => {
  // What may be a secret is written nowhere.
  const kept = holdsSeedPhrase(text) || holdsPrivateKey(text) ? '' : text;
  // Written first: the popup is gone once the tab has the focus.
  await chrome.storage.session.set({ [HANDOFF_KEY]: { ...handoff, text: kept, at: Date.now() } });
  await chrome.tabs.create({ url: chrome.runtime.getURL(`popup.html?${TAB_QUERY}#${handoff.path}`) });
  closeUnlessSidePanel();
};

/** Read once, by the tab it was opened for. */
export const takeAiTabHandoff = async (accountKey: string, path: string): Promise<AiTabHandoff | null> => {
  if (!isAiTab()) return null;
  const value = (await chrome.storage.session.get(HANDOFF_KEY))[HANDOFF_KEY] as
    (AiTabHandoff & { at: number }) | undefined;
  if (!value) return null;
  await chrome.storage.session.remove(HANDOFF_KEY);
  return value.accountKey === accountKey && value.path === path && Date.now() - value.at < HANDOFF_AGE_MS
    ? value
    : null;
};
