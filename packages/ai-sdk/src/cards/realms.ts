import { asRecord, isLabel } from '../guards';
import { httpsUrl } from './exchanges';
import { isLine } from './input-request';
import { CardParser } from './parser';

/** `verified`: in the service's catalog. `look_alike`: not in it, though the name resembles one. Null: only exists. */
export type RealmStatus = 'verified' | 'look_alike' | null;

export interface RealmNextStep {
  title: string;
  reason: string;
  /** What choosing it sends. */
  prompt: string;
}

export interface RealmsCard {
  kind: 'realms';
  /** Realms the chain has. A null `app` only means that no app is registered for the path. */
  items: { path: string; app: string | null; status?: RealmStatus }[];
  /** Requested paths the chain does not have. Never link them. */
  notFound: string[];
  /** Why the card is shown. `not_found`: the items are similar realms. */
  purpose?: 'info' | 'choose' | 'not_found';
  /** The pending request without its wrong path; a chosen realm completes it. */
  request?: string;
  /** Only https pages set by the service's operator. */
  links?: { website?: string; docs?: string };
  next?: RealmNextStep[];
}

const REALM_PATH = /^gno\.land\/r(?:\/[a-zA-Z0-9_-]+)+$/;
const MAX_ITEMS = 20;
const MAX_NEXT = 2;
const PURPOSES = ['info', 'choose', 'not_found'] as const;
const STATUSES = ['verified', 'look_alike', null] as const;

const parseLinks = (input: unknown): RealmsCard['links'] => {
  const record = asRecord(input);
  const website = isLine(record?.website) ? httpsUrl(record?.website) : null;
  const docs = isLine(record?.docs) ? httpsUrl(record?.docs) : null;
  return website || docs ? { ...(website && { website }), ...(docs && { docs }) } : undefined;
};

const parseNext = (input: unknown): RealmNextStep[] =>
  (Array.isArray(input) ? input : [])
    .map((step): RealmNextStep | null => {
      const { title, reason, prompt } = asRecord(step) ?? {};
      return isLine(title) && isLine(reason) && isLine(prompt) ? { title, reason, prompt } : null;
    })
    .filter((step): step is RealmNextStep => step !== null)
    .slice(0, MAX_NEXT);

export const parseRealms: CardParser<RealmsCard> = (artifact) => {
  const { items: input, not_found: notFound } = artifact;
  if (!Array.isArray(input) || !Array.isArray(notFound) || !notFound.every(path => isLabel(path))) return null;
  const count = input.length + notFound.length;
  if (count === 0 || count > MAX_ITEMS) return null;
  const items: RealmsCard['items'] = [];
  for (const item of input) {
    const { path, app, status: rawStatus } = asRecord(item) ?? {};
    if (!isLabel(path) || !REALM_PATH.test(path) || (app !== null && !isLabel(app))) return null;
    const status = STATUSES.find(known => known === rawStatus);
    items.push({ path, app, ...(status !== undefined && { status }) });
  }
  const purpose = PURPOSES.find(known => known === artifact.purpose);
  const request = isLine(artifact.request, 1000) ? artifact.request : null;
  const links = parseLinks(artifact.links);
  const next = parseNext(artifact.next);
  return {
    kind: 'realms',
    items,
    notFound,
    ...(purpose && { purpose }),
    ...(request && { request }),
    ...(links && { links }),
    ...(next.length > 0 && { next }),
  };
};
