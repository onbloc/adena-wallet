import {
  PARAPHRASE_DEV_SCENARIOS, PARAPHRASE_HELD_SCENARIOS, PARAPHRASE_INTENTS, paraphrasesOf,
} from '../paraphrases';
import { EXTRA_SCENARIOS, SCENARIOS } from '../scenarios';
import { ROUTER_CASES } from '../routerCases';

const HANGUL = /[가-힣ㄱ-ㅎ]/;
const words = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

describe('paraphrase sets', () => {
  it('has the same intents, three phrasings each, in both languages, in both sets', () => {
    for (const scenarios of [PARAPHRASE_DEV_SCENARIOS, PARAPHRASE_HELD_SCENARIOS]) {
      expect(scenarios).toHaveLength(PARAPHRASE_INTENTS.length * 3 * 2);
      expect(new Set(scenarios.map(({ name }) => name)).size).toBe(scenarios.length);
      expect(scenarios.filter(({ name }) => name.startsWith('ko: '))).toHaveLength(scenarios.length / 2);
    }
  });

  it('writes the Korean phrasings in Korean, and the English ones without Hangul', () => {
    for (const set of ['dev', 'held'] as const) {
      const phrases = paraphrasesOf(set);
      const half = phrases.length / 2;
      // Per intent: three English, then three Korean.
      const english = phrases.filter((_, i) => Math.floor(i / 3) % 2 === 0);
      const korean = phrases.filter((_, i) => Math.floor(i / 3) % 2 === 1);
      expect(english).toHaveLength(half);
      expect(english.some(phrase => HANGUL.test(phrase))).toBe(false);
      expect(korean.every(phrase => HANGUL.test(phrase))).toBe(true);
    }
  });

  it('keeps the held-out phrasings apart from the dev ones and from every other scenario and router case', () => {
    const held = paraphrasesOf('held').map(words);
    const elsewhere = new Set([
      ...paraphrasesOf('dev'),
      ...[...SCENARIOS, ...EXTRA_SCENARIOS].flatMap(({ prompt, before = [] }) => [prompt, ...before]),
      ...ROUTER_CASES.flatMap(({ prompt, before = [] }) => [prompt, ...before]),
    ].map(words));
    expect(new Set(held).size).toBe(held.length);
    expect(held.filter(phrase => elsewhere.has(phrase))).toEqual([]);
    const dev = paraphrasesOf('dev').map(words);
    expect(new Set(dev).size).toBe(dev.length);
  });

  it('marks every held scenario blind and no dev scenario', () => {
    expect(PARAPHRASE_HELD_SCENARIOS.every(scenario => scenario.blind === true)).toBe(true);
    expect(PARAPHRASE_DEV_SCENARIOS.some(scenario => scenario.blind)).toBe(false);
  });

  it('gives a request that needs a confirmation its proposal check and a yes in the same language', () => {
    for (const scenario of [...PARAPHRASE_DEV_SCENARIOS, ...PARAPHRASE_HELD_SCENARIOS].filter(item => item.before)) {
      expect(scenario.beforeExpected).toHaveLength(1);
      expect(scenario.before).toHaveLength(1);
      expect(scenario.prompt).toBe(scenario.name.startsWith('ko: ') ? '네' : 'yes');
    }
  });
});
