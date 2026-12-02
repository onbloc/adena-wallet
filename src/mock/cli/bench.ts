/// <reference types="node" />
// The benchmark: the scenarios (or one prompt) run many times on the local model, or with --remote
// on the hosted OpenAI model, then pass rates, tool-choice rates and times are reported.
//
//   make bench                                  all scenarios once, temperature 0
//   make bench SET=repeat                       the six hard cases x10 at temperature 0.7
//   make bench SET=follow RUNS=5 ARGS="--temperature 0.7"
//   make bench SET=chain                       an approval then a deposit, one confirmation per step
//   make bench SET=realm                       realm actions proposed from the sample catalog, confirmed, prepared
//   make bench PROMPT="Send half to carol"      one prompt x10, counting the distinct outcomes
//   make bench remote SET=repeat                the hosted model (OPENAI_API_KEY)
import { readFileSync, writeFileSync } from 'node:fs';

import { LLMFromModel, type LLM } from '../../llm/core';
import { createLLMRemote, DEFAULT_REMOTE_MODEL } from '../../llm/remote';
import { runBenchmark } from '../scenario/benchmark';
import { compareSnapshots, formatComparison, parseSnapshot, snapshotOf } from '../scenario/snapshot';
import { MOCK_CHAIN_CATALOG, MOCK_REALM_CATALOG } from '../realm/catalog';
import { ACCOUNT, FAKE_ENDPOINT, fakeReads } from '../scenario/fixture';
import { scenarioWallet } from '../scenario/harness';
import { createScenarioRunner } from '../scenario/runner';
import { fetchOnblocBalances } from '../wallet/onblocWallet';
import { BENCH_USAGE, parseBenchArgs } from './lib/benchArgs';
import { connectModel, DEFAULT_MODEL_NAME, SERVER_CONTEXT_TOKENS } from './lib/server';

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help')) {
    console.log(BENCH_USAGE);
    return;
  }
  const args = parseBenchArgs(argv);
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (args.remote && !apiKey) throw new Error('Set OPENAI_API_KEY for --remote.');

  const model = args.model ?? (args.remote ? DEFAULT_REMOTE_MODEL : DEFAULT_MODEL_NAME);
  const llm: LLM = args.remote
    ? createLLMRemote({ apiKey: apiKey!, model: args.model })
    : new LLMFromModel(await connectModel(args.url, model), { kind: 'local', contextTokens: SERVER_CONTEXT_TOKENS });

  const abort = new AbortController();
  // The first Ctrl-C stops after the current run and still prints the report; a second one kills.
  process.once('SIGINT', () => abort.abort());

  const { settings } = args;
  const startedAt = new Date().toISOString();
  const report = await runBenchmark({
    runner: createScenarioRunner({
      llm, createWallet: scenarioWallet, settings,
      ...(args.realms && { realmCatalog: args.realms === 'chain' ? MOCK_CHAIN_CATALOG : MOCK_REALM_CATALOG, readsFactory: () => fakeReads(undefined, { realms: true }) }),
    }),
    target: args.target,
    runs: args.runs,
    signal: abort.signal,
    onLog: (line) => console.log(line),
    header: [
      `platform: ${process.platform} ${process.arch}`,
      `model: ${args.remote ? `openai:${model}` : `local:${args.url} (${model})`}`,
      `settings: temperature ${settings.temperature}, max output tokens ${settings.maxOutputTokens}, reasoning ${settings.reasoning}`,
      `scenarios: ${args.label}`,
      'wallet: mock wallet, fake Onbloc reads (10 GNOT, 250 GNS), contact carol',
      `started: ${startedAt}`,
    ],
    // The fake reads run through the MCP client; find out before the model is busy.
    preflight: async () => {
      const balances = await fetchOnblocBalances({ endpoint: FAKE_ENDPOINT, fetcher: fakeReads().fetcher, account: ACCOUNT }, abort.signal);
      return `fake Onbloc reads work (${Object.entries(balances).map(([token, amount]) => `${amount} ${token}`).join(', ')})`;
    },
  });

  if (args.target.kind !== 'scenarios' || (!args.out && !args.baseline)) return;
  if (report.aborted) {
    console.log('\nStopped early: the result is not kept or compared.');
    return;
  }
  const snapshot = snapshotOf(report, {
    model: args.remote ? `openai:${model}` : `local:${args.url} (${model})`,
    set: args.label,
    settings: { temperature: settings.temperature, maxOutputTokens: settings.maxOutputTokens },
    startedAt,
  });
  if (args.baseline) {
    const comparison = compareSnapshots(parseSnapshot(readFileSync(args.baseline, 'utf8')), snapshot, args.tolerance);
    for (const line of formatComparison(comparison, args.tolerance)) console.log(line);
    if (comparison.regressions.length > 0) process.exitCode = 1;
  }
  if (args.out) {
    writeFileSync(args.out, `${JSON.stringify(snapshot, null, 2)}\n`);
    console.log(`\nresult kept in ${args.out}`);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
