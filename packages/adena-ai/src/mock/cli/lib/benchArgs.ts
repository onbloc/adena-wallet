import { DEFAULT_REMOTE_MODEL, resolveOpenAIModel } from '../../../llm/remote';
import type { BenchmarkTarget } from '../../scenario/benchmark';
import type { ScenarioSettings } from '../../scenario/runner';
import { PARAPHRASE_DEV_SCENARIOS, PARAPHRASE_HELD_SCENARIOS } from '../../scenario/paraphrases';
import {
  ARGUMENT_SCENARIOS,
  ENGLISH_SCENARIOS,
  EXTRA_SCENARIOS,
  FIX_SCENARIOS,
  FOLLOW_UP_SCENARIOS,
  KOREAN_SCENARIOS,
  CHAIN_SCENARIOS,
  READ_SCENARIOS,
  REALM_SCENARIOS,
  REPEAT_SCENARIOS,
  ROUTING_SCENARIOS,
  SCENARIOS,
  TYPO_SCENARIOS,
  type Scenario,
} from '../../scenario/scenarios';
import { boundedNumber, parseArgs } from './cli';
import { DEFAULT_MODEL_NAME, DEFAULT_SERVER_URL } from './server';

/** The scenario sets `--set` chooses from. */
export const BENCH_SETS = {
  en: ENGLISH_SCENARIOS,
  ko: KOREAN_SCENARIOS,
  all: [...SCENARIOS, ...EXTRA_SCENARIOS],
  typo: TYPO_SCENARIOS,
  args: ARGUMENT_SCENARIOS,
  route: ROUTING_SCENARIOS,
  reads: READ_SCENARIOS,
  follow: FOLLOW_UP_SCENARIOS,
  fix: FIX_SCENARIOS,
  realm: REALM_SCENARIOS,
  chain: CHAIN_SCENARIOS,
  para: PARAPHRASE_DEV_SCENARIOS,
  held: PARAPHRASE_HELD_SCENARIOS,
  repeat: REPEAT_SCENARIOS,
} as const satisfies Record<string, readonly Scenario[]>;

export type BenchSet = keyof typeof BENCH_SETS;

export const BENCH_RUNS_RANGE = { min: 1, max: 1000 } as const;
/** How often a sampled set or a prompt repeats by default; the temperature-0 sets run once. */
export const DEFAULT_REPEAT_RUNS = 10;

/** Fixed, so results compare across runs and builds; only `--temperature` and `--max-tokens` change them. */
export const FIXED_SETTINGS = { maxOutputTokens: 512, reasoning: 'none' } as const;
/** The Repeat set samples on purpose: at temperature 0 a repeat only repeats itself. */
const REPEAT_TEMPERATURE = 0.7;

export const BENCH_USAGE = `Usage: bun src/mock/cli/bench.ts [options]
  --set NAME         scenarios to run: ${Object.keys(BENCH_SETS).join(' | ')} (default all)
  --prompt TEXT      run this one prompt (any language) instead and count the distinct outcomes
  --runs N           times each scenario (or the prompt) runs, ${BENCH_RUNS_RANGE.min}-${BENCH_RUNS_RANGE.max}
                     (default ${DEFAULT_REPEAT_RUNS} for --set repeat and --prompt, else 1)
  --temperature T    default ${REPEAT_TEMPERATURE} for --set repeat, else 0
  --max-tokens N     per model call (default ${FIXED_SETTINGS.maxOutputTokens})
  --catalog          offer the sample realm catalog to every scenario (always on for --set realm), to see whether it disturbs the others
  --out FILE         keep the result of a scenario set as JSON (a baseline for later runs)
  --baseline FILE    compare with a kept result: exits 1 when a scenario's pass rate fell
  --tolerance X      pass-rate drop (0-1) still counted as noise in that comparison (default 0)
  --remote           hosted OpenAI model (${DEFAULT_REMOTE_MODEL}); needs OPENAI_API_KEY, billed by OpenAI
  --url URL          local server base URL (default ${DEFAULT_SERVER_URL})
  --model NAME       local server model name (default ${DEFAULT_MODEL_NAME}); with --remote, an OpenAI model
                     that supports no reasoning and temperature sampling`;

export type BenchArgs = {
  target: BenchmarkTarget;
  /** `--set` name, or `prompt`. */
  label: string;
  runs: number;
  settings: Required<Pick<ScenarioSettings, 'temperature' | 'maxOutputTokens' | 'reasoning'>>;
  remote: boolean;
  out?: string;
  baseline?: string;
  tolerance: number;
  /** Which sample catalog the set needs, with the fake realm index. */
  realms?: 'sample' | 'chain';
  url: string;
  model?: string;
};

export function parseBenchArgs(argv: string[]): BenchArgs {
  const { values, flags } = parseArgs(argv, {
    values: ['set', 'prompt', 'runs', 'temperature', 'max-tokens', 'url', 'model', 'out', 'baseline', 'tolerance'],
    flags: ['remote', 'catalog'],
  });
  const remote = flags.has('remote');
  if (remote && values.has('url')) throw new Error('--url applies to the local server, not --remote.');
  if (values.has('set') && values.has('prompt')) throw new Error('--set and --prompt are alternatives.');

  const prompt = values.get('prompt');
  if (prompt !== undefined && prompt.trim() === '') throw new Error('--prompt must not be empty.');
  const set = values.get('set') ?? 'all';
  if (prompt === undefined && !Object.hasOwn(BENCH_SETS, set)) {
    throw new Error(`Unknown --set "${set}"; use one of: ${Object.keys(BENCH_SETS).join(', ')}`);
  }
  const sampled = prompt !== undefined || set === 'repeat';
  if (prompt !== undefined && (values.has('out') || values.has('baseline'))) throw new Error('--out and --baseline apply to a scenario set, not --prompt.');
  if (remote) {
    const model = resolveOpenAIModel(values.get('model') ?? DEFAULT_REMOTE_MODEL);
    if (model.reasoning.supported && !model.reasoning.efforts.includes(FIXED_SETTINGS.reasoning)) {
      throw new Error(`Benchmark model "${model.id}" must support reasoning none and temperature sampling.`);
    }
  }

  return {
    target: prompt === undefined ? { kind: 'scenarios', scenarios: BENCH_SETS[set as BenchSet] } : { kind: 'prompt', prompt },
    label: prompt === undefined ? set : 'prompt',
    runs: boundedNumber(values, 'runs', sampled ? DEFAULT_REPEAT_RUNS : 1, BENCH_RUNS_RANGE.min, BENCH_RUNS_RANGE.max),
    settings: {
      ...FIXED_SETTINGS,
      temperature: boundedNumber(values, 'temperature', set === 'repeat' && prompt === undefined ? REPEAT_TEMPERATURE : 0, 0, 2, false),
      maxOutputTokens: boundedNumber(values, 'max-tokens', FIXED_SETTINGS.maxOutputTokens, 1, 4095),
    },
    remote,
    out: values.get('out'),
    baseline: values.get('baseline'),
    tolerance: boundedNumber(values, 'tolerance', 0, 0, 1, false),
    realms: prompt === undefined && set === 'chain' ? 'chain'
      : flags.has('catalog') || (prompt === undefined && (set === 'realm' || set === 'para' || set === 'held')) ? 'sample' : undefined,
    url: values.get('url') ?? DEFAULT_SERVER_URL,
    model: values.get('model'),
  };
}
