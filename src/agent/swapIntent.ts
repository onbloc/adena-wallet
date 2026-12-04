// A token swap is not prepared here: the host's swap screen quotes, asks and signs. The agent only
// reads what the user asked for, checks it against the user's own words, and hands it over to the
// host's action handler as a `swap` hand-off.
import { z } from 'zod';

import type { LLM, Metrics } from '../llm/core';
import { exactAmountEvidence } from './amountEvidence';
import { localized } from './localized';
import { asksAboutAction, retractsAction } from './preparationEvidence';
import { generateStrict } from './requestIntent';

/** A swap the user asked for: the symbols as the wallet knows them, and the amount given if it was written. */
export type SwapRequest = { from: string; to: string; amount?: string };

export type SwapOptions = {
  /** Named in the replies; GnoSwap unless the host says otherwise. The request carries no exchange: the host's screen is the one. */
  provider?: string;
  /** The symbols the swap screen offers; defaults to the agent's `tokenSymbols`. */
  tokens?: readonly string[];
};

// "exchange rate" and "trade fees" name a thing, not an act.
const ENGLISH_VERB = /(?<![\p{L}\p{N}_/.-])(?:swap|exchange|convert|trade)(?!(?!\p{Script=Hangul})[\p{L}\p{N}_/-])(?!\s+(?:rates?|prices?|pairs?|fees?)\b)/giu;
const KOREAN_VERB = /(?:스왑|교환|환전)\s*(?:을\s*)?(?:좀\s*)?(?:해|하(?:세요|여|라|고\s*싶)|부탁|(?=$|[.!?]))|바꿔\s*(?:줘|주세요|줄래요?|주라|봐)|바꾸고\s*싶|바꿀래/gu;
const KOREAN_ENDING = /^\s*(?:해(?:\s*(?:줘|주세요|줄래요?|주실래요?))?|하세요|하자)(?![가-힣])/u;
const CLAUSE_START = /^(?:(?:hey|hi|yo|yeah|so|alright|ok|okay|well|please|pls|plz|kindly|just|now|also|next|go\s+ahead\s+and)\s*)*$/iu;
const CLAUSE_ASK = /\b(?:(?:can|could|will|would)\s+you(?:\s+(?:please|pls|plz|kindly|just))?|you\s+to|let['’]s|let\s+(?:me|us)|(?:i|we)(?:['’]d)?(?:\s+(?:would|really|just|do))*\s+(?:want|need|wanna|like)(?:\s+to)?)\s*$/iu;

function negated(text: string): boolean {
  return /\b(?:do\s+not|don['’]?t|never|without|not\s+to)\s+(?:(?:ever|actually|please)\s+)*(?:swap|exchange|convert|trade)\b/iu.test(text)
    || /(?:안|못)\s*(?:스왑|교환|환전|바꿔|바꾸)|(?:스왑|교환|환전|바꾸|바꿔).{0,8}(?:지\s*(?:마|말|않)|하지\s*(?:마|말|않))/u.test(text);
}

/** How many swaps the words ask for now: a command, a polite ask or a wish; never a question, a negation or a past tense. */
export function swapCommands(text: string): 'none' | 'one' | 'many' {
  if (asksAboutAction(text) || negated(text) || retractsAction(text)) return 'none';
  let count = [...text.matchAll(KOREAN_VERB)].length;
  for (const match of text.matchAll(ENGLISH_VERB)) {
    const sentence = text.slice(0, match.index).split(/[.!?;\n]/u).at(-1) ?? '';
    const clause = (sentence.split(/,|\b(?:and|or|but|then)\b/iu).at(-1) ?? '').trim();
    if (KOREAN_ENDING.test(text.slice(match.index + match[0].length)) || CLAUSE_START.test(clause) || CLAUSE_ASK.test(clause)) count++;
  }
  return count === 0 ? 'none' : count === 1 ? 'one' : 'many';
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const tail = String.raw`(?=$|[^\p{L}\p{N}_/-]|\p{Script=Hangul})`;
const head = String.raw`(?<![\p{L}\p{N}_/.-])`;

/** The symbol as the user wrote it, or undefined when it is not there as a word of its own. */
const spelling = (text: string, symbol: string) => new RegExp(`${head}${escapeRegex(symbol)}${tail}`, 'iu').exec(text)?.[0];

/** The first token is given and the second received, said so by the order and the words between them. */
function directed(text: string, from: string, to: string): boolean {
  const f = escapeRegex(from);
  const t = escapeRegex(to);
  const amount = String.raw`\d+(?:\.\d+)?\s*`;
  return [
    // "swap 1 GNOT for GNS", "exchange GNOT into GNS", "convert from GNOT to GNS"
    String.raw`${head}${f}(?:[^\p{L}\p{N}]|$)[^.!?;\n]{0,40}?(?<![\p{L}\p{N}])(?:for|to|into|->|→|=>)\s*(?:some\s+|the\s+)?(?:${amount})?${t}${tail}`,
    // "1 GNOT를 GNS로 바꿔줘", "GNOT에서 GNS로"
    String.raw`${head}${f}(?:\s*${amount}개)?\s*(?:를|을|은|는|에서)?[^.!?;\n]{0,30}?${t}\s*(?:으로|로)`,
    // "GNS로 GNOT 1개를 바꿔줘"
    String.raw`${t}\s*(?:으로|로)[^.!?;\n]{0,30}?${head}${f}(?:\s*${amount}개)?\s*(?:를|을)`,
  ].some(pattern => new RegExp(pattern, 'iu').test(text));
}

type Reason = 'direction' | 'same' | 'amount' | 'many' | { unknown: string };

export type SwapOutcome = { kind: 'none' } | { kind: 'swap'; request: SwapRequest } | { kind: 'ask'; reason: Reason };

/**
 * What the model read, checked against the words: both tokens are written (and known, when the
 * screen's list is), the words say which is given (the model's order only names the two: a reading
 * that has them the wrong way round is turned the right way, one the words do not settle is asked
 * about), and an amount is a plain number written next to the token given. Nothing is guessed.
 */
export function swapEvidence(text: string, picked: { from: string | null; to: string | null; amount: string | null }, tokens: readonly string[]): SwapOutcome {
  if (picked.from === null && picked.to === null) return { kind: 'none' };
  const first = picked.from === null ? undefined : spelling(text, picked.from);
  const second = picked.to === null ? undefined : spelling(text, picked.to);
  if (first === undefined || second === undefined) return { kind: 'ask', reason: 'direction' };
  const known = (symbol: string) => tokens.find(name => name.toLowerCase() === symbol.toLowerCase());
  if (tokens.length > 0) {
    const unknown = [first, second].find(symbol => known(symbol) === undefined);
    if (unknown !== undefined) return { kind: 'ask', reason: { unknown } };
  }
  if (first.toLowerCase() === second.toLowerCase()) return { kind: 'ask', reason: 'same' };
  const forward = directed(text, first, second);
  if (forward === directed(text, second, first)) return { kind: 'ask', reason: 'direction' };
  const [from, to] = forward ? [first, second] : [second, first];
  // The amount is what is given. A number beside the other token is an amount of what is received.
  const received = new RegExp(String.raw`(?:\d+(?:\.\d+)?\s*(?:개\s*)?${escapeRegex(to)}${tail}|${head}${escapeRegex(to)}\s*\d)`, 'iu').test(text);
  const unsupported = picked.amount !== null && !exactAmountEvidence(text, picked.amount, from);
  // Words with no digit give no amount, so the model's is its own invention: drop it and let the screen ask, rather than refuse the swap.
  const amount = unsupported && !/\d/.test(text) ? null : picked.amount;
  if (received || amount !== null && unsupported) return { kind: 'ask', reason: 'amount' };
  return { kind: 'swap', request: { from: known(from) ?? from, to: known(to) ?? to, ...(amount !== null && { amount }) } };
}

const SWAP_PROMPT = `Extract the token swap the user asks for in the latest message. Return only JSON {"from":...,"to":...,"amount":...}; do not answer or execute.
"from" is the symbol of the token the user gives, "to" the token the user receives, "amount" the number of tokens given as plain digits.
Copy symbols and numbers exactly as written. Use null for anything the user did not write, for a share, a percentage or a price, and for an amount of the token received.
"Swap 1 GNOT for GNS" and "1 GNOT를 GNS로 바꿔줘" are {"from":"GNOT","to":"GNS","amount":"1"}. "swap my GNS into GNOT" is {"from":"GNS","to":"GNOT","amount":null}.`;
const swapSchema = z.strictObject({
  from: z.string().trim().max(256).nullable(),
  to: z.string().trim().max(256).nullable(),
  amount: z.string().trim().max(40).nullable(),
});

class UnreadableSwap extends Error {}

export type SwapPlanning = { metrics: Metrics; warnings: string[] } & ({ aborted: true } | { aborted: false; outcome: SwapOutcome });

const IDLE: Metrics = { totalMs: 0, ttftMs: null, outputTokens: 0 };

/** Reads one swap request. No model call unless the words ask for exactly one swap. */
export async function planSwap(
  llm: LLM,
  text: string,
  options: { signal?: AbortSignal; contextTokens: number; onContextCompacted?: (droppedTurns: number) => void; tokens: readonly string[] },
): Promise<SwapPlanning> {
  const commands = swapCommands(text);
  if (commands !== 'one') return { aborted: false, outcome: commands === 'many' ? { kind: 'ask', reason: 'many' } : { kind: 'none' }, metrics: IDLE, warnings: [] };
  const system = options.tokens.length === 0 ? SWAP_PROMPT
    : `${SWAP_PROMPT}\nKnown token symbols: ${options.tokens.join(', ')}. Keep the user's exact symbol; never substitute another.`;
  try {
    const result = await generateStrict(llm, { messages: [{ role: 'user', content: text }], system }, swapSchema, options,
      () => new UnreadableSwap('The model did not return a valid swap.'));
    if (result.aborted) return result;
    return { aborted: false, outcome: swapEvidence(text, result.value, options.tokens), metrics: result.metrics, warnings: result.warnings };
  } catch (error) {
    // A reading the model could not give is no swap: the normal reply follows.
    if (!(error instanceof UnreadableSwap)) throw error;
    return { aborted: false, outcome: { kind: 'none' }, metrics: IDLE, warnings: [] };
  }
}

export function swapQuestion(text: string, reason: Reason, tokens: readonly string[]): string {
  if (reason === 'direction') return localized(text,
    'Which token do you give and which do you get? Say it in one sentence, for example “swap 1 GNOT for GNS”. Nothing has been swapped.',
    '어떤 토큰을 주고 어떤 토큰을 받을지 한 문장으로 알려 주세요. 예: “1 GNOT를 GNS로 스왑”. 아직 아무것도 스왑되지 않았습니다.');
  if (reason === 'same') return localized(text, 'Choose two different tokens. Nothing has been swapped.', '서로 다른 두 토큰을 알려 주세요. 아직 아무것도 스왑되지 않았습니다.');
  if (reason === 'amount') return localized(text,
    'Write the amount you give as one number, for example “swap 1.5 GNOT for GNS”. Nothing has been swapped.',
    '주는 수량을 숫자 하나로 적어 주세요. 예: “1.5 GNOT를 GNS로 스왑”. 아직 아무것도 스왑되지 않았습니다.');
  if (reason === 'many') return localized(text, 'One swap at a time, please. Which one first? Nothing has been swapped.', '스왑은 한 번에 하나씩 가능합니다. 어떤 것부터 할까요? 아직 아무것도 스왑되지 않았습니다.');
  const list = tokens.join(', ');
  return localized(text, `I do not know the token ${reason.unknown}. Which one: ${list}? Nothing has been swapped.`,
    `${reason.unknown} 토큰은 알 수 없습니다. 어떤 토큰인가요: ${list}? 아직 아무것도 스왑되지 않았습니다.`);
}

/** Said once the host has been handed the request; the arrow keeps it free of Korean particles. */
export function renderSwapHandoff(text: string, { from, to, amount }: SwapRequest, provider = 'GnoSwap'): string {
  const what = `${amount === undefined ? '' : `${amount} `}${from} → ${to}`;
  return localized(text,
    `Opening ${provider}'s swap screen: ${what}. It shows the quote and asks you to confirm; nothing has been swapped yet.`,
    `${provider} 스왑 화면을 엽니다: ${what}. 견적을 확인하고 직접 승인해 주세요. 아직 아무것도 스왑되지 않았습니다.`);
}

export const swapUnavailable = (text: string) =>
  localized(text, 'I could not open the swap screen. Nothing was swapped.', '스왑 화면을 열지 못했습니다. 아무것도 스왑되지 않았습니다.');
