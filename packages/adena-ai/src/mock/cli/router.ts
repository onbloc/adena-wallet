/// <reference types="node" />
// The router regression set: one classification per case on the local model, or with --remote on
// the hosted OpenAI model. Exits 1 when a case that is not marked `known` routes wrongly.
//
//   make router            local model
//   make router remote     hosted model (OPENAI_API_KEY)
import { writeFileSync } from 'node:fs';

import { LLMFromModel, type LLM } from '../../llm/core';
import { createLLMRemote, DEFAULT_REMOTE_MODEL } from '../../llm/remote';
import { formatRouterReport, runRouterCases } from '../scenario/router';
import { ROUTER_CASES } from '../scenario/routerCases';
import { parseArgs } from './lib/cli';
import { connectModel, DEFAULT_MODEL_NAME, DEFAULT_SERVER_URL, SERVER_CONTEXT_TOKENS } from './lib/server';

const USAGE = `Usage: bun src/mock/cli/router.ts [options]
  --remote           hosted OpenAI model (${DEFAULT_REMOTE_MODEL}); needs OPENAI_API_KEY, billed by OpenAI
  --url URL          local server base URL (default ${DEFAULT_SERVER_URL})
  --model NAME       local server model name (default ${DEFAULT_MODEL_NAME}); with --remote, an OpenAI model
  --out FILE         keep every case's route (prompt, expected, got, time) as JSON, for triage and comparison`;

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help')) {
    console.log(USAGE);
    return;
  }
  const { values, flags } = parseArgs(argv, { values: ['url', 'model', 'out'], flags: ['remote'] });
  const remote = flags.has('remote');
  if (remote && values.has('url')) throw new Error('--url applies to the local server, not --remote.');
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (remote && !apiKey) throw new Error('Set OPENAI_API_KEY for --remote.');

  const model = values.get('model');
  const llm: LLM = remote
    ? createLLMRemote({ apiKey: apiKey!, model })
    : new LLMFromModel(await connectModel(values.get('url') ?? DEFAULT_SERVER_URL, model ?? DEFAULT_MODEL_NAME), { kind: 'local', contextTokens: SERVER_CONTEXT_TOKENS });

  const abort = new AbortController();
  process.once('SIGINT', () => abort.abort());
  const modelName = `${remote ? `openai:${model ?? DEFAULT_REMOTE_MODEL}` : `local:${values.get('url') ?? DEFAULT_SERVER_URL} (${model ?? DEFAULT_MODEL_NAME})`}`;
  console.log(`model: ${modelName}`);
  const report = await runRouterCases({ llm, cases: ROUTER_CASES, signal: abort.signal, onLog: line => console.log(line) });
  for (const line of formatRouterReport(report)) console.log(line);
  const out = values.get('out');
  if (out) {
    writeFileSync(out, `${JSON.stringify({ version: 1, model: modelName, startedAt: new Date().toISOString(), results: report.results }, null, 2)}\n`);
    console.log(`\nresult kept in ${out}`);
  }
  if (report.regressions.length > 0 || report.results.length < ROUTER_CASES.length) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
