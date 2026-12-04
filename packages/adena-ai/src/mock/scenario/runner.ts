// Runs requests through a stateful agent over fixed Onbloc reads. The caller supplies the model
// and wallet, so local and hosted runs share the same runner.
import { AIAgent, type PreparedTransaction, type RealmCatalog, type SwapRequest, type TurnDiagnostic, type WalletSdk } from '../../agent';
import { DEFAULT_BUDGET, Harness } from '../../harness/core';
import { createOnblocToolSource, type OnblocMcpConfig } from '../../harness/mcp';
import { GenerateEventType, type LLM } from '../../llm/core';
import { ACCOUNT, FAKE_ENDPOINT, TOKEN_SYMBOLS, fakeReads, type ScenarioReadsFactory } from './fixture';
import { TimingLLM, type Stage } from './timing';

export type ScenarioRun = {
  prepared: PreparedTransaction[];
  calls: { name: string; input: unknown; invalid: boolean }[];
  results: { name: string; output: unknown }[];
  text: string;
  /** What the host's swap screen was asked to open this turn. */
  swaps: SwapRequest[];
  /** The model calls of this turn, in order, with their times. */
  stages: Stage[];
  /** How the agent reports the turn: its route, outcome and where a realm or swap request stands. */
  diagnostic?: TurnDiagnostic;
};

/** How one request runs. */
export type ScenarioOptions = {
  signal?: AbortSignal;
  /** False: no wallet is linked, so the agent has no account. Defaults to true. */
  account?: boolean;
  onDiagnostic?: (diagnostic: TurnDiagnostic) => void | Promise<void>;
  /** The agent has the host's swap screen (GnoSwap, GNOT and GNS), as an app that offers swaps does. */
  swap?: boolean;
};

export type ScenarioRunner = {
  /** One request in a fresh conversation. */
  ask(prompt: string, options?: ScenarioOptions): Promise<ScenarioRun>;
  /** A sequence that keeps one conversation. */
  chat(prompts: readonly string[], options?: ScenarioOptions): Promise<ScenarioRun[]>;
};

/** Generation settings of every turn. */
export type ScenarioSettings = { temperature?: number; maxOutputTokens?: number; reasoning?: 'none' | 'provider-default' };

/** Builds the wallet that prepares transactions; `onbloc` is the fake Onbloc it may read balances from. */
export type ScenarioWalletFactory = (onbloc: OnblocMcpConfig) => WalletSdk;

async function collectTurn(
  agent: AIAgent,
  transactions: PreparedTransaction[],
  swaps: SwapRequest[],
  timing: TimingLLM,
  prompt: string,
  settings: ScenarioSettings,
  allowTransactionPreparation: boolean,
  allowRealmCalls: boolean,
  { signal, account = true, onDiagnostic }: ScenarioOptions
) {
  const start = transactions.length;
  const startSwaps = swaps.length;
  const run: ScenarioRun = { prepared: [], calls: [], results: [], text: '', swaps: [], stages: [] };
  timing.take();
  const runOptions = { account: account ? ACCOUNT : undefined, allowTransactionPreparation, allowRealmCalls, signal,
    onDiagnostic: async (diagnostic: TurnDiagnostic) => { run.diagnostic = diagnostic; await onDiagnostic?.(diagnostic); } };
  for await (const event of agent.run({ prompt, ...settings }, runOptions)) {
    if (event.type === GenerateEventType.ToolCall) {
      run.calls.push({ name: event.name, input: event.input, invalid: Boolean(event.invalid) });
    } else if (event.type === GenerateEventType.ToolResult) {
      run.results.push({ name: event.name, output: event.output });
    } else if (event.type === GenerateEventType.Text) {
      run.text += event.delta;
    }
  }
  run.prepared = transactions.slice(start);
  run.swaps = swaps.slice(startSwaps);
  run.stages = timing.take();
  return run;
}

export function createScenarioRunner({
  llm,
  createWallet,
  allowTransactionPreparation = true,
  settings = { temperature: 0 },
  readsFactory = fakeReads,
  realmCatalog,
}: {
  llm: LLM;
  createWallet: ScenarioWalletFactory;
  allowTransactionPreparation?: boolean;
  settings?: ScenarioSettings;
  readsFactory?: ScenarioReadsFactory;
  /** Offers the catalog to every conversation and allows realm calls. */
  realmCatalog?: RealmCatalog;
}): ScenarioRunner {
  const timing = new TimingLLM(llm);

  /** A fresh agent, so a request starts a conversation of its own. */
  function startConversation(withSwap = false) {
    const mcp = readsFactory();
    const onbloc = { endpoint: FAKE_ENDPOINT, fetcher: mcp.fetcher };
    const prepared: PreparedTransaction[] = [];
    const swaps: SwapRequest[] = [];
    const agent = new AIAgent({
      llm: timing,
      harness: new Harness({
        toolSources: [createOnblocToolSource(onbloc)],
        budget: { ...DEFAULT_BUDGET, timeoutMs: 5 * 60_000 },
      }),
      wallet: createWallet(onbloc),
      onAction: (action) => {
        if (action.kind === 'transaction') prepared.push(action);
        else swaps.push(action.request);
      },
      tokenSymbols: TOKEN_SYMBOLS,
      realmCatalog,
      ...(withSwap && { swap: { provider: 'GnoSwap', tokens: ['GNOT', 'GNS'] } }),
    });
    return { agent, prepared, swaps };
  }

  return {
    async ask(prompt, options = {}) {
      const { agent, prepared, swaps } = startConversation(options.swap);
      return collectTurn(agent, prepared, swaps, timing, prompt, settings, allowTransactionPreparation, realmCatalog !== undefined, options);
    },
    async chat(prompts, options = {}) {
      const { agent, prepared, swaps } = startConversation(options.swap);
      const turns: ScenarioRun[] = [];
      for (const prompt of prompts) turns.push(await collectTurn(agent, prepared, swaps, timing, prompt, settings, allowTransactionPreparation, realmCatalog !== undefined, options));
      return turns;
    },
  };
}
