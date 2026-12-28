import { asRecord, isLabel, isLine } from '../guards';
import { CardParser } from './parser';

export interface InputOption {
  label: string;
  /** What choosing it sends. Show it when it says more than the label. */
  value: string;
  description: string | null;
}

export interface InputField {
  type: 'choice' | 'amount' | 'address' | 'text';
  label: string;
  /** The token of an amount, when it is known. */
  unit: string | null;
  /** Of a choice, beside which the host always offers a free answer. */
  options: InputOption[];
  /** Of an address: the name the user wrote for the recipient. */
  name?: string;
}

/** A form for what the AI needs to go on. Answering it only sends a message. */
export interface InputRequestCard {
  kind: 'input_request';
  question: string;
  /** The request the answers complete. Null when the user picks between requests. */
  request: string | null;
  fields: InputField[];
  /** Of a form that only asks for an address: the amount the user already wrote. */
  knownAmount?: { value: string; unit: string };
}

const TYPES: readonly InputField['type'][] = ['choice', 'amount', 'address', 'text'];
const MAX_FIELDS = 6;
const MAX_OPTIONS = 6;
// What the user cannot see, or sees in another order, must not be sent in their name.
// Line breaks, tabs and the emoji form of a character (U+FE0F) are harmless.
const HIDDEN = /(?![\n\r\t]|\ufe0f)[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u;

// Joiners inside an emoji or a Persian word change how it looks, so they are seen.
const VISIBLE_JOINERS = /(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}]\ufe0f?)\u200d(?=\p{Extended_Pictographic})|(?<=\p{Script=Arabic})\u200c(?=\p{Script=Arabic})/gu;

export const isText = (value: unknown, maxLength: number): value is string =>
  isLabel(value, maxLength) && !HIDDEN.test(value.replace(VISIBLE_JOINERS, ''));

const parseOption = (input: unknown): InputOption | null => {
  const { label, value, description } = asRecord(input) ?? {};
  if (!isText(label, 120) || !isText(value, 400) || (description !== null && !isText(description, 200))) return null;
  return { label, value, description };
};

const parseField = (input: unknown): InputField | null => {
  const { type: rawType, label, unit, options: rawOptions, name } = asRecord(input) ?? {};
  const type = TYPES.find(known => known === rawType);
  if (!type || !isText(label, 60) || /[\n:]/.test(label) || !Array.isArray(rawOptions)) return null;
  if (unit !== null && (!isText(unit, 200) || /\s/.test(unit))) return null;
  if (type === 'choice' ? rawOptions.length < 2 || rawOptions.length > MAX_OPTIONS : rawOptions.length > 0) return null;
  const options = rawOptions.map(parseOption).filter((option): option is InputOption => option !== null);
  if (options.length !== rawOptions.length) return null;
  return { type, label, unit, options, ...(type === 'address' && isLine(name) && { name }) };
};

const DECIMAL = /^\d{1,30}(?:\.\d{1,30})?$/;

const parseKnownAmount = (input: unknown, fields: InputField[]): InputRequestCard['knownAmount'] => {
  const { value, unit } = asRecord(input) ?? {};
  if (fields.length !== 1 || fields[0].type !== 'address') return undefined;
  if (typeof value !== 'string' || !DECIMAL.test(value) || !/[1-9]/.test(value)) return undefined;
  return isText(unit, 32) && !/\s/.test(unit) ? { value, unit } : undefined;
};

export const parseInputRequest: CardParser<InputRequestCard> = (artifact) => {
  const { question, request, fields: input } = artifact;
  if (!isText(question, 300) || (request !== null && !isText(request, 1000))) return null;
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_FIELDS) return null;
  const fields = input.map(parseField).filter((field): field is InputField => field !== null);
  if (fields.length !== input.length) return null;
  // Without a request the answer is the whole message, so there can only be one.
  if (request === null && (fields.length !== 1 || fields[0].type !== 'choice')) return null;
  const knownAmount = parseKnownAmount(artifact.known_amount, fields);
  return { kind: 'input_request', question, request, fields, ...(knownAmount && { knownAmount }) };
};

/** The typed amount as it is sent, or null when it is not a positive decimal number with a point. */
export const readAmountAnswer = (text: string): string | null => {
  const match = /^(\d*)(?:\.(\d+))?$/.exec(text.trim());
  if (!match || !/[1-9]/.test(match[0])) return null;
  const whole = match[1].replace(/^0+(?=\d)/, '') || '0';
  if (!match[2]) return whole;
  // Three digits after the point could be read as thousands.
  return `${whole}.${match[2].length === 3 ? `${match[2]}0` : match[2]}`;
};

/**
 * The message that answers a form, with one answer per field in its order. Null
 * while an answer is missing. The host checks addresses before.
 */
export const inputRequestMessage = ({ request, fields }: InputRequestCard, answers: readonly string[]): string | null => {
  const values = fields.map(({ type, unit }, index) => {
    const answer = (answers[index] ?? '').trim().replace(/\s+/g, ' ');
    if (type !== 'amount') return answer;
    const amount = readAmountAnswer(answer);
    return amount && unit ? `${amount} ${unit}` : amount;
  });
  if (values.some(value => !value)) return null;
  if (request === null) return values[0];
  return `${request}\n\n${fields.map(({ label }, index) => `${label}: ${values[index]}`).join('\n')}`;
};
