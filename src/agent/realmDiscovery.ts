import type { ModelMessage } from 'ai';
import { z } from 'zod';

import type { LLM, Metrics } from '../llm/core';
import { AgentError, isAgentError } from './errors';
import { bareConfirmation, localized } from './localized';
import { parseCrossingFunction, realmInfoSchema, type RealmChoice, type RealmParameter } from './realmCall';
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
  /** What the user is told per parameter, including its choices. */
  hints: Record<string, string>;
  /** Parameters with a closed set of values. */
  choices: Record<string, RealmChoice[]>;
  /** Values the catalog sets, by parameter name: the user is not asked for them. */
  presets: Record<string, string>;
  /** The step that follows, verified like this one; proposed once this one is prepared. */
  next?: RealmTarget;
  /** Where this step stands in its chain. */
  chain?: { index: number; steps: number };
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

/**
 * Whether the request holds a word the entry's keywords name, in any case (a substring, as Korean has
 * no word breaks). An entry without keywords has nothing to check against and passes. This is what
 * stops a model that matched on a shared token: "swap GNOT for GNS" shares GNOT with an unwrap of
 * wGNOT but none of its keywords. It decides the same whatever the model.
 */
export function keywordEvidence(action: RealmAction, text: string): boolean {
  if (!action.keywords?.length) return true;
  const lower = text.toLowerCase();
  return action.keywords.some(keyword => lower.includes(keyword.trim().toLowerCase()));
}

const FIT_PROMPT = `Decide whether one catalog action does exactly what the user's request asks for. Return exactly one JSON object: {"fits":true} or {"fits":false}.
It fits only when carrying the action out would be what the user asked for. Sharing a word, a token or an amount with the request does not make it fit: a swap is not an unwrap, a question about a concept fits no action, and a different action on the same asset does not fit.
Action:`;

export type RealmFit = { metrics: Metrics; warnings: string[] } & ({ aborted: true } | { aborted: false; fits: boolean });

/** A second look at one pick, with only that action in front of the model. A reply it cannot read is no fit. */
export async function realmActionFits(
  llm: LLM,
  text: string,
  action: RealmAction,
  options: { signal?: AbortSignal; contextTokens: number },
): Promise<RealmFit> {
  const schema = z.strictObject({ fits: z.boolean() });
  try {
    // The host's own words for the action help a small model tell "unwrap" from "withdraw ... into GNOT".
    const words = action.keywords?.length
      ? `\nWords people use for this action, in any language: ${action.keywords.join(', ')}. A request that uses one of these words for what it wants done fits.` : '';
    const result = await generateStrict(llm, { messages: [{ role: 'user', content: text }], system: `${FIT_PROMPT} ${action.title} - ${action.description}${words}` },
      schema, options, () => new AgentError('AGENT_REALM_SELECTION_INVALID', 'The model did not return a valid fit check.'));
    return result.aborted ? result : { ...result, fits: result.value.fits };
  } catch (error) {
    if (!isAgentError(error, 'AGENT_REALM_SELECTION_INVALID')) throw error;
    return { aborted: false, fits: false, metrics: { totalMs: 0, ttftMs: null, outputTokens: 0 }, warnings: [] };
  }
}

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

/** The most a tool result may carry to be shown to a model or listed whole to a user. */
const SHOWN_RESULT_CHARS = 12_000;

/**
 * A realm index as shown to the user: the host's own code reads it whole (it can list hundreds of
 * functions), but what is passed on keeps only the functions `keep` accepts, with a count of the rest.
 * Anything that is not a large index is returned unchanged.
 */
export function trimRealmIndex(output: unknown, keep: (name: string) => boolean): unknown {
  if (JSON.stringify(output).length <= SHOWN_RESULT_CHARS) return output;
  const info = realmInfoSchema.safeParse(output);
  if (!info.success) return output;
  const { untrustedData } = info.data.value;
  const functions = untrustedData.functions ?? [];
  const kept = functions.filter(fn => keep(fn.name));
  return { ...info.data, value: { ...info.data.value, untrustedData: { ...untrustedData, functions: kept, omittedFunctions: functions.length - kept.length } } };
}

export type RealmActionCheck = { ok: true; signature: string; params: RealmParameter[] } | { ok: false; reason: string };

const listParams = (params: readonly { name: string; type: string }[]) => params.map(({ name, type }) => `${name} ${type}`).join(', ') || 'none';

/**
 * Whether the indexed realm (`get_realm_info`'s decision) shows exactly the function a catalog entry
 * declares: one function of that name, crossing, with supported parameter types and, when the entry
 * lists them, those parameters. The reason says what differs, for a catalog that has drifted.
 */
export function checkRealmAction(action: RealmAction, output: unknown): RealmActionCheck {
  const denied = typeof output === 'object' && output !== null && 'kind' in output && output.kind === 'denied' && 'code' in output ? String(output.code) : undefined;
  if (denied) {
    return { ok: false, reason: `the read was denied (${denied})${denied === 'MCP_RESULT_TOO_LARGE' ? ': the realm lists too many functions for the harness read limit, so it can never be proposed' : ''}` };
  }
  const info = realmInfoSchema.safeParse(output);
  if (!info.success) return { ok: false, reason: 'the index gave no usable answer for this realm' };
  if (info.data.value.untrustedData.path !== action.path) return { ok: false, reason: `the index answered for ${info.data.value.untrustedData.path}` };
  const indexed = (info.data.value.untrustedData.functions ?? []).filter(fn => fn.name === action.func);
  if (indexed.length !== 1) return { ok: false, reason: indexed.length ? `the index lists ${indexed.length} functions named ${action.func}` : `the index has no function ${action.func}` };
  const parsed = parseCrossingFunction(indexed[0].name, indexed[0].signature);
  if (!parsed) return { ok: false, reason: `${indexed[0].signature} cannot be called here (it needs cur realm first and string, address, bool or integer parameters)` };
  const declared = action.params;
  if (declared && (declared.length !== parsed.params.length
    || declared.some((param, position) => param.name !== parsed.params[position].name || param.type !== parsed.params[position].type))) {
    return { ok: false, reason: `the index has (${listParams(parsed.params)}), the catalog declares (${listParams(declared)})` };
  }
  return { ok: true, signature: indexed[0].signature, params: parsed.params };
}

export const parameterList = (params: readonly RealmParameter[], hints: Readonly<Record<string, string>> = {}) =>
  params.map(param => `${param.name} (${param.type}${hints[param.name] ? `: ${hints[param.name]}` : ''})`).join(', ');

const call = (target: RealmTarget) => `${target.path}.${target.func}(${target.params.map(param => `${param.name} ${param.type}`).join(', ')})`;

/** What the user is asked for, and what the catalog sets instead, for one step. */
function stepDetails(text: string, target: RealmTarget): string {
  const free = target.params.filter(param => !(param.name in target.presets));
  const set = Object.entries(target.presets).map(([name, value]) => `${name} = ${value}`).join(', ');
  return [
    set && localized(text, ` Set by this action: ${set}.`, ` 이 작업이 정하는 값: ${set}.`),
    free.length && localized(text, ` You will need to give: ${parameterList(free, target.hints)}.`, ` 필요한 값: ${parameterList(free, target.hints)}.`),
  ].filter(Boolean).join('');
}

/** The question that proposes the verified targets, in the language of the request. */
export function renderRealmProposal(text: string, targets: readonly RealmTarget[]): string {
  const chain = (target: RealmTarget) => target.next
    ? localized(text, `\nThis takes ${target.next.chain?.steps ?? 2} steps, one at a time: 1) ${target.title}, 2) ${target.next.title}. I prepare the first now and the next only after you confirm it.`,
      `\n${target.next.chain?.steps ?? 2}단계로 진행합니다: 1) ${target.title}, 2) ${target.next.title}. 첫 단계를 먼저 준비하고, 다음 단계는 확인을 받은 뒤에 준비합니다.`) : '';
  if (targets.length === 1) {
    const [target] = targets;
    return localized(text,
      `Did you mean this? ${target.title}: ${target.description}\nFunction: ${call(target)}.${stepDetails(text, target)}${chain(target)}\nReply "yes" to continue (I will then prepare an unsigned call for you to review), or "no" if this is not what you meant. Nothing has been prepared yet.`,
      `이 작업이 맞나요? ${target.title}: ${target.description}\n함수: ${call(target)}.${stepDetails(text, target)}${chain(target)}\n맞으면 "네"라고 답해 주세요(이어서 서명 전에 검토할 미서명 호출을 준비합니다). 원하신 것과 다르면 "아니요"라고 답해 주세요. 아직 아무것도 준비되지 않았습니다.`);
  }
  const lines = targets.map((target, index) => `${index + 1}. ${target.title}: ${target.description}\n   ${call(target)}${stepDetails(text, target)}${chain(target)}`).join('\n');
  return localized(text,
    `Which of these did you mean?\n${lines}\nReply with its number, or "no". Nothing has been prepared yet.`,
    `이 중 어떤 작업인가요?\n${lines}\n번호로 답해 주세요. 아니면 "아니요"라고 답해 주세요. 아직 아무것도 준비되지 않았습니다.`);
}

/** The offer of the next step of a chain, once the step before it is prepared. */
export const renderNextStep = (text: string, target: RealmTarget) => localized(text,
  `Next step (${target.chain?.index}/${target.chain?.steps}): ${target.title}: ${target.description}\nFunction: ${call(target)}.${stepDetails(text, target)}\nSign the previous transaction first, then reply "yes" to prepare this one. Nothing more has been prepared.`,
  `다음 단계 (${target.chain?.index}/${target.chain?.steps}): ${target.title}: ${target.description}\n함수: ${call(target)}.${stepDetails(text, target)}\n앞선 거래에 먼저 서명한 뒤 "네"라고 답하면 이 단계를 준비합니다. 더 준비된 것은 없습니다.`);

export const askWhichRealmAction = (text: string) =>
  localized(text, 'Which one? Reply with its number, or "no". Nothing has been prepared yet.', '어떤 작업인가요? 번호로 답해 주세요. 아니면 "아니요"라고 답해 주세요. 아직 아무것도 준비되지 않았습니다.');

export const noRealmActionFound = (text: string) =>
  localized(text,
    "I couldn't find a matching action for that in this wallet's list. If you know the realm and function, include its gno.land/r/... path and the function name. Nothing was prepared.",
    '이 지갑의 작업 목록에서 맞는 작업을 찾지 못했습니다. realm과 함수를 알고 있다면 gno.land/r/... 경로와 함수 이름을 함께 알려 주세요. 아무것도 준비되지 않았습니다.');

export const realmActionUnclear = (text: string) =>
  localized(text,
    "I couldn't work out which action you mean. Say it another way, or include the realm's gno.land/r/... path and the function name. Nothing was prepared.",
    '어떤 작업을 말씀하시는지 파악하지 못했습니다. 다르게 말씀해 주시거나 realm의 gno.land/r/... 경로와 함수 이름을 알려 주세요. 아무것도 준비되지 않았습니다.');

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
