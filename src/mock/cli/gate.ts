/// <reference types="node" />
// The gate: the router set and the scenario sets in one run, each compared with this model's kept
// baseline. One command to run on any model after a change; exits 1 when something that passed no
// longer does. The first run on a model has no baseline: it reports, and --update keeps it.
//
//   make gate                     local model
//   make gate remote              hosted model (OPENAI_API_KEY, billed by OpenAI)
//   make gate remote UPDATE=1     keep this run as the hosted model's baseline
//   make gate ONLY=router,route   a subset
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { LLMFromModel, type LLM } from '../../llm/core';
import { createLLMRemote, DEFAULT_REMOTE_MODEL } from '../../llm/remote';
import { runBenchmark } from '../scenario/benchmark';
import { ACCOUNT, FAKE_ENDPOINT, fakeReads } from '../scenario/fixture';
import { scenarioWallet } from '../scenario/harness';
import { runRouterCases } from '../scenario/router';
import { ROUTER_CASES } from '../scenario/routerCases';
import { createScenarioRunner } from '../scenario/runner';
import {
  compareRouterSnapshots, compareSnapshots, formatComparison, formatRouterComparison, parseRouterSnapshot, parseSnapshot, snapshotOf,
  type RouterSnapshot,
} from '../scenario/snapshot';
import { fetchOnblocBalances } from '../wallet/onblocWallet';
import { FIXED_SETTINGS } from './lib/benchArgs';
import { baselinePath, catalogOf, chooseTargets, modelKey, scenariosOf, type GateTarget } from './lib/gate';
import { parseArgs } from './lib/cli';
import { connectModel, DEFAULT_MODEL_NAME, DEFAULT_SERVER_URL, SERVER_CONTEXT_TOKENS } from './lib/server';

const USAGE = `Usage: bun src/mock/cli/gate.ts [options]
  --remote           hosted OpenAI model (${DEFAULT_REMOTE_MODEL}); needs OPENAI_API_KEY, billed by OpenAI
  --url URL          local server base URL (default ${DEFAULT_SERVER_URL})
  --model NAME       local server model name (default ${DEFAULT_MODEL_NAME}); with --remote, an OpenAI model
  --only A,B         run only these targets (default all)
  --dir DIR          where the baselines are kept (default benchmarks); one folder per model
  --update           keep this run as the model's baseline (rewrites the files of the targets run)`;

const write = (path: string, value: unknown) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
};

type Outcome = { target: GateTarget; line: string; regressions: number; missingBaseline: boolean };

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help')) {
    console.log(USAGE);
    return;
  }
  const { values, flags } = parseArgs(argv, { values: ['url', 'model', 'only', 'dir'], flags: ['remote', 'update'] });
  const remote = flags.has('remote');
  if (remote && values.has('url')) throw new Error('--url applies to the local server, not --remote.');
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (remote && !apiKey) throw new Error('Set OPENAI_API_KEY for --remote.');
  const targets = chooseTargets(values.get('only'));
  const dir = values.get('dir') ?? 'benchmarks';
  const update = flags.has('update');

  const url = values.get('url') ?? DEFAULT_SERVER_URL;
  const model = values.get('model') ?? (remote ? DEFAULT_REMOTE_MODEL : DEFAULT_MODEL_NAME);
  const llm: LLM = remote
    ? createLLMRemote({ apiKey: apiKey!, model: values.get('model') })
    : new LLMFromModel(await connectModel(url, model), { kind: 'local', contextTokens: SERVER_CONTEXT_TOKENS });
  const key = modelKey(remote, model);
  const modelName = remote ? `openai:${model}` : `local:${url} (${model})`;
  const abort = new AbortController();
  process.once('SIGINT', () => abort.abort());
  console.log(`gate on ${modelName}; baselines in ${dir}/${key}${update ? ' (will be rewritten)' : ''}\n`);

  const outcomes: Outcome[] = [];
  for (const target of targets) {
    if (abort.signal.aborted) break;
    const path = baselinePath(dir, key, target);
    const hasBaseline = existsSync(path);
    console.log(`--- ${target}`);
    let regressions = 0;
    let line: string;
    if (target === 'router') {
      const report = await runRouterCases({ llm, cases: ROUTER_CASES, signal: abort.signal, onLog: text => { if (/ FAIL | KNOWN /.test(text)) console.log(text); } });
      if (abort.signal.aborted) break;
      const snapshot: RouterSnapshot = { version: 1, model: modelName, startedAt: new Date().toISOString(), results: report.results };
      const passed = report.results.filter(result => result.ok).length;
      line = `${passed}/${report.results.length} routed as expected`;
      if (hasBaseline) {
        // Against this model's own baseline: only a case that used to pass counts.
        const comparison = compareRouterSnapshots(parseRouterSnapshot(readFileSync(path, 'utf8')), snapshot);
        for (const text of formatRouterComparison(comparison)) console.log(text);
        regressions = comparison.regressions.length;
      } else {
        // No baseline: the cases marked known for the default local model are all that is excused.
        for (const result of report.regressions) console.log(`FAIL ${result.name}: got ${result.got ?? result.error}, expected ${result.expected}`);
        regressions = 0;
        console.log(`no baseline for ${key}: ${report.regressions.length} case(s) fail that are not known for the default local model`);
      }
      if (update) write(path, snapshot);
    } else {
      const catalog = catalogOf(target);
      const startedAt = new Date().toISOString();
      const report = await runBenchmark({
        runner: createScenarioRunner({
          llm, createWallet: scenarioWallet, settings: { temperature: 0, ...FIXED_SETTINGS },
          ...(catalog && { realmCatalog: catalog, readsFactory: () => fakeReads(undefined, { realms: true }) }),
        }),
        target: { kind: 'scenarios', scenarios: scenariosOf(target) },
        runs: 1,
        signal: abort.signal,
        onLog: text => { if (/^\[\d+\/\d+\] FAIL/.test(text)) console.log(text.slice(0, 400)); },
        preflight: async () => {
          const balances = await fetchOnblocBalances({ endpoint: FAKE_ENDPOINT, fetcher: fakeReads().fetcher, account: ACCOUNT }, abort.signal);
          return `fake Onbloc reads work (${Object.keys(balances).length} balances)`;
        },
      });
      if (report.aborted) break;
      const snapshot = snapshotOf(report, { model: modelName, set: target, settings: { temperature: 0, maxOutputTokens: FIXED_SETTINGS.maxOutputTokens }, startedAt });
      line = `${report.passed}/${report.completed} scenarios passed`;
      if (hasBaseline) {
        const comparison = compareSnapshots(parseSnapshot(readFileSync(path, 'utf8')), snapshot);
        for (const text of formatComparison(comparison).slice(2)) console.log(text);
        regressions = comparison.regressions.length;
      } else console.log(`no baseline for ${key}`);
      if (update) write(path, snapshot);
    }
    console.log(`${target}: ${line}${hasBaseline ? '' : ' (no baseline)'}\n`);
    outcomes.push({ target, line, regressions, missingBaseline: !hasBaseline });
  }

  console.log('=== Gate ===');
  for (const outcome of outcomes) {
    console.log(`${outcome.regressions > 0 ? 'FAIL' : 'ok  '} ${outcome.target.padEnd(7)} ${outcome.line}${outcome.regressions > 0 ? `, ${outcome.regressions} regression(s)` : ''}${outcome.missingBaseline ? ', no baseline' : ''}`);
  }
  const total = outcomes.reduce((sum, outcome) => sum + outcome.regressions, 0);
  const without = outcomes.filter(outcome => outcome.missingBaseline).map(outcome => outcome.target);
  if (without.length > 0 && !update) console.log(`\nNo baseline for ${without.join(', ')} on ${key}: run again with UPDATE=1 to keep this run as the baseline.`);
  if (update) console.log(`\nBaselines for ${key} written to ${dir}/${key}${total > 0 ? ` despite ${total} regression(s)` : ''}.`);
  if (abort.signal.aborted || outcomes.length < targets.length) {
    console.log('\nStopped early: the gate is incomplete.');
    process.exitCode = 1;
  } else if (total > 0) {
    console.log(`\n${total} regression(s).`);
    process.exitCode = 1;
  } else console.log('\nNo regression against the baselines that exist.');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
