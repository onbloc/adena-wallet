/// <reference types="node" />
// Talk to the model in your own words, to see how far it gets. The model runs on this Mac via
// llama-server, or with --remote on the hosted OpenAI model. Every request is classified first;
// without an account the chat answers questions only, and --onbloc adds read-only Onbloc tools for
// that account, with mock transaction preparation available by explicit opt-in.
//
//   make chat                                   interactive, local model
//   make chat remote                            interactive, hosted model (OPENAI_API_KEY)
//   make chat PROMPT="Tell me a joke"            one question, then exit
//   make chat ARGS="--onbloc"                    with the wallet
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';

import { AIAgent, formatBalance, type AgentAction, type AgentSettings } from '../../agent';
import { DEFAULT_BUDGET, Harness } from '../../harness/core';
import { createOnblocToolSource, type OnblocMcpConfig } from '../../harness/mcp';
import {
  DEFAULT_GENERATE_SETTINGS,
  GenerateEventType,
  LLMFromModel,
  type LLM,
} from '../../llm/core';
import { createLLMRemote, DEFAULT_REMOTE_CONTEXT_TOKENS, DEFAULT_REMOTE_MODEL } from '../../llm/remote';
import { MOCK_REALM_CATALOG } from '../realm/catalog';
import { FIXTURE } from '../wallet/fixture';
import type { MockWalletSdk } from '../wallet/mockWalletSdk';
import type { Balances } from '../wallet/tokens';
import { createOnblocMockWallet } from '../wallet/onblocWallet';
import { boundedNumber, parseChatArgs, resolveOnblocEnv } from './lib/cli';
import { describeTransaction } from './lib/describeTransaction';
import { connectModel, DEFAULT_MODEL_NAME, DEFAULT_SERVER_URL, SERVER_CONTEXT_TOKENS } from './lib/server';

const USAGE = `Usage: bun src/mock/cli/chat.ts [options]
  --prompt TEXT      ask once and exit instead of chatting
  --remote           use the hosted OpenAI model (${DEFAULT_REMOTE_MODEL}); needs OPENAI_API_KEY
  --onbloc           add Onbloc reads (default MCP URL and address; override with
                     ONBLOC_MCP_URL / ONBLOC_ACCOUNT).
                     ONBLOC_CHAIN_ID selects the chain (default mainnet);
                     a non-mainnet chain requires an explicit MCP URL.
  --allow-transaction-preparation
                     allow mock transfer/approve preparation with --onbloc; never signs or sends
  --allow-realm-calls
                     also allow unsigned realm function calls (needs --allow-transaction-preparation);
                     a request that names no realm is matched to the sample catalog (src/mock/realm), confirmed by you first
  --url URL          local server: OpenAI-compatible base URL (default ${DEFAULT_SERVER_URL})
  --model NAME       local server model name (default ${DEFAULT_MODEL_NAME}); with --remote, an OpenAI model of openaiModels.json
  --temperature T    (default ${DEFAULT_GENERATE_SETTINGS.temperature})
  --max-tokens N     per model call (default ${DEFAULT_GENERATE_SETTINGS.maxOutputTokens})
  --context-tokens N conversation limit (default and max: ${SERVER_CONTEXT_TOKENS} local, ${DEFAULT_REMOTE_CONTEXT_TOKENS} remote)
  --system-file P    use this file as the system prompt

In the chat: /reset (forget the conversation, reset the wallet)  /balances  /help  /exit`;

type Options = {
  prompt?: string;
  /** The OpenAI key for --remote; the local server otherwise. */
  remoteKey?: string;
  url: string;
  model: string;
  temperature: number;
  maxTokens: number;
  contextTokens: number;
  system?: string;
  onbloc?: OnblocMcpConfig & { account: string; chainId: string };
  allowTransactionPreparation: boolean;
  allowRealmCalls: boolean;
};

function parseOptions(argv: string[]): Options {
  const { values, flags, allowTransactionPreparation, allowRealmCalls, remote } = parseChatArgs(argv);
  const systemFile = values.get('system-file');
  const remoteKey = remote ? process.env.OPENAI_API_KEY?.trim() : undefined;
  if (remote && !remoteKey) throw new Error('Set OPENAI_API_KEY for --remote.');
  let onbloc: Options['onbloc'];
  if (flags.has('onbloc')) onbloc = resolveOnblocEnv(process.env);
  const contextLimit = remote ? DEFAULT_REMOTE_CONTEXT_TOKENS : SERVER_CONTEXT_TOKENS;

  return {
    prompt: values.get('prompt'),
    remoteKey,
    onbloc,
    allowTransactionPreparation,
    allowRealmCalls,
    url: values.get('url') ?? DEFAULT_SERVER_URL,
    model: values.get('model') ?? DEFAULT_MODEL_NAME,
    temperature: boundedNumber(values, 'temperature', DEFAULT_GENERATE_SETTINGS.temperature, 0, 2, false),
    maxTokens: boundedNumber(values, 'max-tokens', DEFAULT_GENERATE_SETTINGS.maxOutputTokens, 1, 4095),
    contextTokens: boundedNumber(values, 'context-tokens', contextLimit, 1, contextLimit),
    system: systemFile ? readFileSync(systemFile, 'utf8') : undefined,
  };
}

const dim = (text: string) => (process.stdout.isTTY ? `\x1b[2m${text}\x1b[0m` : text);
const json = (value: unknown) => JSON.stringify(value) ?? 'undefined';

const formatBalances = (balances: Balances) =>
  Object.entries(balances)
    .map(([token, amount]) => `${amount} ${token}`)
    .join(', ');

function printBalances(balances: Record<string, Balances>, you: string | undefined) {
  for (const [address, held] of Object.entries(balances)) {
    const label =
      address === you ? 'My address (you)' : (FIXTURE.contacts.find((c) => c.address === address)?.alias ?? address);
    console.log(`  ${label}: ${formatBalances(held)}`);
  }
}

/** The agent, which keeps the conversation, and with --allow-transaction-preparation its mock wallet. */
type Session = { agent: AIAgent; sdk?: MockWalletSdk };

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const llm: LLM = options.remoteKey
    ? createLLMRemote({ apiKey: options.remoteKey, model: options.model === DEFAULT_MODEL_NAME ? undefined : options.model })
    : new LLMFromModel(await connectModel(options.url, options.model), { kind: 'local', contextTokens: SERVER_CONTEXT_TOKENS });

  const rl = createInterface({ input: process.stdin, output: process.stdout });

  // Lines go through a queue: with piped input, all of them arrive (and the
  // input closes) while an answer is still being written.
  const queued: string[] = [];
  let waiting: ((line: string | null) => void) | null = null;
  let inputEnded = false;
  rl.on('line', (line) => {
    if (waiting) {
      const resolve = waiting;
      waiting = null;
      resolve(line);
    } else {
      queued.push(line);
    }
  });
  rl.on('close', () => {
    inputEnded = true;
    waiting?.(null);
    waiting = null;
  });
  /** The next line the user types; null once the input is over. */
  const ask = (prompt: string): Promise<string | null> => {
    if (!inputEnded) {
      rl.setPrompt(prompt);
      rl.prompt();
    }
    const next = queued.shift();
    if (next !== undefined) return Promise.resolve(next);
    if (inputEnded) return Promise.resolve(null);
    return new Promise((resolve) => {
      waiting = resolve;
    });
  };

  const you = options.onbloc?.account;

  /** Prepared, never signed: the user signs in their own wallet. */
  const printAction = (action: AgentAction) => {
    if (action.kind === 'handoff') {
      const { from, to, amount } = action.request;
      console.log(`  [${action.component} handed to the ${action.provider} screen] ${amount === undefined ? '' : `${amount} `}${from} -> ${to}`);
      return;
    }
    const { summary, simulation } = action;
    const { title, rows, warning } = describeTransaction(summary);
    console.log(`  [transaction prepared, not signed] ${title}`);
    if (warning !== undefined) console.log(`    warning: ${warning}`);
    for (const [label, value] of rows) console.log(`    ${label}: ${value}`);
    if (simulation?.ok === true) {
      const detail = [['gas used', simulation.gasUsed], ['storage deposit', simulation.storageDeposit], ['total cost', simulation.totalCost], ['', simulation.note]]
        .flatMap(([label, value]) => (value ? [`${label} ${value}`.trim()] : []));
      console.log(`    Dry run: would succeed${detail.length ? ` (${detail.join(', ')}; amounts in base units)` : ''}`);
    } else if (simulation) console.log('    Dry run: unavailable');
  };

  // Read-only runs need no mock wallet or upfront balance fetch.
  const newSession = async (): Promise<Session> => {
    if (!options.onbloc) return { agent: new AIAgent({ llm, harness: new Harness() }) };
    let sdk: MockWalletSdk | undefined;
    if (options.allowTransactionPreparation) {
      console.error('loading balances from Onbloc...');
      sdk = await createOnblocMockWallet({ onbloc: options.onbloc });
    }
    const harness = new Harness({
      toolSources: [createOnblocToolSource(options.onbloc)],
      budget: { ...DEFAULT_BUDGET, maxTokens: 2 * llm.contextTokens, timeoutMs: 5 * 60_000 },
    });
    const agent = sdk
      ? new AIAgent({ llm, harness, chainId: options.onbloc.chainId, wallet: sdk, onAction: printAction, tokenSymbols: sdk.getTokenSymbols(options.onbloc.account),
        realmCatalog: options.allowRealmCalls ? MOCK_REALM_CATALOG : undefined })
      : new AIAgent({ llm, harness, chainId: options.onbloc.chainId });
    return { agent, sdk };
  };
  let session = await newSession();

  let turnAbort: AbortController | null = null;
  rl.on('SIGINT', () => (turnAbort ? turnAbort.abort() : rl.close()));

  /** One question and the model's whole answer, tools included. */
  async function ask1(text: string) {
    const controller = new AbortController();
    turnAbort = controller;
    let lineOpen = false;
    const endLine = () => {
      if (lineOpen) process.stdout.write('\n');
      lineOpen = false;
    };

    try {
      const settings: AgentSettings = {
        prompt: text,
        system: options.system,
        temperature: options.temperature,
        maxOutputTokens: options.maxTokens,
      };
      const events = session.agent.run(settings, {
        account: options.onbloc?.account,
        contextTokens: options.contextTokens,
        allowTransactionPreparation: options.allowTransactionPreparation,
        allowRealmCalls: options.allowRealmCalls,
        signal: controller.signal,
      });
      for await (const event of events) {
        switch (event.type) {
          case GenerateEventType.Text:
            process.stdout.write(event.delta);
            lineOpen = true;
            break;
          case GenerateEventType.Reasoning:
            break;
          case GenerateEventType.ToolCall:
            endLine();
            console.log(dim(`  > ${event.name}(${json(event.input)})${event.invalid ? '  [INVALID]' : ''}`));
            break;
          case GenerateEventType.ToolResult:
            console.log(dim(`    -> ${json(event.output)}`));
            break;
          case GenerateEventType.ToolError:
            console.log(dim(`    ! ${event.error}`));
            break;
          case GenerateEventType.Done: {
            endLine();
            const { totalMs, outputTokens, tokensPerSec } = event.metrics;
            const stats = [`${(totalMs / 1000).toFixed(1)}s`];
            if (outputTokens !== undefined) stats.push(`${outputTokens} tokens`);
            if (tokensPerSec !== undefined) stats.push(`${tokensPerSec.toFixed(1)} tok/s`);
            console.log(dim(`  (${event.aborted ? 'stopped, ' : ''}${stats.join(', ')})`));
            for (const warning of event.warnings) console.log(dim(`  warning: ${warning}`));
          }
        }
      }
    } catch (error) {
      endLine();
      console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
      console.error('(this question was not added to the conversation)');
      if (options.prompt !== undefined) process.exitCode = 1;
    } finally {
      turnAbort = null;
    }
  }

  const mode = !options.onbloc ? 'no account: questions only (--onbloc links the Onbloc account)'
    : options.allowRealmCalls ? 'Onbloc reads + mock transaction preparation + realm function calls (never signs or sends)'
      : options.allowTransactionPreparation ? 'Onbloc reads + mock transaction preparation (never signs or sends; --allow-realm-calls adds realm calls)'
        : 'Onbloc reads only (--allow-transaction-preparation enables mock transaction preparation)';
  console.error(`model: ${options.remoteKey ? `openai:${options.model === DEFAULT_MODEL_NAME ? DEFAULT_REMOTE_MODEL : options.model}` : `${options.model} @ ${options.url}`} - ${mode}`);

  if (options.prompt !== undefined) {
    await ask1(options.prompt);
    rl.close();
    return;
  }

  console.error('Type a question. /help for commands, Ctrl-C to stop an answer or to quit.\n');
  while (true) {
    const line = await ask('> ');
    if (line === null) break;
    const text = line.trim();
    if (text === '') continue;

    if (text === '/exit' || text === '/quit') break;
    if (text === '/help') {
      console.log(USAGE.slice(USAGE.indexOf('In the chat:')));
    } else if (text === '/reset') {
      session.agent.reset();
      session = await newSession();
      console.log(session.sdk ? '  conversation and wallet reset' : '  conversation reset');
    } else if (text === '/balances') {
      if (session.sdk) printBalances(session.sdk.inspect().balances, you);
      else if (options.onbloc) {
        try {
          const balance = await session.agent.getBalance({ kind: 'all' }, { account: options.onbloc.account });
          console.log(`  ${formatBalance(balance)}`);
        } catch (error) {
          console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
        }
      } else console.log('  No account: start with --onbloc.');
    } else if (text.startsWith('/')) {
      console.log(`  unknown command: ${text} (try /help)`);
    } else {
      await ask1(text);
    }
  }
  rl.close();
}

main().then(
  // Exit explicitly: after Ctrl-C the aborted request keeps the process alive.
  () => process.exit(process.exitCode ?? 0),
  (error) => {
    console.error(error instanceof Error ? error.message : error);
    console.error(`\n${USAGE}`);
    process.exit(1);
  }
);
