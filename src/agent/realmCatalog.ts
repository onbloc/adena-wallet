import { canonicalArgument, isSupportedParameterType, MAX_REALM_CALL_ARGS, realmPaths, type RealmChoice } from './realmCall';

// A catalog is host data: the realm functions the assistant may propose when a request names no
// realm. It is the allow-list. The model only picks entries; the indexed signature must still
// match before anything is proposed, and the user confirms the exact function before any call.

export type RealmActionParam = {
  name: string;
  type: string;
  /** Shown to the user when a value is missing, e.g. `your vote`. */
  hint?: string;
  /**
   * A closed set of values. The call may carry only one of them, and the user must have written
   * exactly one of them, by value or by alias, in any language: "against" or "반대" for `NO`.
   */
  choices?: readonly RealmChoice[];
  /**
   * A value the catalog sets: the user is not asked for it, the model is not shown it, and the call
   * carries exactly this value (for example the spender of an approval that belongs to one realm).
   * The proposal tells the user what it is.
   */
  preset?: string;
};

export type RealmAction = {
  /** Stable key the model selects by. */
  id: string;
  /** What the user sees: a short name of the action. */
  title: string;
  /** One sentence on what the call does; shown with the proposal. */
  description: string;
  path: string;
  func: string;
  /** The parameters after `cur realm`. When set, the indexed signature must match exactly. */
  params?: readonly RealmActionParam[];
  /**
   * Words, in any language, that name this action. At least one must be in the request, or the
   * action is not proposed; the model that checks the fit is also told them. Without keywords the
   * action is checked by the model alone.
   */
  keywords?: readonly string[];
  /**
   * The id of the action that has to come first, such as the approval this call needs. A request for
   * this action is proposed as the two steps, prepared one at a time: the second is offered once the
   * first is prepared, and needs its own confirmation. A chain has at most `MAX_CHAIN_STEPS` steps.
   */
  needs?: string;
  /**
   * Requests that work for this action, as a user would write them; the capability list shows them.
   * Written in the language of the user, like `title` and `description`.
   */
  examples?: { en?: readonly string[]; ko?: readonly string[] };
};

/**
 * Where proposals come from. `find` narrows the actions a request may mean; a static list, a
 * search service or an on-chain registry can all stand behind it. Whatever it returns is trusted
 * as the host's own allow-list, so it must never be fed from indexer or user text.
 */
export interface RealmCatalog {
  find(query: string, options?: { signal?: AbortSignal }): readonly RealmAction[] | Promise<readonly RealmAction[]>;
  /** The action with this id, for the first step of a chain; undefined when there is none. */
  resolve(id: string): RealmAction | undefined | Promise<RealmAction | undefined>;
  /**
   * Every action, for the capability list ("what can you do?"). Optional: without it the catalog's
   * actions are proposed as before but not listed.
   */
  list?(): readonly RealmAction[] | Promise<readonly RealmAction[]>;
}

/** A chain is an action and the one it needs first. */
export const MAX_CHAIN_STEPS = 2;

/** At most this many candidates reach the model. */
export const MAX_CATALOG_CANDIDATES = 8;

const MAX_CHOICES = 12;
const noControl = (value: string) => !/\p{Cc}/u.test(value);
const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Values canonical for the type, and no word shared by two choices (a shared word could not tell them apart). */
function checkChoices(param: RealmActionParam, fail: (reason: string) => never): void {
  const choices = param.choices ?? [];
  if (choices.length < 1 || choices.length > MAX_CHOICES) fail(`"${param.name}" needs 1-${MAX_CHOICES} choices`);
  const seen = new Set<string>();
  for (const choice of choices) {
    if (canonicalArgument(param.type, choice.value) !== choice.value) fail(`choice "${choice.value}" does not fit ${param.type}`);
    for (const word of [choice.value, ...(choice.aliases ?? [])]) {
      if (!word.trim() || word.length > 40 || !noControl(word)) fail(`choice word "${word}" must be 1-40 characters on one line`);
      if (seen.has(word.toLowerCase())) fail(`"${word}" names more than one choice of "${param.name}"`);
      seen.add(word.toLowerCase());
    }
  }
}

function checkAction(action: RealmAction): void {
  const fail = (reason: string): never => { throw new TypeError(`Invalid realm action "${action.id}": ${reason}`); };
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(action.id)) fail('id must be 1-64 of a-z, 0-9, _ or -');
  if (action.title.length < 1 || action.title.length > 80 || !noControl(action.title)) fail('title must be 1-80 characters on one line');
  if (action.description.length < 1 || action.description.length > 240 || !noControl(action.description)) fail('description must be 1-240 characters on one line');
  const paths = realmPaths(action.path);
  if (paths.length !== 1 || paths[0] !== action.path) fail('path must be one gno.land/r/... realm path');
  if (!/^[A-Z][A-Za-z0-9_]*$/.test(action.func)) fail('func must be an exported function name');
  if (action.params) {
    if (action.params.length > MAX_REALM_CALL_ARGS) fail(`at most ${MAX_REALM_CALL_ARGS} parameters`);
    if (new Set(action.params.map(param => param.name)).size !== action.params.length) fail('parameter names must be distinct');
    for (const param of action.params) {
      if (!identifier.test(param.name) || param.name === '_') fail(`parameter name "${param.name}"`);
      if (!isSupportedParameterType(param.type)) fail(`parameter type "${param.type}" is not supported`);
      if (param.hint !== undefined && (param.hint.length > 80 || !noControl(param.hint))) fail('a hint must be at most 80 characters on one line');
      if (param.choices) checkChoices(param, fail);
      if (param.preset !== undefined) {
        if (canonicalArgument(param.type, param.preset) !== param.preset) fail(`preset of "${param.name}" does not fit ${param.type}`);
        if (param.choices && !param.choices.some(choice => choice.value === param.preset)) fail(`preset of "${param.name}" is not one of its choices`);
      }
    }
  }
  if ((action.keywords?.length ?? 0) > 20 || action.keywords?.some(word => !word.trim() || word.length > 40 || !noControl(word))) fail('at most 20 keywords of 1-40 characters');
}

const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** Keyword hits weigh more than shared words of the title and description. */
function score(action: RealmAction, text: string, requestWords: ReadonlySet<string>): number {
  const lower = text.toLowerCase();
  let total = 0;
  for (const keyword of action.keywords ?? []) if (lower.includes(keyword.trim().toLowerCase())) total += 3;
  for (const word of new Set(words(`${action.title} ${action.description}`))) if (word.length >= 3 && requestWords.has(word)) total++;
  return total;
}

/**
 * A static catalog. A small one is offered whole; a larger one is cut to the entries whose
 * keywords, title or description the request shares, best first, so give every action keywords
 * in the languages users write in.
 */
export function createRealmCatalog(actions: readonly RealmAction[]): RealmCatalog {
  const list = actions.map(action => ({ ...action }));
  for (const action of list) checkAction(action);
  if (new Set(list.map(action => action.id)).size !== list.length) throw new TypeError('Realm action ids must be distinct.');
  const byId = new Map(list.map(action => [action.id, action]));
  for (const action of list) {
    if (action.needs === undefined) continue;
    const first = byId.get(action.needs);
    if (!first) throw new TypeError(`Invalid realm action "${action.id}": needs "${action.needs}", which is not in the catalog`);
    // Two steps at most: the first one ends the chain, and no chain loops back.
    if (first.needs !== undefined) throw new TypeError(`Invalid realm action "${action.id}": a chain has at most ${MAX_CHAIN_STEPS} steps`);
  }
  return {
    resolve: id => byId.get(id),
    list: () => list,
    find(query) {
      if (list.length <= MAX_CATALOG_CANDIDATES) return list;
      const requestWords = new Set(words(query));
      return list
        .map((action, index) => ({ action, index, points: score(action, query, requestWords) }))
        .filter(({ points }) => points > 0)
        .sort((a, b) => b.points - a.points || a.index - b.index)
        .slice(0, MAX_CATALOG_CANDIDATES)
        .map(({ action }) => action);
    },
  };
}
