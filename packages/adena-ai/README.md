# adena-ai

An injectable wallet assistant for browser, Node and React Native applications. `AIAgent` reads through a
bounded harness and prepares unsigned transactions through the host's `WalletSdk`
implementation. It never signs, broadcasts, or handles private keys.

The CLI chat and the scenario tests are Mac testbeds; neither is part of the library package.

## Design principles

Every part of the code follows these rules; a change that bends one needs a reason in its commit.

- **Nothing is signed or sent.** The agent prepares an unsigned draft, or hands a request to the
  host's own screen. The user signs in the host's wallet; the library never holds a key.
- **Values come from the user's words or the contract's signature, never from the model.** A
  recipient, an amount, a token and every argument of a realm call are prepared only when the user
  wrote them, checked by code against the sentence. The model may name which token or function is
  meant; it may not put one for another or fill a value in.
- **What the sentence cannot settle is asked, not guessed.** A request that needs data outside the
  words (a swap's route and quote) is not prepared: the host's own component takes it
  ([the action](src/agent/README.md#what-the-host-receives-one-action)).
- **The reply cannot claim what did not happen.** The result of a preparation, a swap hand-off and
  the capability list are written by code; a model-written answer is checked against what the tools
  returned (`answerGuard.ts`).
- **The model never sees `tx` or keys**, and the host holds the confirmation state.
- **Transactions are prepared from English or Korean requests**; other languages get a restatement.

Where to start reading: `src/agent/agent.ts` is one turn, from classification to answer;
`requestIntent.ts` is the routing and the parser; `preparationEvidence.ts` and `amountEvidence.ts`
are the checks that the user wrote each value; `wallet/tools.ts` is the only code between the model
and the wallet; `action.ts` is what the host receives. The docs linked here follow the same order
([structure](src/README.md), [intent-first execution](src/agent/README.md#intent-first-wallet-execution),
[wallet layers](src/agent/wallet/README.md#wallet-layers-and-tool-calling), [host integration](src/agent/wallet/README.md#host-wallet-integration)).

## Status and known gaps

What is verified, and what is not, as of this revision:

- **Unit tests** cover the agent, the harness, the wallet adapter and the testbeds
  (`npm test`; typecheck and lint are part of `make test`).
- **Scenario benchmarks** run against a local Qwen3.5-2B and the hosted `gpt-6-luna`; the kept
  results are in [`benchmarks/`](benchmarks/README.md). Their numbers are observations on one
  author's phrasings, not a measure of accuracy for real users: no real user utterances exist yet.
- **Not run on a phone**: `llm/device` has unit tests with the native modules mocked only (see
  [Local (on-device) models](src/llm/README.md#local-on-device-models)).
- **The host side is outside this repository**: the `WalletSdk` implementation, the card or screen
  for each action, the swap screen, the token-alias table and a "what can I ask" button are the app's.
  Adena mobile is integrating the library (below); that work is in progress, and this revision has not
  been checked against it.
- **Swaps are a hand-off**, not a transaction; the agent attaches no coins to a realm call, and it
  cannot prepare a call whose arguments are data outside the sentence (a quote, a route).
- **Token aliases** (`그노트` for `GNOT`) are read for transfers and approvals, not for lookups.
- **Known failures on the hosted model**: the router sometimes sends an explanation question to a
  lookup (`explain a difference`); the English `chain` pair (a deposit by catalog) fails and its
  cause is not isolated (the benchmark now reports the route and the catalog stage of a failed
  scenario); a follow-up such as "do it again" is answered with a confirming question rather than
  by asking for the recipient (nothing is prepared); Korean "보내주면 좋겠어" is routed to chat; and
  six `held` phrasings fail (blind, so not listed).

## Adena mobile integration (in progress)

The library is being wired into the Adena mobile wallet on the branch
[`feat/mobile-ai-package`](https://github.com/onbloc/adena-wallet/tree/feat/mobile-ai-package) of
`onbloc/adena-wallet`. What its README says, as of this writing:

- **How it is included**: this repository is a full-history git subtree at `packages/adena-ai`, built
  before the app is typechecked or bundled and synced with `git subtree pull` from this repository's
  `main`. The branch is synced to `7486b74`; later commits here (including the move of the docs) are
  not in it yet.
- **What the app does**: a **Chat** tab on Gno mainnet and Onyx, using the network selected in Adena.
  AI settings choose OpenAI (the user's own key, kept only in Keychain/Keystore) or the on-device Qwen
  model (download, unload, delete). Conversations are stored encrypted per account and network. The
  agent reads public chain data and prepares a transfer; **Review** opens Adena's fee and review
  sheet, and only **Confirm and send** signs, through the app's `TransactionService`.
- **What it does not wire yet**: allowance approvals are not exposed. The README names transfers only;
  realm calls from a catalog, the swap hand-off, the capability list and token aliases are what this
  library offers beyond that.
- **Safety choices made there**: GRC20 assets are identified by their registry key (`realm.SYMBOL`) and
  an ambiguous symbol asks the user to choose; unsupported or custom networks cannot use Chat; the MCP
  endpoints in `src/config/ai.ts` are development ones, and production-approved endpoints are required
  before release.

## Stack

Library: TypeScript, AI SDK v7, Zod v4, MCP. Browser builds target ES2022; Node requires 22.12+.
The model runs on the phone through llama.rn (`llm/device`, optional) or on the hosted OpenAI model;
the testbeds run it on a Mac through llama-server (llama.cpp) or on the hosted model.

## Quick start

The package is private and is packed, not published: `npm install && npm run build && npm pack`. The app supplies `ai` and `zod`
(peers). More on installing, TypeScript support and the imports in [the agent docs](src/agent/README.md#use-as-a-library).

```ts
import { AIAgent } from 'adena-ai-llm-poc';
import { createLLMRemote } from 'adena-ai-llm-poc/llm/remote';
import { Harness } from 'adena-ai-llm-poc/harness';
import { createOnblocToolSource } from 'adena-ai-llm-poc/harness/onbloc';

// The key, the endpoint-chain pair and the wallet come from trusted host configuration.
const llm = createLLMRemote({ apiKey, contextTokens });
const harness = new Harness({ toolSources: [createOnblocToolSource({ endpoint, chainId })] });
const agent = new AIAgent({ llm, harness, chainId, wallet, onAction });
for await (const event of agent.run({ prompt }, { account, signal, allowTransactionPreparation })) {
  console.log(event);
}
```

The app implements `WalletSdk` (it builds the unsigned transaction) and `onAction` (it shows a card and has the user sign, or opens
its own screen). Neither needs a concrete wallet SDK. Provider keys, CORS, approved endpoints and the account and network stay the host's;
keep application-owned provider secrets on a backend.

## Documentation

- [`src/README.md`](src/README.md): the layout and the rule that dependencies point down only.
- [`src/agent/`](src/agent/README.md): conversations and context, intent-first execution, what the host receives, turn diagnostics;
  [realm calls](src/agent/REALM.md), [token swaps](src/agent/SWAP.md), [the capability list](src/agent/CAPABILITIES.md),
  [the wallet port and host integration](src/agent/wallet/README.md).
- [`src/llm/`](src/llm/README.md): hosted and on-device models, metrics.
- [`src/harness/`](src/harness/README.md): the budget, cancellation and execution limits.
- [`src/mock/`](src/mock/README.md): the testbeds: `make chat`, [the mock wallet](src/mock/wallet/README.md),
  [the scenario tests](src/mock/scenario/README.md), [the benchmark, the gate and the router set](src/mock/scenario/BENCHMARK.md).
- [`benchmarks/`](benchmarks/README.md): the kept results of each model.
- The host side: [`adena-wallet` on `feat/mobile-ai-package`](https://github.com/onbloc/adena-wallet/tree/feat/mobile-ai-package) (`packages/adena-mobile`, this library as `packages/adena-ai`).

## Layout

```
src/llm/       the language model: core interface, remote (OpenAI), device (llama.rn, native only)
src/harness/   bounds and polices a tool-using run; MCP tool sources (Onbloc)
src/agent/     AIAgent: classification, evidence checks, wallet tools, actions for the host
src/mock/      test-only: mock wallet, sample catalog, CLIs, scenarios, benchmark
benchmarks/    kept results per model
```

Dependencies point down only; `npm run lint` enforces it ([details](src/README.md)).

## Scripts

```bash
npm run build
npm run typecheck
npm run lint
npm run scenario   # needs a running llama-server (make scenario starts one)
npm test
```

Shortcuts (`make help`):

```bash
make init   # npm install; installs bun and llama.cpp via brew if missing
make test   # typecheck + lint + jest (mock model, no LLM)
make scenario # plain-language requests -> transactions, against the local model (slow; not in make test)
make scenario-remote # the same scenarios on the hosted OpenAI model (costs money): needs OPENAI_API_KEY
make chat   # talk to the local model; PROMPT="..." asks once, ARGS="--onbloc" adds the wallet
make chat remote # the same chat on the hosted OpenAI model: asks for the key at a hidden prompt
make bench # the benchmark: scenarios run many times, with pass rates and times (SET=, RUNS=, PROMPT=)
make bench remote # the same benchmark on the hosted OpenAI model (costs money)
make router # the router regression set: exits 1 when a case routes wrongly (make router remote: hosted model)
make gate # router + scenario sets against this model's baselines (make gate remote: hosted model; UPDATE=1 keeps the run)
make catalog-check # the sample realm catalog against the live index (network): exits 1 when a signature drifted
```
