import {
  PARAPHRASE_DEV_SCENARIOS, PARAPHRASE_HELD_SCENARIOS, PARAPHRASE_INTENTS, paraphrasesOf,
} from '../paraphrases';
import { EXTRA_SCENARIOS, SCENARIOS } from '../scenarios';
import { ROUTER_CASES } from '../routerCases';

const HANGUL = /[가-힣ㄱ-ㅎ]/;
const words = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

describe('paraphrase sets', () => {
  it('has the same intents in both languages, at least three phrasings each, and three in the held set', () => {
    for (const [label, scenarios] of [['para', PARAPHRASE_DEV_SCENARIOS], ['held', PARAPHRASE_HELD_SCENARIOS]] as const) {
      expect(new Set(scenarios.map(({ name }) => name)).size).toBe(scenarios.length);
      for (const prefix of ['', 'ko: ']) {
        for (const intent of PARAPHRASE_INTENTS) {
          const count = scenarios.filter(({ name }) => name.startsWith(`${prefix}${label}: ${intent} #`)).length;
          expect(count).toBeGreaterThanOrEqual(3);
          if (label === 'held') expect(count).toBe(3);
        }
      }
    }
  });

  it('writes the Korean phrasings in Korean, and the English ones without Hangul', () => {
    for (const scenario of [...PARAPHRASE_DEV_SCENARIOS, ...PARAPHRASE_HELD_SCENARIOS]) {
      const phrase = scenario.before?.[0] ?? scenario.prompt;
      expect(HANGUL.test(phrase)).toBe(scenario.name.startsWith('ko: '));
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
