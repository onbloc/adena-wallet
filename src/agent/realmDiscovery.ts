import type { ModelMessage } from 'ai';
import { z } from 'zod';

import type { LLM, Metrics } from '../llm/core';
import { AgentError } from './errors';
import { bareConfirmation, localized } from './localized';
import type { RealmParameter } from './realmCall';
import type { RealmAction } from './realmCatalog';
import { generateStrict } from './requestIntent';

// A request that names no realm: the host catalog narrows it, the model picks entries, the index
// verifies them, and the user confirms one before the existing call path runs. Everything shown
// to the user comes from the catalog and the verified signature, never from model text.

/** A catalog action whose function the index showed to be callable as declared. */
export type RealmTarget = {
  id: string;
  title: string;
  description: string;
  path: string;
  func: string;
  /** The indexed signature at proposal time; a call is refused if it changes before it runs. */
  signature: string;
  params: RealmParameter[];
  hints: Record<string, string>;
};

/** Host-held state between turns: never restored from history or model text. */
export type PendingRealm = {
  /** The user's own words that asked for the action; arguments are grounded in them. */
  request: string;
  targets: RealmTarget[];
  /** The user chose a target; values are what is still missing. */
  confirmed: boolean;
  account: string;
  chainId: string;
};

export const MAX_PROPOSED_ACTIONS = 3;
/** Replies that add values to a confirmed call stay this short in total. */
export const MAX_REALM_REQUEST_LENGTH = 4096;

const SELECT_PROMPT = `Pick the catalog actions that the user's request asks for. Return exactly one JSON object {"ids":[...]}: at most ${MAX_PROPOSED_ACTIONS} ids from the list, best match first, or {"ids":[]} when none fits. Match the action the user wants done, in any language, not a similar-sounding name. Asking what something is, or how it works, matches nothing. Never invent ids and do not execute anything.
Actions (id: title - description):`;

export type RealmSelection = { metrics: Metrics; warnings: string[] } & ({ aborted: true } | { aborted: false; actions: RealmAction[] });

/** The model's choice among the candidates, as the actions themselves: unknown or repeated ids are dropped. */
export async function selectRealmActions(
  llm: LLM,
  text: string,
  candidates: readonly RealmAction[],
  options: { signal?: AbortSignal; contextTokens: number },
): Promise<RealmSelection> {
  const ids = candidates.map(action => action.id);
  const lenient = z.strictObject({ ids: z.array(z.string().max(64)).max(16) });
  const modelSchema = z.strictObject({ ids: z.array(z.enum(ids as [string, ...string[]])).max(MAX_PROPOSED_ACTIONS) });
  const list = candidates.map(action => `- ${action.id}: ${action.title} - ${action.description}`).join('\n');
  const messages: ModelMessage[] = [{ role: 'user', content: text }];
  const result = await generateStrict(llm, { messages, system: `${SELECT_PROMPT}\n${list}` }, lenient, options,
    () => new AgentError('AGENT_REALM_SELECTION_INVALID', 'The model did not return a valid realm action selection.'), undefined, modelSchema);
  if (result.aborted) return result;
  const known = new Map(candidates.map(action => [action.id, action]));
  const chosen = [...new Set(result.value.ids)].flatMap(id => known.get(id) ?? []).slice(0, MAX_PROPOSED_ACTIONS);
  return { ...result, actions: chosen };
}

/** Tells the router that requests for catalog actions are calls even when they name no realm. */
export function catalogRoutingHint(titles: readonly string[] | undefined): string {
  const shown = (titles ?? []).slice(0, 12).map(title => `"${title.replace(/["\n]/g, ' ')}"`);
  const offered = shown.length ? `This wallet also offers these realm actions: ${shown.join('; ')}. ` : 'This wallet also has a catalog of realm actions. ';
  return `${offered}A request to do one of them, or something close, is {"route":"call"} even when it names no realm path; this overrides the rule that sends unsupported actions to chat. Asking what an action is or how it works is not a call.`;
}

export const parameterList = (params: readonly RealmParameter[], hints: Readonly<Record<string, string>> = {}) =>
  params.map(param => `${param.name} (${param.type}${hints[param.name] ? `: ${hints[param.name]}` : ''})`).join(', ');

const call = (target: RealmTarget) => `${target.path}.${target.func}(${target.params.map(param => `${param.name} ${param.type}`).join(', ')})`;

/** The question that proposes the verified targets, in the language of the request. */
export function renderRealmProposal(text: string, targets: readonly RealmTarget[]): string {
  const needs = (target: RealmTarget) => target.params.length
    ? localized(text, ` You will need to give: ${parameterList(target.params, target.hints)}.`, ` 필요한 값: ${parameterList(target.params, target.hints)}.`) : '';
  if (targets.length === 1) {
    const [target] = targets;
    return localized(text,
      `Did you mean this? ${target.title}: ${target.description}\nFunction: ${call(target)}.${needs(target)}\nReply "yes" to continue; I will then prepare an unsigned call for you to review. Nothing has been prepared yet.`,
      `이 작업이 맞나요? ${target.title}: ${target.description}\n함수: ${call(target)}.${needs(target)}\n맞으면 "네"라고 답해 주세요. 이어서 서명 전에 검토할 미서명 호출을 준비합니다. 아직 아무것도 준비되지 않았습니다.`);
  }
  const lines = targets.map((target, index) => `${index + 1}. ${target.title}: ${target.description}\n   ${call(target)}${needs(target)}`).join('\n');
  return localized(text,
    `Which of these did you mean?\n${lines}\nReply with its number, or "no". Nothing has been prepared yet.`,
    `이 중 어떤 작업인가요?\n${lines}\n번호로 답해 주세요. 아니면 "아니요"라고 답해 주세요. 아직 아무것도 준비되지 않았습니다.`);
}

export const askWhichRealmAction = (text: string) =>
  localized(text, 'Which one? Reply with its number, or "no". Nothing has been prepared yet.', '어떤 작업인가요? 번호로 답해 주세요. 아니면 "아니요"라고 답해 주세요. 아직 아무것도 준비되지 않았습니다.');

export const noRealmActionFound = (text: string) =>
  localized(text,
    "I couldn't find a matching action for that in this wallet's list. If you know the realm and function, include its gno.land/r/... path and the function name. Nothing was prepared.",
    '이 지갑의 작업 목록에서 맞는 작업을 찾지 못했습니다. realm과 함수를 알고 있다면 gno.land/r/... 경로와 함수 이름을 함께 알려 주세요. 아무것도 준비되지 않았습니다.');

export const realmActionUnverified = (text: string) =>
  localized(text,
    'I could not verify a matching function on chain, so I proposed nothing. Nothing was prepared.',
    '체인에서 맞는 함수를 확인하지 못해 제안하지 않았습니다. 아무것도 준비되지 않았습니다.');

export const realmActionDeclined = (text: string) =>
  localized(text,
    "Okay, I won't prepare that. Nothing was prepared. If you know the function, send its gno.land/r/... path and name.",
    '알겠습니다. 준비하지 않겠습니다. 아무것도 준비되지 않았습니다. 함수를 알고 있다면 gno.land/r/... 경로와 이름을 알려 주세요.');

export const realmActionChanged = (text: string) =>
  localized(text,
    'That function changed since I proposed it, so no call was prepared. Ask again to see the current one.',
    '제안한 뒤 해당 함수가 바뀌어 호출을 준비하지 않았습니다. 다시 요청해 현재 함수를 확인해 주세요.');

const declined = /^(?:no|nope|nah|cancel|stop|never ?mind|아니|아니요|아뇨|취소|그만|됐어|됐어요)[.!]*$/iu;
const ordinals: Readonly<Record<string, number>> = { first: 1, second: 2, third: 3, 첫: 1, 두: 2, 세: 3 };
const choice = /^(?:#?(\d{1,2})(?:번(?:째)?|st|nd|rd|th)?|(first|second|third)(?: one)?|(첫|두|세)\s*번째)[.!]*$/iu;

export type RealmReply = { kind: 'confirm'; target: RealmTarget } | { kind: 'decline' } | { kind: 'which' };

/**
 * What a reply means for a pending proposal, only while a target is still to be chosen.
 * Undefined: the reply is something else and the proposal is dropped.
 */
export function readRealmReply(reply: string, pending: PendingRealm): RealmReply | undefined {
  const text = reply.trim();
  if (declined.test(text)) return { kind: 'decline' };
  if (pending.confirmed) return undefined;
  const { targets } = pending;
  if (bareConfirmation.test(text)) return targets.length === 1 ? { kind: 'confirm', target: targets[0] } : { kind: 'which' };
  const match = choice.exec(text);
  if (!match) return undefined;
  const index = match[1] !== undefined ? Number(match[1]) : ordinals[(match[2] ?? match[3]).toLowerCase()];
  return index >= 1 && index <= targets.length ? { kind: 'confirm', target: targets[index - 1] } : undefined;
}
