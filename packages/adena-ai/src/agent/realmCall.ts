import { z } from 'zod';
import { isValidGnoAddress } from '../harness/mcp';

// Realm calls name their target in the user's own words. The indexed signature supplies the
// parameters; code checks every value's type and that the user wrote it.

export const MAX_REALM_CALL_ARGS = 8;
const MAX_STRING_ARG = 256;

/** Integer parameter types; Gno `int`/`uint` are 64-bit. */
const integerTypes: Readonly<Record<string, { bits: bigint; signed: boolean }>> = {
  int: { bits: 64n, signed: true }, int8: { bits: 8n, signed: true }, int16: { bits: 16n, signed: true },
  int32: { bits: 32n, signed: true }, int64: { bits: 64n, signed: true },
  uint: { bits: 64n, signed: false }, uint8: { bits: 8n, signed: false }, uint16: { bits: 16n, signed: false },
  uint32: { bits: 32n, signed: false }, uint64: { bits: 64n, signed: false },
};
const addressTypes: Readonly<Record<string, true>> = { address: true, 'std.Address': true };

/** Whether a parameter of this type can be filled from the user's words and sent as a MsgCall argument. */
export const isSupportedParameterType = (type: string) =>
  type === 'string' || type === 'bool' || Object.hasOwn(addressTypes, type) || Object.hasOwn(integerTypes, type);

export type RealmParameter = { name: string; type: string };
export type RealmFunction = { name: string; params: RealmParameter[] };

/** The indexed realm functions, as returned by `get_realm_info`. */
export const realmInfoSchema = z.object({
  kind: z.literal('result'),
  value: z.object({
    untrustedData: z.object({
      path: z.string(),
      functions: z.array(z.object({ name: z.string(), signature: z.string() })).max(2000).nullable(),
    }),
  }),
});

const realmPathPattern = /(?<![A-Za-z0-9_./-])gno\.land\/r\/[a-z0-9_]+(?:\/[a-z0-9_]+)*(?![A-Za-z0-9_/-])/g;

/** Distinct realm paths the text names. */
export function realmPaths(text: string): string[] {
  return [...new Set(text.match(realmPathPattern))];
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether the text names the function as a standalone identifier, in any case. */
export function functionMentioned(text: string, name: string): boolean {
  return new RegExp(`(?<![A-Za-z0-9_])${escape(name)}(?![A-Za-z0-9_])`, 'iu').test(text.replace(realmPathPattern, ' '));
}

/** The indexed functions the text names; an exact-case match wins over a case-insensitive one. */
export function namedFunctions<T extends { name: string }>(text: string, functions: readonly T[]): T[] {
  const words = new Set(text.replace(realmPathPattern, ' ').match(/[A-Za-z_][A-Za-z0-9_]*/g));
  const exact = functions.filter(fn => words.has(fn.name));
  return exact.length ? exact : functions.filter(fn => functionMentioned(text, fn.name));
}

/**
 * Parses `func Name(cur realm, a, b T) R`. Undefined unless the function is exported, crossing
 * (its first parameter is a realm) and every other parameter is named and of a supported type.
 */
export function parseCrossingFunction(name: string, signature: string): RealmFunction | undefined {
  const match = /^func\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^()]*)\)/.exec(signature.trim());
  if (!match || match[1] !== name || !/^[A-Z]/.test(name)) return undefined;
  const parts = match[2].split(',').map(part => part.trim());
  if (parts.length < 1 || parts.length > MAX_REALM_CALL_ARGS + 1) return undefined;
  const params: RealmParameter[] = [];
  let type: string | undefined;
  // Go groups names before one type: `a, b int64`.
  for (let index = parts.length - 1; index >= 0; index--) {
    const tokens = parts[index].split(/\s+/);
    if (tokens.length === 2) type = tokens[1];
    else if (tokens.length !== 1 || type === undefined) return undefined;
    params.unshift({ name: tokens[0], type });
  }
  const [cur, ...rest] = params;
  const names = new Set(rest.map(param => param.name));
  if (cur?.type !== 'realm' || names.size !== rest.length) return undefined;
  if (rest.some(param => param.name === '_' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(param.name) || !isSupportedParameterType(param.type))) {
    return undefined;
  }
  return { name, params: rest };
}

/** The MsgCall string for `value`, or undefined when it does not fit `type`. */
export function canonicalArgument(type: string, value: string): string | undefined {
  if (type === 'string') return value.length <= MAX_STRING_ARG && !/\p{Cc}/u.test(value) ? value : undefined;
  if (type === 'bool') return value === 'true' || value === 'false' ? value : undefined;
  if (Object.hasOwn(addressTypes, type)) {
    const address = value.toLowerCase();
    return isValidGnoAddress(address) ? address : undefined;
  }
  const integer = Object.hasOwn(integerTypes, type) ? integerTypes[type] : undefined;
  if (!integer || !(integer.signed ? /^-?\d{1,40}$/ : /^\d{1,40}$/).test(value)) return undefined;
  const parsed = BigInt(value);
  const limit = 1n << (integer.signed ? integer.bits - 1n : integer.bits);
  return parsed >= (integer.signed ? -limit : 0n) && parsed < limit ? parsed.toString() : undefined;
}

/** Whether the user wrote `value` as a standalone token: no part of a longer number or word. */
export function argumentMentioned(text: string, type: string, value: string): boolean {
  if (!value) return false;
  const needle = escape(value);
  let pattern: RegExp;
  if (Object.hasOwn(integerTypes, type)) {
    pattern = new RegExp(`(?<![\\p{L}\\p{N}_.,-])${needle}(?![\\p{N}_]|[.,]\\p{N})`, 'u');
  } else if (Object.hasOwn(addressTypes, type)) {
    pattern = new RegExp(`(?<![\\p{L}\\p{N}_/])${needle}(?![A-Za-z0-9_])`, 'iu');
  } else if (type === 'bool') {
    pattern = new RegExp(`(?<![A-Za-z0-9_])${needle}(?![A-Za-z0-9_])`, 'iu');
  } else {
    const word = /^[A-Za-z0-9_]/;
    pattern = new RegExp(`${word.test(value) ? '(?<![A-Za-z0-9_])' : ''}${needle}${word.test(value.at(-1)!) ? '(?![A-Za-z0-9_])' : ''}`, 'u');
  }
  return pattern.test(text);
}

/** One allowed value of a parameter, and the other words the user may write for it. */
export type RealmChoice = { value: string; aliases?: readonly string[] };

const choiceWords = (choice: RealmChoice) => [choice.value, ...(choice.aliases ?? [])];

/** Whether the text writes `word` as its own word (case-insensitive); a Korean particle may follow. */
function wordMentioned(text: string, word: string): boolean {
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escape(word)}(?![A-Za-z0-9_])`, 'iu').test(text);
}

/** The choices the text writes, by value or alias. */
export const mentionedChoices = (text: string, choices: readonly RealmChoice[]) =>
  choices.filter(choice => choiceWords(choice).some(word => wordMentioned(text, word)));

/** Whether the user wrote exactly one of the choices, and it is `value`: two different ones are ambiguous. */
export function choiceMentioned(text: string, choices: readonly RealmChoice[], value: string): boolean {
  const written = mentionedChoices(text, choices);
  return written.length === 1 && written[0].value === value;
}

/** The choice a model-written value stands for: the value itself or one of its aliases, in any case. */
export function resolveChoice(raw: string, choices: readonly RealmChoice[]): string | undefined {
  const lower = raw.trim().toLowerCase();
  return choices.find(choice => choiceWords(choice).some(word => word.toLowerCase() === lower))?.value;
}
