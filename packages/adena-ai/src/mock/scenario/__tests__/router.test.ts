import type { GenerateSettings, LLM } from '../../../llm/core';
import { formatRouterReport, runRouterCases } from '../router';
import { ROUTER_CASES, type RouterCase } from '../routerCases';

const HANGUL = /[가-힣ㄱ-ㅎ]/;

/** Answers each classification with the wire text mapped to the last user message. */
function routerLlm(answers: Record<string, string>) {
  const seen: GenerateSettings[] = [];
  const llm: LLM = {
    kind: 'local',
    contextTokens: 8192,
    async *generate(settings) {
      seen.push(settings);
      const last = settings.messages?.at(-1);
      const text = answers[typeof last?.content === 'string' ? last.content : ''] ?? 'not JSON';
      yield { type: 'text', delta: text };
      yield { type: 'done', aborted: false, finishReason: 'stop', warnings: [], messages: [], metrics: { totalMs: 1, ttftMs: null, outputTokens: 1 } };
    },
  };
  return { llm, seen };
}
const route = (name: string) => JSON.stringify({ route: name });

describe('router cases', () => {
  const english = ROUTER_CASES.filter(({ name }) => !name.startsWith('ko: '));
  const korean = ROUTER_CASES.filter(({ name }) => name.startsWith('ko: '));

  it('has a Korean twin for every English case, expecting the same routes', () => {
    expect(korean.map(({ name }) => name)).toEqual(english.map(({ name }) => `ko: ${name}`));
    korean.forEach((twin, i) => {
      expect(twin.routes).toEqual(english[i].routes);
      expect(twin.target).toBe(english[i].target);
      expect(twin.before?.length).toBe(english[i].before?.length);
      expect([...(twin.before ?? []), twin.prompt].some(turn => HANGUL.test(turn))).toBe(true);
    });
  });

  it('names a target for every lookup and gives every case a distinct name', () => {
    expect(new Set(ROUTER_CASES.map(({ name }) => name)).size).toBe(ROUTER_CASES.length);
    for (const item of ROUTER_CASES) {
      expect(item.routes.length).toBeGreaterThan(0);
      if (item.routes.includes('lookup')) expect(item.target).toBeDefined();
      // Earlier turns alternate user and assistant, so an even count precedes the prompt.
      expect((item.before?.length ?? 0) % 2).toBe(0);
    }
  });
});

describe('runRouterCases', () => {
  const cases: RouterCase[] = [
    { name: 'right', prompt: 'p1', routes: ['chat'] },
    { name: 'wrong', prompt: 'p2', routes: ['explanation'] },
    { name: 'known and still wrong', prompt: 'p3', routes: ['chat'], known: 'misread' },
    { name: 'known and fixed', prompt: 'p4', routes: ['prepare'], known: 'misread' },
    { name: 'a lookup of the right kind', prompt: 'p5', routes: ['lookup'], target: 'balance' },
    { name: 'a lookup of the wrong kind', prompt: 'p6', routes: ['lookup'], target: 'balance' },
    { name: 'malformed output', prompt: 'p7', routes: ['chat'] },
  ];
  const balance = JSON.stringify({ route: 'lookup', requests: [{ target: 'balance', request: { kind: 'one', asset: { kind: 'symbol', value: 'GNOT' } } }] });
  const other = JSON.stringify({ route: 'lookup', requests: [{ target: 'other', query: 'Show my transactions.' }] });
  const answers = { p1: route('chat'), p2: route('chat'), p3: route('explanation'), p4: route('prepare'), p5: balance, p6: other };

  it('separates regressions from known failures and fixes', async () => {
    const report = await runRouterCases({ llm: routerLlm(answers).llm, cases });
    expect(report.results.map(({ ok }) => ok)).toEqual([true, false, false, true, true, false, false]);
    expect(report.regressions.map(({ name }) => name)).toEqual(['wrong', 'a lookup of the wrong kind', 'malformed output']);
    expect(report.improvements.map(({ name }) => name)).toEqual(['known and fixed']);
    expect(report.results[5]).toMatchObject({ got: 'lookup:other', expected: 'lookup:balance' });
    expect(report.results[6].error).toContain('AGENT_INTENT_INVALID');
  });

  it('reports what the gate rejects and what to unmark', async () => {
    const lines = formatRouterReport(await runRouterCases({ llm: routerLlm(answers).llm, cases }));
    expect(lines).toContain('passed 3/7, known failures 1, regressions 3');
    expect(lines.some(line => line.startsWith('REGRESSION wrong:'))).toBe(true);
    expect(lines.some(line => line.startsWith('IMPROVED known and fixed:'))).toBe(true);
  });

  it('sends earlier turns as alternating history and stops when cancelled', async () => {
    const { llm, seen } = routerLlm({ again: route('prepare') });
    const withHistory: RouterCase = { name: 'h', prompt: 'again', before: ['first', 'reply'], routes: ['prepare'] };
    await runRouterCases({ llm, cases: [withHistory] });
    expect(seen[0].messages).toEqual([
      { role: 'user', content: 'first' }, { role: 'assistant', content: 'reply' }, { role: 'user', content: 'again' },
    ]);
    const controller = new AbortController();
    controller.abort();
    expect((await runRouterCases({ llm, cases, signal: controller.signal })).results).toEqual([]);
  });
});
