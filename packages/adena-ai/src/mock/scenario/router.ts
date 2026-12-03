// Runs the router regression set: one classification per case. No tools, no wallet, no answer.
import type { ModelMessage } from 'ai';

import { classifyRequest } from '../../agent';
import type { LLM } from '../../llm/core';
import type { RouterCase } from './routerCases';

export type RouterResult = {
  name: string;
  prompt: string;
  expected: string;
  /** What the router chose, `kind` or `lookup:balance`; undefined when the call failed. */
  got?: string;
  ms: number;
  error?: string;
  ok: boolean;
  known?: string;
};

export type RouterReport = {
  results: RouterResult[];
  /** Cases that fail and are not known: what the gate rejects. */
  regressions: RouterResult[];
  /** Known cases that now pass. */
  improvements: RouterResult[];
};

const messagesOf = ({ before = [], prompt }: RouterCase): ModelMessage[] =>
  [...before, prompt].map((content, index, all): ModelMessage => ({ role: (all.length - 1 - index) % 2 === 0 ? 'user' : 'assistant', content }));

/** The route as the set names it: a lookup carries what it asks for. */
const routeName = (intent: { kind: string; requests?: readonly { target: string }[] }) =>
  intent.kind === 'lookup' && intent.requests?.[0] ? `lookup:${intent.requests[0].target}` : intent.kind;

export async function runRouterCases({ llm, cases, signal, onLog = () => {}, now = Date.now }: {
  llm: LLM;
  cases: readonly RouterCase[];
  signal?: AbortSignal;
  onLog?: (line: string) => void;
  now?: () => number;
}): Promise<RouterReport> {
  const results: RouterResult[] = [];
  for (const item of cases) {
    if (signal?.aborted) break;
    const expected = item.routes.map(route => (route === 'lookup' && item.target ? `lookup:${item.target}` : route)).join(' | ');
    const started = now();
    const result: RouterResult = { name: item.name, prompt: item.prompt, expected, ms: 0, ok: false, ...(item.known && { known: item.known }) };
    try {
      const classified = await classifyRequest(llm, { messages: messagesOf(item) }, { signal, contextTokens: llm.contextTokens });
      if (classified.aborted) break;
      result.got = routeName(classified.intent);
      result.ok = expected.split(' | ').includes(result.got);
    } catch (error) {
      result.error = (error instanceof Error ? error.message : String(error)).split('\n')[0];
    }
    result.ms = now() - started;
    results.push(result);
    const mark = result.ok ? (result.known ? 'FIXED' : 'PASS') : result.known ? 'KNOWN' : 'FAIL';
    onLog(`[${String(results.length).padStart(2, '0')}/${cases.length}] ${mark} ${item.name}  ${(result.ms / 1000).toFixed(1)}s${result.ok ? '' : `  got ${result.got ?? result.error}, expected ${expected}`}${result.known && !result.ok ? `  (${result.known})` : ''}`);
  }
  return {
    results,
    regressions: results.filter(result => !result.ok && !result.known),
    improvements: results.filter(result => result.ok && result.known),
  };
}

/** The summary lines: totals, the regressions the gate rejects, and the known cases that now pass. */
export function formatRouterReport({ results, regressions, improvements }: RouterReport): string[] {
  const passed = results.filter(result => result.ok).length;
  const known = results.filter(result => !result.ok && result.known).length;
  const lines = ['', '=== Router result ===', `passed ${passed}/${results.length}, known failures ${known}, regressions ${regressions.length}`];
  for (const result of regressions) lines.push(`REGRESSION ${result.name}: ${JSON.stringify(result.prompt)} got ${result.got ?? result.error}, expected ${result.expected}`);
  for (const result of improvements) lines.push(`IMPROVED ${result.name}: passes now; remove its \`known\` mark (${result.known})`);
  return lines;
}
