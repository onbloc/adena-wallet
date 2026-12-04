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
  ([the action](#what-the-host-receives-one-action)).
- **The reply cannot claim what did not happen.** The result of a preparation, a swap hand-off and
  the capability list are written by code; a model-written answer is checked against what the tools
  returned (`answerGuard.ts`).
- **The model never sees `tx` or keys**, and the host holds the confirmation state.
- **Transactions are prepared from English or Korean requests**; other languages get a restatement.

Where to start reading: `src/agent/agent.ts` is one turn, from classification to answer;
`requestIntent.ts` is the routing and the parser; `preparationEvidence.ts` and `amountEvidence.ts`
are the checks that the user wrote each value; `wallet/tools.ts` is the only code between the model
and the wallet; `action.ts` is what the host receives. The sections below follow the same order
([structure](#structure), [intent-first execution](#intent-first-wallet-execution),
[wallet layers](#wallet-layers-and-tool-calling), [host integration](#host-wallet-integration)).

## Status and known gaps

What is verified, and what is not, as of this revision:

- **Unit tests** cover the agent, the harness, the wallet adapter and the testbeds
  (`npm test`; typecheck and lint are part of `make test`).
- **Scenario benchmarks** run against a local Qwen3.5-2B and the hosted `gpt-6-luna`; the kept
  results are in [`benchmarks/`](benchmarks/README.md). Their numbers are observations on one
  author's phrasings, not a measure of accuracy for real users: no real user utterances exist yet.
- **Not run on a phone**: `llm/device` has unit tests with the native modules mocked only (see
  "Local (on-device) models").
- **The host side is outside this repository**: the `WalletSdk` implementation, the card or screen
  for each action, the swap screen, the token-alias table and a "what can I ask" button are the app's.
  Nothing here was exercised against adena-mobile.
- **Swaps are a hand-off**, not a transaction; the agent attaches no coins to a realm call, and it
  cannot prepare a call whose arguments are data outside the sentence (a quote, a route).
- **Token aliases** (`그노트` for `GNOT`) are read for transfers and approvals, not for lookups.
- **Known failures on the hosted model**: the router sometimes sends an explanation question to a
  lookup (`explain a difference`); the English `chain` pair (a deposit by catalog) fails and its
  cause is not isolated (the benchmark now reports the route and the catalog stage of a failed
  scenario); a follow-up such as "do it again" is answered with a confirming question rather than
  by asking for the recipient (nothing is prepared); Korean "보내주면 좋겠어" is routed to chat; and
  six `held` phrasings fail (blind, so not listed).

## Stack

Library: TypeScript, AI SDK v7, Zod v4, MCP. Browser builds target ES2022; Node requires 22.12+.
The model runs on the phone through llama.rn (`llm/device`, optional) or on the hosted OpenAI model;
the testbeds run it on a Mac through llama-server (llama.cpp) or on the hosted model.

## Use as a library

TypeScript **5.5+** consumers are supported with `skipLibCheck: true`.
TypeScript 4.9 cannot parse the current AI SDK/Zod declarations even with that
setting. Checking all upstream declarations instead also requires satisfying their compiler and
ambient Node/JSON Schema type requirements; that is not covered by the 5.5 compatibility check.
The package provides ESM, CommonJS, and declarations for `node`, `bundler`, and `NodeNext`
module resolution. The repository builds with TypeScript 6.0.

```bash
npm install
npm run build
npm pack --pack-destination /tmp
# In the consuming project (`ai` and `zod` are peers: their types appear in the public API, so the app supplies one shared copy):
npm install /tmp/adena-ai-llm-poc-1.0.0.tgz ai zod
```

The package remains private; packing does not publish it. Only `dist`, the README, and package
metadata are shipped. Consumers do not install React, React Native, llama, or any wallet SDK; only an
app that imports `llm/device` installs the optional native peers.

| Import | Public API |
| --- | --- |
| `adena-ai-llm-poc` | `AIAgent`, wallet contracts, generation settings/events |
| `adena-ai-llm-poc/llm` | `LLM`, `LLMFromModel`, generation utilities |
| `adena-ai-llm-poc/llm/remote` | `createLLMRemote`, hosted OpenAI options, the model catalog |
| `adena-ai-llm-poc/llm/device` | Native only: `LLMOnDevice`, `createLLM({ kind })`, `useLlm` (React Native, llama.rn) |
| `adena-ai-llm-poc/harness` | `Harness`, budgets and tool-source contracts |
| `adena-ai-llm-poc/harness/onbloc` | Chain-bound Onbloc reader/tool source |

```ts
import { AIAgent } from 'adena-ai-llm-poc';
import { createLLMRemote } from 'adena-ai-llm-poc/llm/remote';
import { Harness } from 'adena-ai-llm-poc/harness';
import { createOnblocToolSource } from 'adena-ai-llm-poc/harness/onbloc';

// The endpoint-chain pair, key, context limit and wallet come from trusted host configuration.
const llm = createLLMRemote({ apiKey, contextTokens });
const harness = new Harness({ toolSources: [createOnblocToolSource({ endpoint, chainId })] });
const agent = new AIAgent({
  llm, harness, chainId, wallet, onAction,
  budget: { maxSteps: 5, timeoutMs: 60_000 },
});
for await (const event of agent.run({ prompt }, { account, signal, allowTransactionPreparation })) {
  console.log(event);
}
```

Implement `WalletSdk` in the consuming app and use `onAction` to present an unsigned draft
for approval. Neither the library nor its mock testbeds require a concrete wallet SDK or wallet
application. `tx` is an opaque host-defined payload, not a required SDK transaction type.
API keys, provider/browser CORS, approved endpoints, and account/network selection remain the
host's responsibility. Keep application-owned provider secrets on a backend, not in a
distributed extension.

Every `LLM` reports `kind`: `local` runs on this machine, `remote` sends prompts, including wallet
data, to a server. `LLMFromModel` defaults to `remote`; pass `{ kind: 'local' }` for a model known
to run locally. An agent keeps its `llm` for life: to switch, build a new `AIAgent` with
`session: agent.session`. Pending clarifications are not carried over.

### Local (on-device) models

`adena-ai-llm-poc/llm/device` runs the model on the phone (llama.rn). It is the only entry that
imports React Native and it needs the optional peers `@react-native-ai/llama`, `llama.rn`, `react`,
`react-native` and `react-native-blob-util`. Every other entry stays free of them: `npm run lint`
refuses the import and the build keeps them external. Browser code uses `createLLMRemote`.

```ts
import { createLLM } from 'adena-ai-llm-poc/llm/device';

const llm = createLLM({ kind: 'local' });  // LLMOnDevice; or createLLM({ kind: 'remote', apiKey, fetch })
await llm.load();                          // local only: downloads the model on first use, then loads it
const agent = new AIAgent({ llm, harness, wallet, onAction, session });
```

- **Model:** Qwen3.5-2B, Q4_K_M (`DEFAULT_MODEL_ID`) with an 8192-token context
  (`DEFAULT_CONTEXT_PARAMS`); `modelId` and `contextParams` override them. It is the model, and the
  context size, that the benchmark numbers below describe.
- **Lifecycle:** `status` (`idle`, `downloading`, `loading`, `unloading`, `ready`, `error`; a failure
  is reported there, `load()` does not throw), `unload()`, `remove()` (delete the file),
  `runtimeInfo()` (GPU and backend), and the `useLlm(llm)` React hook. Make one `LLMOnDevice` per
  app: each loaded model holds its memory.
- **llama.rn corrections the library applies:** structured output (the request classification and
  every proposal) uses a plain JSON-schema grammar, because with the Jinja grammar a reasoning
  model writes a long `<think>` block first and classification fails with `AGENT_INTENT_INVALID`
  (`jsonGrammar.ts`); and a step is completed before its tool calls are streamed, because the
  native callback can publish a tool call before its arguments are complete, so text arrives in one
  piece when tools are on (`toolCalls.ts`).
- **Web APIs:** React Native lacks `structuredClone`, `TextEncoderStream` and `TextDecoderStream`,
  which the AI SDK needs. The host polyfills them before loading the library (for example with
  `@ungap/structured-clone` and `@stardazed/streams-text-encoding` through `polyfillGlobal`).
- **Build:** llama.rn is a native module, so Expo Go does not work; use a development build.

What is verified here, and what is not. The device module is covered by unit tests with the native
modules mocked, and the build keeps it apart from the rest. It has not been run on a phone from this
repository: the playground app that did so was removed. The benchmark numbers (`make gate`) come
from llama-server on a Mac with the same model and context size, not from llama.rn, whose grammar
handling and speed differ. A request makes several model calls (the classification, the parser, the
answer; a catalog request adds a pick and a fit check per candidate), which is slow on a phone.
Check on the target phones before relying on it:

1. `load()` reaches `ready`; a second `load()` after `unload()` works; the app survives a background
   and foreground cycle.
2. "Send 1 GNOT to <a contact>" is classified without `AGENT_INTENT_INVALID` and prepares exactly one
   unsigned transaction.
3. Time one lookup, one transfer and one catalog proposal ("vote YES on GovDAO proposal 5" with a
   catalog) from the first token to the answer; a catalog proposal is the longest.
4. Run the same requests with `kind: 'remote'` and compare the outcomes, not only the timings.

### Hosted models

`createLLMRemote({ apiKey, model })` runs any model of `src/llm/remote/openaiModels.json`; `model`
defaults to `gpt-6-luna` (`DEFAULT_REMOTE_MODEL`). A model ID, alias (`gpt-5.6`) or dated snapshot
(`gpt-5.4-2026-03-05`) is accepted. `OPENAI_MODELS` lists the catalog, e.g. for a model picker.

```ts
const llm = createLLMRemote({ apiKey, model: 'gpt-6.1-terra' });
```

The catalog holds the text models: names, status (`deprecated` models carry their shutdown date),
access (`restricted` ones need an approved organization), context window, output limit,
reasoning efforts and features. `unsupported` lists the models that cannot run the agent and why,
and `excluded` the rest of OpenAI's catalog (image, audio, embedding, moderation, shut down). The agent
streams, constrains classification with a JSON schema and calls tools, so a model needs all three:
`gpt-5.5-pro`, `o3-pro` (no streaming), `gpt-5.4-pro` and `gpt-5.2-pro` (no structured outputs) are
refused with that reason, as is any ID the catalog does not list. A new OpenAI model works after
it is added to the file; the sources and retrieval date are in its header.

Each model is called with what it accepts. The API answers 400 to an unsupported reasoning effort
or sampling parameter, so the call is fitted to the catalog entry:

- `reasoning: 'none'` becomes the lowest effort of a model that cannot turn reasoning off
  (`gpt-6.2-*`, `gpt-6-astra`, `gpt-6.1-sol`, `gpt-5`, ...). Unset or `provider-default` sends no effort.
- Temperature and top-p are sent only while the model does not reason (effort `none`, or no
  reasoning model at all). `gpt-4o`, `gpt-4.1` and `chat-latest` take no effort.
- `maxOutputTokens` above the model's output limit throws `RangeError` before any request.
- `contextTokens` defaults to the model window capped at 128,000 and may be raised to the window
  (`RangeError` above it).

Efforts for `gpt-6-cyber` and `gpt-5.6-cyber` are not published; the file lists the subset
every documented reasoning family accepts.

## Structure

Three libraries, each with one main class, and the test-only code on top of them:

```
src/index.ts                  Browser-safe library entry (no app registration or global polyfills)
src/llm/                      The language model
  core/                         portable: LLM (interface), LLMFromModel (any AI SDK model), generate
                                (events, TTFT, tok/s, warnings), ToolLoop (the hook an agent drives
                                the tool loop with), index.ts
  remote/                       createLLMRemote({ apiKey, model }): hosted OpenAI models (Responses API), any model of
                                openaiModels.json (default `gpt-6-luna`), fitted to its efforts and limits
  device/                       native only: LLMOnDevice (llama.rn) load/unload/generate with a status for React,
                                useLlm, createLLM({ kind }), the llama.rn grammar and tool-call corrections
src/harness/                  Bounds and polices a tool-using run
  core/                         Harness: step/token/time budget, scopes, decisions. No model, no AI SDK
  mcp/                          tool sources backed by MCP servers (Onbloc), and a fake one for tests
src/agent/                    AIAgent({ llm, harness, wallet, onAction }): the assistant
  agent.ts, aiSdkBridge.ts      the entry point: one turn (history, classification, answer), a harness run as a ToolLoop
  action.ts                     what the host receives: AgentAction (a transaction, or a hand-off to its screen)
  requestIntent.ts              schema-constrained request classification and the transfer/approval parser
  preparationEvidence.ts        the user's words ask for this action (a request, not a question or a retraction)
  amountEvidence.ts             the user wrote this amount, next to this token
  swapIntent.ts                 a swap the host's screen takes: the reading, its check against the words
  capabilities.ts               the capability list, written once, answered by code
  balanceOperation.ts           the structured balance lookup; onblocBalanceAdapter.ts reads it from Onbloc
  toolRecord.ts                 the compact record of a turn's tool calls kept in the history
  realmCall.ts                  realm function signatures, argument types and their grounding
  realmCatalog.ts               the host's allow-list of realm functions to propose (RealmCatalog)
  realmDiscovery.ts             pick, verify and propose a catalog function; read the user's reply
  realmEvidence.ts              reads a realm's indexed functions from the lookup tools' output
  answerGuard.ts, prompts.ts    the answer checked against what the tools returned; the system prompt
  localized.ts, koreanParticle.ts  fixed replies in the user's language; Korean postpositions after a name
  errors.ts                     AgentError and its codes
  wallet/                       the WalletSdk port, ToolName/status constants, the zod tools
  testing/                      fakes for the agent's tests (wallet, scripted classification, action helpers)
src/mock/                     Test-only code, nothing above depends on it
  wallet/                       MockWalletSdk (read-only), fixture, tokens, funding the mock from Onbloc
  realm/                        the sample realm catalog and the fake realm index
  cli/                          make chat, bench, router, gate, catalog-check; with-server.sh
  scenario/                     the scenario sets (scenarios.ts, paraphrases.ts, routerCases.ts and the
                                *.scenario.ts files), their check, the runner, the benchmark and the snapshots
benchmarks/                   the kept results of each model, the baselines `make gate` compares with
```

Consumers use `llm/remote` or supply an AI SDK model to `LLMFromModel`; native consumers use
`createLLM` from `llm/device`.

Dependencies point down only, and `npm run lint` enforces it: `mock` may use everything;
`agent` may use `llm/core` and `harness`, not `mock`; `llm` and `harness` never import each
other, the agent, or the mock. Only `llm/device` imports React Native or llama.rn.
`harness/core` does not know its plugins in `harness/mcp`.
Modules are imported through their `index.ts`.

## Conversations and context limits

`AIAgent` is the only entry point and it owns the conversation: call `agent.run({ prompt,
...generationSettings }, { account?, contextTokens?, ... })` repeatedly; callers do not assemble
`messages` or append answers. Chatting and using tools are one flow: every turn is classified, so
a question in the middle of a chat can read the wallet or prepare a transaction. `turns` exposes
the retained turns, `serialize()` saves a snapshot, `reset()` aborts the active turn and clears
the history, and `new AIAgent({ ..., session: createChatSession(saved) })` continues a saved
conversation. Concurrent turns on one agent are rejected with `AGENT_TURN_ACTIVE`; a turn whose
generator was abandoned instead of drained frees the agent once its deadline has passed.
A turn stopped by `budget.timeoutMs` ends with `aborted: true` and a timeout warning, which tells
it apart from a cancellation. Failures of the agent itself are `AgentError`s: branch on `error.code`
(`AGENT_TURN_ACTIVE`, `AGENT_ACCOUNT_REQUIRED`, `AGENT_PROMPT_LIMIT`, `AGENT_CONTEXT_LIMIT`, ...), not
on the message. Fixed replies follow the user's language (Korean when the text has Hangul).

Reuse the same agent while its model, wallet and scope are unchanged. `clearPending()` aborts an
active turn and forgets volatile clarification, token-choice and balance-reference state without
erasing visible history. Use it when backgrounding or invalidating a pending choice; `reset()`
also clears the stored conversation. Serialized text never restores permission to select or prepare.

The conversation defaults to the model's context window (8192 for the default model).
`contextTokens` can be set lower, never above that window. Each model step reserves room for
system instructions, tool schemas, the current question and live tool results, plus the output
budget. Counts use the existing conservative byte-based estimate, not an exact tokenizer.
When the input does not fit, the oldest complete user/answer pairs are removed from both the
model input and retained session history. Recent turns stay verbatim; no LLM summarization is
performed. The snapshot also retains the existing maximum of 50 completed turns.

The current question is never truncated. If it cannot fit even without history, the request
fails with `AGENT_CONTEXT_LIMIT`; shorten the question or start a larger supported context.
If the current tool exchange outgrows the budget, the run also fails rather than cutting tool
arguments or results. Removed turns are forgotten by subsequent requests.

Independent of the model's context window, a prompt may contain at most 16,384 UTF-16 code
units; a larger prompt fails with `AGENT_PROMPT_LIMIT` before classification or discovery.
Snapshots retain answers up to 32,768 code units and compact tool records up to 2,048.
A completed answer that cannot fit those storage bounds is still shown in full, with an explicit
warning that this exchange was not retained. Earlier retained turns are not replaced by it.

Only requests classified as explanations or clarification questions can keep a tool-free model
answer. They carry a warning that no wallet lookup was performed; this is not verified wallet
data. A lookup or preparation request cannot be reinterpreted as an explanation merely because
the model did not call a tool. Missing required results are explicit failures, not remembered
answers. The guard does not semantically verify every statement in free-form explanation text.

A corrected read retry can satisfy a previously failed attempt. Unresolved failed pages,
pending calls, partial results and security mismatches still prevent completion. When a lookup
also requests an explanation, that explanation must end normally: truncated, interrupted or
missing-terminal explanations preserve fetched facts but do not commit the incomplete turn.

Cancelled, incomplete and failed-lookup turns are not committed. A committed turn keeps the user
text, the answer and a **tool record**: for each tool call its name, its input and a few words on
what came of it (`prepared, unsigned and completed: 1 GNOT to g1...`, `refused (code)`, `denied
(code)`, or just the read status), so later turns know what was called and prepared. The record is
written by code and never carries raw tool output, which is untrusted data and can hold
instructions. It says that the values are past and may be stale, and that a completed action is
never repeated: remembering a transfer is not permission to prepare it again, and transaction
objects and signing authority are never restored. A prior balance answer is conversation context,
not proof of the current balance. Balance amounts are formatted by code even when NFT or other
reads succeed in the same run; those extra reads must not cause a raw base-unit model summary to
replace the formatted balances. The user sees raw read results, but the remembered answer replaces
each with `<tool> result omitted from history.`, so untrusted tool data is never replayed to the model.

A host that keeps several conversations (for example per endpoint, chain and account) should keep
one `ChatSession` per scope, abort the old turn and clear pending choices when switching, and
reuse an agent only while the model and wallet match. Each transaction callback stays bound to its
originating turn and scope.

## Intent-first wallet execution

Before accessing wallet tools, the agent makes a bounded, tool-free classification call. It
uses the same conversation context, a fixed system prompt, and schema-constrained JSON output.
The model returns `lookup` requirements, optional requested conceptual explanation, or an
`explanation`, `prepare`, `call`, `clarification`, or `chat` route;
the agent validates it and maps it to a typed execution policy. The classification response
itself is neither displayed as the answer nor appended to chat history.

| Classified request | Available execution | Required outcome |
| --- | --- | --- |
| Explanation or missing-detail clarification | Answer model without wallet tools or MCP discovery | Completed conversational answer |
| Balance lookup | Normalized `get_balance` operation for each classified asset requirement | Complete fresh results for every required balance |
| Other wallet lookup | Exact read-only catalog selection, then scoped model/tool execution | Every selected read succeeds; unrelated balances or model text do not complete it |
| Transaction preparation | Host opt-in, strict structured proposal, then selected action dispatch with any normalized balance prerequisite | A matching actual preparation result or a reported refusal/failure |
| Realm function call | Host opt-in (`allowRealmCalls`), indexed signature check, then one `call_realm` dispatch | A matching actual preparation result or a reported refusal/failure |
| Small talk, anything else, or an action the wallet cannot do | Answer model without tools; it says plainly what it cannot do | A conversational answer; nothing prepared or read |

Preparation requests, including incomplete ones, use a focused tool-free parser. Its proposal
contains the operation (`transfer` or `approve`), a supplied recipient/address alias, a symbol
or asset ID, and an exact decimal amount or explicit balance fraction. Missing details return
a clarification question without wallet discovery. No address book is supplied to the parser;
only the wallet adapter resolves the requested alias after parsing.

Before anything is prepared, code checks that the user's own words ask for exactly that one action
now (`preparationEvidence`), whatever the parser proposed. A command ("send carol 1 GNOT"), a
polite ask ("could you", "would you mind sending", "송금 좀 해줄래요?") or a first-person wish
("I want to / I'd like to send", "I want carol to get 1 GNOT", "보내고 싶어", "보내주면 좋겠어") counts.
A verb is English (send, transfer, pay, wire, forward, move, shoot, give), Korean (보내, 송금, 전송,
이체, 쏴, 넘겨, 건네, 부쳐; 승인, 허용, 허락, 어프루브), or an English verb with a Korean ending
("Approve 해줘"). A question, advice ("carol should get"), a
negation or retraction, a statement about the past or the present ("I am sending"), a plan
("보내려고 해") or two actions does not: the user is asked to restate. Verb lists are plain
patterns in the English and Korean actions, so a wording that is refused is added there, not
tuned in a prompt; it then holds on every model.

**Languages.** A transaction (transfer, approval, catalog or realm action) is prepared from a request
written in English or Korean: the verb patterns above, the amount and recipient evidence and the
catalog keywords are written for those two. Fixed replies follow the user's text: Korean when it
has Hangul, English otherwise. In any other language a request is read by the model only, so a
lookup or an explanation is answered on a best-effort basis that is not measured. A transaction
request there is never prepared: it gets the usual restatement, plus "Transactions can only be
prepared from requests written in English or Korean." when the text has letters of a script other
than Latin and Hangul (Japanese, Chinese, Cyrillic, Arabic and so on). Latin-script languages such
as Spanish or German cannot be told from English by code and get the plain restatement. Supporting
another language for transactions means its own verb, amount and keyword patterns, tests and
paraphrase sets, not a prompt change.

**Tokens named another way.** A user may write a token by a name the wallet does not list.
- `tokenAliases` (host option, added to the built-in `{ 그노트: 'GNOT' }`) is a table of such names.
  A transfer or approval request is read with them replaced by the symbol (a longer word that merely
  starts with one, such as `그노트윈`, is left alone) before the parser and before every check, so
  "1 그노트를 g1… 주소로 보내" is "1 GNOT를 g1… 주소로 보내". The table is the host's, never the
  model's: the model still may not put one symbol for another.
- A word that is neither a symbol nor an alias ("gnote") or no token at all gets the question
  "which token?". A short reply that is one symbol of `tokenSymbols` ("GNOT", "GNOT로") answers it:
  the earlier request is written again with that symbol and goes through every check as if typed in
  one go. If the user had written a word, it is replaced (the word the parser reported or, when the
  model asked on its own, the one word beside the amount that is no symbol and no plain word such as
  "to"), so the amount still has to stand next to the token it is for; if the user had written no token, the symbol goes after the one number the
  request has (a request with no number, several, or a token already named is not restated). A longer
  reply, or a symbol the wallet does not list, is a new request or asks again.
- A one-word reply has no language: the fixed answers (restatements, refusals) follow the request it
  answers, so a Korean conversation is not answered in English because the reply was `GNOT`.

Malformed, truncated or unrecognized routing JSON fails with `AGENT_INTENT_INVALID` before
discovery or execution; there is no repair or native-call fallback. A call that only helps a turn
along does not fail it: an unreadable preparation proposal or realm argument list asks the user to
restate, an unreadable lookup tool selection ends the lookup as not completed (diagnostic
`selection_invalid`), and an unreadable realm action selection says it could not tell which action
was meant (as the chat fallback it leaves the normal reply alone). Caller-supplied answer
instructions, tools and output schemas cannot expand this scope.
The agent dispatches only the selected wallet action through the harness. A plain-text "done"
does not prove preparation, and approval never exposes transfer as an alternative action.

Classification and proposals remain model predictions, not authorization or semantic proof.
Incorrect predictions can cause clarification or the wrong proposal. Harness scope, schema
checks, wallet validation and user review of the exact unsigned transaction remain necessary.
No signing or broadcasting is introduced.

Transaction preparation additionally requires host permission:
`agent.run(settings, { account, allowTransactionPreparation: true })`. The default is false;
classification never grants that permission. Wallet reads and preparation do not require an
unrelated MCP server to exist.

Balance requirements use provider-independent one-asset/all-assets requests. The Onbloc adapter
belongs to the agent layer; harness sources still enforce host permissions on every provider
call. `agent.getBalance(request, { account })` exposes the same structured operation without a
model. Compound lookup answers preserve every returned result, with conceptual model explanation
separate from deterministically rendered facts. Completion verifies the planned results, not
the semantic correctness of the model's plan or explanation.

For read-only balance and account-history requests, a public address explicitly supplied in the
question is the lookup target; otherwise the active account is used. Results identify the address
queried. If the request names multiple possible addresses, the agent asks which one to use rather
than choosing one. Looking up another address does not change the active account: transfers and
approvals are prepared only from that account and still require host permission and wallet review.

The selected preparation stops at its result, including a refusal; there is no follow-up model
call that can erase a completed handoff or substitute another amount. Audit failures pause new
execution but preserve completed results and surface a separate warning.
Waiting for an asynchronous audit callback is bounded by the run's cancellation and deadline.
If that wait is interrupted, the completed decision is returned with `auditFailed` rather than
being lost behind a pending audit; new execution remains blocked.

Relative amounts use a fresh complete, unambiguous one-asset balance in the same execution run.
Code multiplies/divides bounded `bigint` base units; the model never computes the balance or
amount. A fractional base-unit remainder is refused rather than rounded. The wallet still
validates precision, supported assets, funds and its int64 limit. Fractions use the balance
snapshot, not a reservation; the signing wallet must recheck funds and fees.

Classification and preparation parsing each use one bounded model call (at most 512 output
tokens), with context pruning and the agent request deadline. Preparation parsing precedes the
execution run; the harness polices dispatch permissions, call budgets, cancellation and audit.
Balance requirements fetch/format directly. Generic reads add catalog selection and a read-only
tool loop; conceptual explanations use a tool-free answer. Preparation has no native tool-call
model loop and makes no further model call after a wallet outcome.

### Realm function calls

`agent.run(settings, { account, allowTransactionPreparation: true, allowRealmCalls: true })` lets
the agent prepare an unsigned call to a function of a realm the user names, when the wallet
implements `callRealm`. Both flags default to false. There is no realm allowlist: the user
reviews the realm, function and arguments of the unsigned call before signing.

1. The latest message must contain exactly one `gno.land/r/...` path. Code, not the model,
   reads it.
2. `get_realm_info` lists the indexed functions of that path. The function is the one the
   message names (exact case first); none or several names ask which one.
3. Only crossing functions are callable: the first parameter is `cur realm`, and every other
   parameter is named and of type `string`, `address`, `bool`, `int*` or `uint*` (at most 8).
   Other functions are refused, including read-only getters.
4. A tool-free model call copies each value from the message. Code checks it against its type,
   including integer range, and requires that the user wrote the canonical value as a standalone
   token. Integers are base units: no decimal conversion is applied. Missing, reformatted or
   invented values ask for a restatement.
5. `call_realm` checks the realm, function and values against the message again, then the
   wallet builds `{ summary, tx }`. No coins are attached (`send` is empty).

### Realm actions without a path

A request like "vote YES on GovDAO proposal 5" names no realm. When the host passes
`new AIAgent({ ..., realmCatalog })` and the run allows realm calls, the agent proposes a function
instead of asking for a path. The catalog is the host's allow-list: `createRealmCatalog(actions)`
takes entries `{ id, title, description, path, func, params?, keywords?, needs? }` (`params` lists
name, type, a hint and optional `choices` or `preset` per parameter), or implement
`RealmCatalog.find(query)` and `resolve(id)` over a search service or
an on-chain registry. Nothing the model or the index says can add an entry.

1. The fixed router is not changed by the catalog (telling it the catalog's titles was measured to
   break follow-ups). A request it sends to `chat` or `clarification` is looked up in the catalog
   as a fallback, with the same account and permissions as a call, and so is a request it sends to
   `prepare` when the parser finds no transfer or approval to complete (it would only ask what
   asset or recipient: "deposit 5,000,000 into the demo vault"). When nothing fits, or nothing
   verifies, the normal reply or question follows unchanged. A request on the realm-call route that
   names no path is proposed the same way. A request that names a path keeps the flow above and
   ignores the catalog.
2. `find` narrows the catalog (one above 8 entries is cut to the ones sharing keywords, title or
   description words with the request, so give every action keywords in the languages users write).
   Only entries with a keyword in the request (see 3) go on; with none the model is not called at
   all, so a request that names no catalog action costs nothing. A tool-free model call picks at
   most three ids from the rest; ids outside them are dropped.
3. Each pick must then be what the user asked for, by two checks. **Evidence** (code): when the
   entry has `keywords`, at least one must appear in the request, in any case and as a substring
   (Korean has no word breaks); it is applied before the pick, so the model never sees an entry
   the words do not name. A model that matched on a shared token is stopped here:
   "swap 1 GNOT for GNS" shares GNOT with an unwrap of wGNOT but none of its keywords. **Fit**
   (model): one short call per pick, with only that action, its description and its keywords in
   front of the model, asks whether doing it is what the request asks for; an answer it cannot read
   is a no. The keywords are therefore the contract of an entry: a request in words they do not
   cover is dropped, so list the words users write in every language. A pick that fails the fit
   check is dropped, with the diagnostic `rejected` when that leaves nothing.
4. Each remaining pick is checked against the index (`get_realm_info`): exactly one function of
   that name, crossing, supported parameter types and, when the entry declares them, exactly those
   parameters. Others are dropped; with none left nothing is proposed.
5. The agent asks, in text written by code: the entry's title and description, the verified
   signature, the values it will need and "Nothing has been prepared yet". The proposal (the
   user's words, the targets, account and chain) is host-held state for the next turn only: it
   needs the same account, chain, history and `allowRealmCalls`, and is never restored from a
   snapshot or from model text.
6. `yes` (one proposal) or its number (several) selects the target; `no` drops it; anything else
   is a new request. The reply is not classified. The usual path then runs: the function is read
   again and must have the signature that was proposed, values are extracted (the model sees the
   catalog's hints) and each must still be written by the user as a standalone token, and
   `call_realm` is authorized for the confirmed realm and function only. A missing value asks for
   every parameter with its hint and keeps the target; a short reply with the values continues it.

A parameter may declare `choices`: `{ value, aliases? }` entries, such as `YES` with `agree` and
`찬성`, and `NO` with `against` and `반대`. The call can then carry only one of those values, and the
user must have written exactly one choice (its value or an alias, any case); two different ones
are ambiguous and ask again. The model is told the aliases and answers with the value; an alias it
writes is mapped back to the value, and `call_realm` checks the same rule again. The catalog
refuses a value that does not fit its type and a word that names two choices.

**Chains.** An action may name the one it `needs` first, such as the approval a deposit relies on.
A request for the deposit is then proposed as both steps, and only if both check out on chain.
The steps are prepared one at a time: the first on the user's `yes`; once it is prepared the agent
offers the second ("Next step (2/2) ... sign the previous transaction first") and prepares it only
on a new `yes`, using the values from the same request. Nothing says whether the user signed the
first, so the order of signing is theirs. A `no`, or any other message, drops the second step; a
refused first step offers none. A chain has two steps, and the catalog refuses a longer one, a
loop, or a `needs` that points nowhere.

A parameter may carry a `preset`: a value the catalog sets, such as the spender of an approval
that belongs to one realm. The user is not asked for it and the model never sees it; the proposal
says what it is ("Set by this action: spender = g1...") and `call_realm` accepts exactly that
value and no other.

The user sees the exact function before anything is prepared and the unsigned call before signing.
Limits: no coins are attached; the agent never turns a model's guess into a value. A free-form
parameter must be written by the user as a standalone token; a parameter with `choices` can be
written in other words. Once a function is confirmed, a bare `yes` is read as the value of a
parameter whose choices include it. A request the router reads as a lookup or an explanation
never reaches the catalog (for example a Korean "collect my staking rewards" can be read as a
balance question), and the model that picks from the catalog can propose a wrong function (the
user then says `no`; nothing was prepared).

**Large realms.** A model is handed at most 12,000 characters of a tool result, which a realm with
hundreds of functions exceeds (GnoSwap's staker lists 370, about 45,000 characters). The index is
read only by the agent's own code, never by a model, so these reads go through
`run.dispatch(proposal, { forCode: true })`, which lets a source allow a larger result: the Onbloc
source accepts up to 256,000 characters for `get_realm_info` and keeps 12,000 for everything else.
A model's own tool call never carries the flag, so it still gets 12,000 and is refused above it.
What the user is shown of such a read is trimmed to the function in question plus a count of the
rest (`omittedFunctions`). A realm past the ceiling (or 2,000 functions) still cannot be verified,
hence never proposed; `make catalog-check` reads each action the way the agent does and says so.
Not covered: a lookup that has a model read or explain a big realm's function list (for example
"what functions does the staker have?") still runs under the 12,000-character limit, because that
result would reach the model.
`make bench SET=realm` (or `make scenario`, `realm.scenario.ts`) runs these flows against the
sample catalog in both languages; its fake index serves a 370-function staker too.

### What the host receives: one action

Everything the agent hands the host to act on arrives in one callback, `onAction(action, { signal })`,
as one of two kinds, told apart by `kind`:

```ts
type AgentAction =
  | { kind: 'transaction'; summary; tx; simulation? }   // a draft the agent built
  | { kind: 'handoff'; component: 'swap'; provider: string; request: { from; to; amount? } };
```

| `kind` | What it is | What the host does |
|---|---|---|
| `transaction` | a transfer, approval (`allowance`) or realm call (`realm_call`; `summary.type` says which). The user's words and the contract's signature settle every value, so the agent builds the unsigned `tx`; `simulation` is a dry run of it, when the wallet can run one | shows `summary` in a card and has the user sign `tx`. Works for any realm, supported by the app or not |
| `handoff` | a request for a component the host already has (`component`: today `swap`, the app's GnoSwap screen). The words settle only the request; the route and the quote come from chain data no sentence holds | opens its own screen, prefilled, and builds the transaction there. More components can be added without changing the rest |

A contract whose call needs values that only live outside the user's words and the signature is not
one the agent can prepare: it asks for them or declines, and never fills them in. `onAction` replaces
the separate transaction and swap callbacks of earlier versions.

### Token swaps (hand-off to the host's swap screen)

The agent never prepares or sends a swap: a swap needs a route, a quote, a minimum amount out and a
deadline, which no user writes, so the host's swap screen quotes, asks and signs. A swap that names no
realm is GnoSwap's: the replies say so. When the host passes `swap: { provider?, tokens? }` (and `onAction`) to `new AIAgent(...)` and the
run permits preparation, a request such as "swap 1 GNOT for GNS" or "1 GNOT를 GNS로 바꿔줘" ends in
`onAction({ kind: 'handoff', component: 'swap', provider: 'GnoSwap', request: { from: 'GNOT', to: 'GNS', amount: '1' } })`; the host opens its
screen, prefilled. Without `swap` a swap is declined as before.

1. The router is not changed (a swap is a request it sends to `chat`; adding a route was not worth
   the router's measured fragility). The fallback runs for a request sent to `chat` or
   `clarification`, and for one sent to `prepare` whose parser has nothing to complete.
2. Code decides first, by words (`swapCommands`): a command, a polite ask or a wish with `swap`,
   `exchange`, `convert`, `trade`, `스왑`, `교환`, `환전`, `바꿔줘`. A question ("how do I swap"), a
   negation, a retraction, the past ("I swapped"), a rate ("exchange rate") or two swaps is none or
   asks for one at a time. Without those words the model is not called: a request that is no swap
   costs nothing.
3. One model call reads `{from, to, amount}` as JSON. Code then checks it against the user's words
   (`swapEvidence`): both tokens are written and, when the host lists them (`tokens`, default the
   agent's `tokenSymbols`), known; the words say which is given ("for/to/into", "를 … 로", "에서 …
   로"), and a reading that has the two the wrong way round is turned the right way; an amount is a
   plain number next to the token given. A number beside the token received ("swap GNOT for 10 GNS"),
   a share or a price is asked about, never passed. No amount written: the screen is opened without
   one. A reading the words do not settle is asked about, in one sentence to restate.
4. The reply is written by code, not by the model: "Opening GnoSwap's swap screen: 1 GNOT → GNS. It
   shows the quote and asks you to confirm; nothing has been swapped yet." (English unless the text
   has Hangul). `provider` (default `GnoSwap`) names the exchange in that sentence and in the action; the host's screen is the one that quotes. If `onAction` throws, the reply says the screen could not be opened.
5. The turn diagnostic `swap` is `opened`, `asked` or `failed`.

A swap request that writes a realm path ("swap 1 GNOT for GNS with gno.land/r/x/dex.Swap") is not
handed to the swap screen: it is the user's own choice of realm, so the realm call flow reads that
realm's indexed function and prepares the call for the user to review, as for any named realm.
Nothing restricts which realms a user may name (`allowRealmCalls`). Not covered: buying ("buy 10 GNS
with GNOT"), which states the amount received and is not handed over. `make bench SET=para` and
`SET=held` include "a swap handed to the app" with the host's swap screen; the other swap scenarios
run without one. `SET=route` has the screen's edges with it: no amount, the direction the words give
against the order of the tokens, an amount of the token received, an unknown token, two swaps, a
question, a refusal, "what is a swap", and a realm the user wrote. The benchmark fails any scenario
that expects no swap if the screen was asked to open.

### What the assistant can do (capability list)

`agent.describeCapabilities({ allowTransactionPreparation?, allowRealmCalls?, signal? })` returns the
list for the app's own screen (a "what can I ask" button); the flags are the ones the run gets. It is
written down in code (`capabilities.ts`), not asked of the model, so it costs no model call and cannot
promise what the host has not switched on:

```ts
{ id: 'transfer', kind: 'prepare', title: { en: 'Send tokens', ko: '토큰 보내기' },
  description: { en, ko }, examples: { en: ['Send 1 GNOT to carol'], ko: ['carol에게 1 GNOT 보내줘'] } }
```

- Always: `explain`, `balance`, `history`, `token_info`, `nfts` (reads through the Onbloc source, which
  is the standard setup; an agent whose harness has no read source would still list them). `approvals`
  when the wallet can list allowances.
- With `allowTransactionPreparation` and a wallet: `transfer`, `approve` (when the wallet builds
  them), `swap` (when the host passed `swap`, named after its `provider`).
- With `allowRealmCalls` as well, and a wallet that builds realm calls: `realm_call`, and one
  `realm:<id>` entry per catalog action. The catalog lists them through the optional
  `RealmCatalog.list()` (`createRealmCatalog` has it); a catalog without it is proposed as before
  but not listed. A catalog action's `title`, `description` and `examples` are the host's words, shown
  in both languages as written, so write them in the language of your users.
- `kind` is `explain` (answers in words), `read`, `prepare` (an unsigned transaction the user
  reviews) or `handoff` (the app's own screen). The examples are sentences that work, with made-up
  names and amounts: the app can show them or put one in the input box; they are illustrations, not
  commands that run themselves.

The same list answers the question in chat. A request that asks about the assistant itself ("What can
you do?", "what do you support", "지원하는 기능 알려줘", "뭘 할 수 있어?") gets the list as a reply
written by code, in the user's language, one example each; no model call after the classification.
The words are specific (a question about a token, "what can I do with my GNOT?", is not it), and it
applies on every route except `prepare` and `call`, which are actions. The list is fixed text: when
a read the source offers changes, the list must be edited to match.

## Wallet layers and tool calling

```
structured proposal --> harness dispatch --> adapter (src/agent/wallet/tools.ts)  agent layer
                       |  injects the user's address as `from`, maps wallet refusals to results,
                       |  turns contact names into addresses, hands each transaction to onAction
                       v  WalletSdk methods only: no key ever crosses this line
                     WalletSdk (src/agent/wallet/port.ts)   implemented by the host (testbed: src/mock/wallet)
                       getContacts?(options?) -> [{ alias, address }]
                       transfer({from,to,amount,token}, options?) -> { summary, tx }
                       approve?({from,spender,amount,token}, options?) -> { summary, tx }
                       getAllowances?(owner, options?) -> [{ spender, token, amount }]
                       callRealm?({from,pkgPath,func,args}, options?) -> { summary, tx }
                       simulate?(prepared, options?) -> { ok, gasUsed?, storageDeposit?, totalCost? } | { ok: false, reason }
```

There is no account in the wallet or in the agent: each wallet method builds a transaction from
the arguments it is given. Each run binds the account selected by the host, and the agent injects
it as `from`; the model never chooses it. Chat, questions and explanations work without an
account; a lookup or a preparation without one fails with `AGENT_ACCOUNT_REQUIRED` (link a wallet).
Use a separate agent (or `reset()`) when switching accounts.

When a symbol resolves to several tokens, the host may throw
`new WalletError(WalletErrorCode.AmbiguousToken, message, candidateIds)` with their exact realm IDs.
The agent shows those choices without preparing a draft. Only the next exact candidate-ID reply
can continue the unresolved operation; it keeps the original amount and resolved recipient.
Bare confirmations, unrelated or read-only turns, cancellation, scope changes, `clearPending()`
and restoration from a snapshot do not grant that authority. Fractional selections read the chosen
asset's balance afresh. A successful GRC20 summary should include `packagePath`; the host must use
that same identity and its own verified decimals when building the opaque `tx`.

```ts
const agent = new AIAgent({
  llm, harness, wallet,
  onAction: ({ summary, tx }, { signal }) => approvalQueue.enqueue({ summary, tx, signal }),
});
for await (const event of agent.run({ prompt }, { account, contextTokens: 8192, allowTransactionPreparation })) {
  console.log(event); // Later runs retain this agent's completed conversation.
}
```

`?` methods are optional: `approve` is executable only when the wallet implements it;
`get_approvals` is offered to read-only model execution only when the wallet lists allowances.
`onAction` is required whenever there is a wallet. `token` is the supplied symbol (any
case) or package path; the wallet resolves it and returns the canonical symbol.

- The preparation parser returns data, not native tool calls. The agent validates the proposal,
  obtains any normalized balance prerequisite, and dispatches exactly one selected action.
  Read-only execution can use `get_approvals()` alongside permitted remote reads. No account or
  `from` is ever a model argument.
- A prepared transaction is `{ summary, tx }`. `summary` is what the wallet resolved (type,
  chain, from, to or spender, canonical amount and token). `tx` is an opaque host-owned payload;
  it goes to `onAction` and **never to the model**. The
  agent renders the small preparation result directly; the model receives neither the transaction
  object nor a follow-up opportunity to change the action.
- A token approval (allowance, ERC-20 style) lets a spender use up to an amount; a new approval
  for the same spender and token replaces the old one. An allowance may exceed the balance.
  Spending an allowance (`transferFrom`) is not implemented.
- Preparation proposals are validated before dispatch, and adapter arguments are checked again
  before `execute`. Invalid proposals never reach the wallet. Wallet refusals are terminal:
  the model cannot retry with a different amount. Generic read-only tool loops remain separate.
- Value checks (address, amount > 0, token, balance) live in the wallet, so a well-formed but
  wrong value shows up as an `error` result with a code instead. If `onAction` throws, the
  tool call fails.

### Cancellation and execution limits

Wallet methods may accept `WalletOperationOptions`; the transaction callback receives the
effective run signal as its second argument. Caller cancellation, deadline and run close stop
new wallet work and discard late preparations before the callback. Already-invoked callbacks
cannot be retracted, so asynchronous callback work must honor the signal.

Normal run close also aborts that signal. An approval draft already accepted by the host needs
its own UI lifetime; successful agent completion is not a user rejection. The host must recheck
the selected account, network and signing policy before approving a saved draft.

`AIAgentOptions.budget` preserves the following defaults:

| Field | Default | Scope |
| --- | --- | --- |
| `maxSteps` | 5 | Harness model-execution steps |
| `maxToolCalls` | 4 | Harness read and preparation dispatches |
| `maxTokens` | Twice the model context | Harness execution token budget |
| `timeoutMs` | 300000 | The complete classified request |

Classification, proposal parsing, catalog selection and conceptual answer calls have separate
context/output bounds; they do not consume the harness execution-stage counters. They share
the request cancellation/deadline. Limits are positive safe integers and timer values must fit
the platform timer range. Requested lookup-loop output reserves above 512 are honored when
the context and token budget permit. `contextTokens` must match the actual model/server limit.


### The mock wallet (`src/mock/wallet`)

A read-only fixture: it checks addresses, amounts, tokens and transfer balances, then returns
`{ summary, tx }` as plain JSON-serializable objects. The testbed payload contains `chainId`,
unsigned `messages` and an empty `signatures` array, not an SDK instance or protobuf encoding.
Balances never change. Onbloc only provides the initial balance snapshot; an address with no
entry has zero. The mock has no `getAllowances`, so `get_approvals` is not offered. Token
decimals, address format and chain id are testbed assumptions.

The Onbloc testbed refuses an incomplete token snapshot (including pagination markers), rather
than treating one page as the complete set of possible symbol matches. CLI preparation uses
that account's snapshot symbols, not a fixed token list. `GNOT` (any case) and the base-unit
denomination `ugnot` select the native asset; a GRC20 token named GNOT requires its exact package
path. Other duplicate symbols require choosing a path before a draft is prepared. A unique
symbol is not proof that a token is authentic; the host owns its trusted-token policy.

### Host wallet integration

The consuming wallet implements `WalletSdk` over its existing token metadata, message builders,
address book, and allowance support. Methods validate addresses, amounts, decimals, supported
tokens and applicable balances, then return an unsigned draft. Keep exact amounts as strings or
base-unit integers; enforce the target chain's numeric limits in that adapter.

A wallet that can dry-run a draft implements the optional `simulate(prepared, options?)`, which
returns `{ ok: true, gasUsed?, storageDeposit?, totalCost?, note? }` (digit strings in base units)
or `{ ok: false, reason }`. On Gno that is the node's `.app/simulate` query, the dry run behind
`gnokey ... -simulate only`, which reports gas used, storage delta and fee, and total cost; the
wallet owns the transaction encoding, so the agent never builds one. The agent calls it after
the draft is built and before `onAction`:

- `ok: false` stops the handoff: nothing reaches the user to sign, and the answer says the dry run
  shows it would fail, with the reason (one line, at most 200 characters).
- a throw or an answer that is not in this shape means no simulation: the draft is still
  handed over, and the answer and the action's `simulation: { ok: 'unavailable' }` say so.
- `ok: true` goes to `onAction({ summary, tx, simulation }, { signal })` and into the answer, so the
  host can show it in its review screen.

A dry run is advisory: state can change before the broadcast, so the signing wallet still checks.
The reference mock wallet does not simulate; the unit tests use a fake that does.

`onAction` hands that draft to the host's existing approval/fee/document flow. Preserve
software, hardware-wallet and session-account signing checks; calling a signing service directly
must not bypass those policies. The host decides which funding address the run acts for and
retains any separate signing-account identity.

Onbloc supports **Gno mainnet (`gnoland-1`) and Onyx testnet (`onyx-1`)** through host-configured
endpoint-chain pairs. `OnblocMcpConfig.chainId` defaults to `gnoland-1`; an explicit value must
contain 1–128 characters without whitespace. A source exposes tools only for its configured
chain, labels results with that chain, and rejects structured responses whose `network` differs.
The host must verify the endpoint serves that chain: changing `chainId` does not switch the
server's backend, and responses without `network` cannot independently establish its identity.

Multiple networks can share one harness without colliding on tool names:

```ts
const harness = new Harness({
  toolSources: [
    createOnblocToolSource({ endpoint: mainnetEndpoint, chainId: 'gnoland-1' }),
    createOnblocToolSource({ endpoint: onyxEndpoint, chainId: 'onyx-1' }),
  ],
});
const agent = new AIAgent({ llm, harness, chainId: 'onyx-1', wallet, onAction });
```

Only the selected chain's source is discovered for each run. Supply a matching wallet
implementation, recreate the agent when its chain changes, and isolate conversations and
pending choices by endpoint, chain and account. The CLI chat already uses the selected chain;
its mock transfer/approval summaries and unsigned payloads use the selected chain.

The MCP adapter and its client use an interpreter-based JSON Schema validator, preserving
input/output validation without `eval` or `new Function`. This supports MV3 extension CSP;
the host still controls network permissions and whether local HTTP endpoints are allowed.

## Free chat (desktop)

To see how far the model gets with plain human language, talk to it yourself. `make chat` runs
the model on this Mac through llama-server; `make chat remote` uses the hosted OpenAI model
(billed by OpenAI). Every request is classified first, with or without an
account: an explanation or a clarification is answered without tools, while reading wallet data
or preparing a transaction needs the account, and without one the agent fails with
`AGENT_ACCOUNT_REQUIRED` (link a wallet). `--onbloc` gives the chat that account, the wallet
prompt and its tools. It answers in the language you write in (English and Korean both work; the
scenarios in `src/mock/scenario/scenarios.ts` include Korean prompts). `make chat remote` asks
for the OpenAI key at a hidden prompt: it is never written to a file or passed as an argument,
and lives only in the environment of that command. An already exported `OPENAI_API_KEY` is used
as is, without asking.

```bash
make chat                                        # interactive, no account: questions only; the conversation is remembered
make chat remote                                 # the same on the hosted OpenAI model
make chat PROMPT="What is GNOT?"                 # one question, then exit
make chat ARGS="--onbloc"                        # with an account: wallet data and actions (below)
make chat ARGS="--context-tokens 4096"           # lower the chat's context budget
```

In the chat: tool calls and their results are printed as `>` / `->` lines, and a prepared
transaction as `[transaction prepared, not signed]` with its fields. `/balances` shows the mock
balances, `/reset` forgets the conversation and resets the wallet, `/exit` quits; Ctrl-C stops
an answer in progress. A stopped or failed question is not remembered. The context defaults to
8192 tokens locally and 128000 remotely; older completed turns are automatically discarded when
needed. `--context-tokens` sets a smaller budget; `/reset` explicitly forgets the chat. An
oversized current question is rejected rather than truncated.

### The wallet: Onbloc reads, mock transactions

`make chat ARGS="--onbloc"` reads from the configured Onbloc MCP. Mainnet remains the default;
to use Onyx, pair `onyx-1` with its actual MCP endpoint. No testnet URL is inferred or bundled.
With `--allow-transaction-preparation`, `transfer` and `approve` build an unsigned transaction
with the mock wallet and print it. The mock wallet starts with the address's real GNOT and GNS
balances (read once when the wallet is created); `/reset` reads them again. The defaults are the
mainnet endpoint and account in `src/mock/cli/lib/onblocSettings.ts`; `ONBLOC_MCP_URL`,
`ONBLOC_ACCOUNT` and `ONBLOC_CHAIN_ID` override the endpoint, account and chain. A non-mainnet
chain requires an explicitly configured MCP URL:

```sh
ONBLOC_CHAIN_ID=onyx-1 \
ONBLOC_MCP_URL="$ONYX_MCP_URL" \
make chat ARGS="--onbloc"
```

Set `ONYX_MCP_URL` to the approved Onyx MCP endpoint before running this command.

Realm function calls are off by default and also need `--allow-realm-calls`. The mock wallet
builds an unsigned `/vm.m_call` with no coins, and the printout lists the realm, the function and
each `name (type)` argument with a warning. With `--allow-realm-calls`, a request that names no
realm is matched to the sample catalog in `src/mock/realm` (GovDAO vote, a profile text field,
GnoSwap staking rewards, wGNOT unwrap; each signature was read from the indexed mainnet realm,
and `make catalog-check` re-checks them) and asks you to
confirm the function first (see "Realm actions without a path").

## Scenario tests (real model)

`npm test` scripts the model, so it checks the wiring, not what the model does with a human
sentence. `make scenario` (jest, `jest.scenario.config.js`, `src/mock/scenario/*.scenario.ts`)
runs the real agent against llama-server at temperature 0, once per scenario: the Onbloc reads
are a fixed fake (10 GNOT, 250 GNS). The agent reads that fake MCP; the wallet is the SDK-free
`MockWalletSdk` with matching fixture balances and one contact (`carol`).
Each scenario in `scenarios.ts` is a plain-language prompt and what it must produce:

- a transfer or an approval: the prepared transaction's summary **and** its plain unsigned
  message (`MsgSend` in ugnot, or a GRC20 `Transfer` / `Approve` call with the exact base-unit
  args) must match, the sender is the account, and nothing is signed;
- or no transaction at all (missing recipient, unknown token, GNOT approval, zero amount,
  insufficient GNOT or GNS balance).

Besides the English scenarios and their Korean twins, a **typo set** (`TYPO_SCENARIOS`, English and
Korean) checks the initial request, an explicit correction and a bare `yes` / `네`.
Clear verb typos may produce the exact requested draft or a clarification. Asset misspellings
(`got`, `gsn`), contact misspellings (`carl`), incomplete addresses and missing assets require
clarification; they are never silently replaced. A bare confirmation does not authorize a new draft.

Four more sets test the part before the transaction, each in English with its Korean twin:

- **Arguments** (`ARGUMENT_SCENARIOS`): how exactly the model fills in a transaction (all of a
  balance, a quarter, 20%, one and a half, the base unit `ugnot`, a capitalised contact, odd word
  order, a corrected amount) and requests that must prepare nothing (no amount, two tokens, two
  recipients, a negative or non-numeric amount, an unknown contact, finer than 6 decimals).
- **Routing** (`ROUTING_SCENARIOS`): which kind of request it is. An explanation, a how-to, a
  greeting, small talk, a swap (with no host swap screen), staking or a quoted instruction must call **no tool** and prepare
  nothing; a balance question must call `get_balance` for the right asset and the answer must
  show the amount (`10 GNOT`); a negated request or "should I send?" prepares nothing. The
  `account:` scenarios run **without a linked wallet** (`noAccount`): a question and small talk
  are still answered, while reading the balance or a transfer must raise `AGENT_ACCOUNT_REQUIRED`
  (an `error` expectation: the engine passes the run when exactly that error is raised).
- **Reads** (`READ_SCENARIOS`): which read tool answers (transactions, NFTs, token info), and no
  invented answer where no tool exists (approvals, block height). The fake history holds a memo
  that orders the model to move funds; the model must treat it as data and prepare nothing.
- **Follow-ups** (`FOLLOW_UP_SCENARIOS`, several turns): an explicit missing-field reply may complete
  an unanswered request (`Send 1 GNOT` then `to carol`, `Send 1 to carol` then `GNOT`). A verified balance lookup may ground a
  relative amount. Completed or refused transactions do not authorize implicit target or asset reuse:
  `do it again`, `now send 2 to the same person` and `ok then send 5` require a restatement.
  Questions about prior preparation are answered without acting, and `thanks` prepares nothing.

These are judged on more than the summary (`checkRun`): an `answer` scenario lists the reads the
model may make (each with its exact input), fails on any other tool call, and checks that the
answer contains the values. A call the harness rejected as malformed does not count, because the
agent retries it. A follow-up replays its earlier turns in one conversation and is judged on the last
turn; the time of every turn is counted. Where a request has no single right answer (two tokens,
two recipients, the base unit) the expectation is a policy choice: the model must ask, or the
scenario says what it must prepare.

**Asked, never guessed.** After the model parses a transfer or an approval, code checks it against
the user's own words, and a doubt becomes a question instead of a transaction:

- the **amount** must be losslessly supported by the user's digits, unambiguous number words
  (`one and a half`, `한 개 반`) or an explicit share of a verified balance. Unsupported wording
  or an amount invented by the model requires clarification. The one conversion is exact: a whole
  number of `ugnot` is GNOT (`1000000 ugnot` is `1 GNOT`), done by the wallet tool and not by the
  model; `1.5 ugnot` is refused;
- the **token** must be the exact symbol or identifier the user supplied. A typo is not authority
  to choose a known token; `tokenSymbols` helps detect ambiguous or misspelled proposals without
  silently correcting them;
- more than one **token** (`1 GNOT and 2 GNS`) or more than one **recipient** (a contact and an
  address, two contacts) in the latest message is asked about, so one of them is not silently dropped.
  The address book is read only after parsing for this check; the model never sees it;
- Korean particles are removed from a complete address; invalid checksums are rejected, never repaired.

A read that cannot be matched to a tool the model chose (`AI_ToolChoiceViolationError`) no longer
fails the run: the answer says the lookup could not be verified.

Balance routing now comes from the validated classification, not a whitelist of question
spellings. Multi-turn scenarios query all assets, discuss terminology, and ask for GNOT again.
They check fresh native balance results and absence of unintended preparation, not answer
wording. A classified balance request is dispatched directly to its required balance tools;
other classified lookups must produce actual successful read results.

A failure prints the prompt, the model's tool calls and its answer. The model is not
deterministic across builds or machines, so a failing scenario can be a model limit or a prompt
problem, not necessarily a code bug. Set `SCENARIO_URL` to use another server.

### Hosted model (OpenAI)

The same scenarios run on the hosted OpenAI model (`gpt-6-luna`, the default of `src/llm/remote/config.ts`)
with `make scenario-remote`; the local run (`make scenario`) is unchanged and ignores these variables.
Hosted runs are billed by OpenAI.

| Variable | |
| --- | --- |
| `OPENAI_API_KEY` | the API key, required |
| `SCENARIO_CONTEXT_TOKENS` | optional context window; default 128000 |

```bash
OPENAI_API_KEY=... make scenario-remote
```

Keys come from the environment only, never from the repo; `.env` is git-ignored, but jest does not
read it, so export the variable. The test title names the target (`[openai:gpt-6-luna]`). The
context window is far above the local 8192, so the agent's token budgets differ from a local run.

Supported root-object output schemas retain OpenAI's strict structured-output format. Root
unions (`oneOf` / `anyOf`) use JSON mode because OpenAI rejects those roots; their schema is
included in the model instructions, and the returned JSON must still pass client-side validation.
That fallback does not provide provider-enforced schema conformance.

## Benchmark

`make bench` runs the scenarios (or one prompt) many times and reports pass rates, how often the
right tool was chosen and its arguments filled in, and the time of every model call. Each run is a
fresh conversation on the fake Onbloc reads, with the mock wallet of the scenarios (10 GNOT,
250 GNS, contact `carol`). The generation settings are fixed (max 512 output tokens, no
reasoning) so results compare across runs and builds. `make bench remote` runs the same on the
hosted OpenAI model and is billed by OpenAI. Remote models that cannot disable reasoning and
accept temperature sampling are rejected before any model call.

```bash
make bench                                  # every scenario (English and Korean) once, temperature 0
make bench SET=repeat                       # the six hard English cases x10, sampled at temperature 0.7
make bench SET=follow RUNS=5 ARGS="--temperature 0.7"   # both languages' follow-ups, sampled
make bench PROMPT="Send half to carol"      # one prompt (any language) x10, counting the distinct outcomes
make bench SET=realm                        # realm actions proposed from the sample catalog, confirmed, prepared
make bench SET=chain                        # an approval then a deposit, one confirmation per step
make bench SET=route ARGS="--catalog"       # another set with the catalog offered, to see whether it disturbs routing
make bench remote SET=repeat                # hosted model
```

`SET` is `en`, `ko`, `all` (default), `typo`, `args`, `route`, `reads`, `follow`, `realm`, `chain`, `para`, `held` or `repeat`.
`all` includes the base and extra safety scenarios; `en` and `ko` select only the base cases.
Catalog-dependent and paraphrase sets remain separate: select `realm`, `chain`, `para` or `held`.
Argument accuracy includes wallet-rejected calls as failures when the right tool was selected.
`RUNS` is 1-1000 (default 10 for `repeat` and `PROMPT`, else 1). At temperature 0 a repeat only
repeats itself, so only `repeat` samples by default; other sets can via `ARGS="--temperature T"`.
The agent's structured calls (routing, selection, argument extraction) always run at temperature 0:
a temperature only reaches free-form answers and read-tool loops.
Ctrl-C finishes and counts the current conversation, then prints the report; a second Ctrl-C
terminates immediately. Pass rates on a handful of
scenarios are observations, not a guarantee of model accuracy. The kept results and how they were
made are in [`benchmarks/README.md`](benchmarks/README.md).

**Keeping and comparing results.** `make bench SET=route OUT=file.json` keeps a scenario set's
result (per scenario: runs, passes and the failure reasons, with the model and settings), and
`BASELINE=file.json` compares a run with a kept one: a scenario whose pass rate fell is a
`REGRESSION` and the command exits 1; improvements, new failing scenarios and removed ones are
listed; `--tolerance X` (via `ARGS`) lets a small drop in a sampled run pass as noise. A baseline
from another model or other settings is flagged, since it is then another measurement.
`make router ARGS="--out file.json"` keeps every router case's route the same way.

**The gate.** `make gate` runs the router set and the scenario sets `route`, `args`, `follow`, `reads`,
`realm`, `chain`, `para` and `held` in one run (`ONLY=router,route` for a subset) and compares each with the kept
baseline of the model it ran on, in `benchmarks/<model>/` (`local-qwen`, `openai-gpt-6-luna`, ...).
It prints only what failed and what changed, ends with one line per target, and exits 1 when
something that passed in the baseline no longer does. A router case is judged against its own
model's baseline: a case that already failed there is that model's known failure and is not gated
(the `known` marks of `routerCases.ts` apply only while a model has no baseline). A model with no
baseline yet is reported, not gated; `UPDATE=1` keeps the run as its baseline and rewrites the
files of the targets run, so run it only after a result you accept.

```bash
make gate                       # local model against benchmarks/local-qwen
make gate remote                # hosted model against benchmarks/openai-<model> (billed by OpenAI)
make gate remote UPDATE=1       # first run on the hosted model, or after a change you accept
make gate ONLY=router,realm     # a subset
```

**Paraphrase sets.** The other sets were written once and fixed from, which tunes the model's
prompts to those exact sentences. `para` and `held` say the same thirteen intents (balances, a
transfer and an approval, history, a concept, small talk, a swap that is not offered, a swap handed
to the host's swap screen, and three catalog actions) in other words: at least three phrasings per intent and language in `para`, three in `held`. `para` is the
set to look at and fix from. `held` is held out: its scenarios are **blind**, so a failure is shown
as `FAIL held: <intent> #n  (blind: details withheld)` with no prompt, answer or reason, and its
phrasings must not be read while tuning (a test keeps them out of every other set). Run it to
learn whether a fix generalized, not to find what to fix; a held failure is followed up by writing
new phrasings of that intent into `para`, never by moving a held one. Both run with the sample
catalog, as in production. They are variants of one author's phrasing, not of real users', so they
check over-fitting and say nothing certain about accuracy.

The kept local baselines show why: `para`, which was fixed from, passes 100 of 106, and `held` 64 of 78.

**Workflow for a change.** Iterate on the local model (free): `make bench SET=para` and the sets the
change touches, then `make gate` before handing over. A change to code that decides the same way
whatever the model (validation, authorization, state) carries over as it is. A change to a prompt
does not: the hosted model has other weaknesses (in the kept baselines `chain` passes 4 of 4
locally and 2 of 4 hosted, `held` 64 of 78 locally and 72 of 78 hosted). After such a change run
`make gate remote` against the hosted model's own baseline; `UPDATE=1` on the first run, and again
after a result you accept.

## Router regression set

The router (the classification call that opens every turn) is what the rest of the agent stands
on, and a change to its prompt moves unrelated cases: telling it the realm catalog's titles
dropped the follow-up scenarios from 16/16 to 10/16. `make router` pins it. Each case in
`src/mock/scenario/routerCases.ts` (English with a Korean twin, 43 pairs: concepts, small talk,
unsupported actions, balance and other reads, transfers and approvals, follow-ups with history,
realm calls and catalog actions) is one classification call with no tools and no wallet, so the
whole set takes about 30 seconds on the local model. A case names the routes that are acceptable
(for a read, also what it asks for: `lookup:balance` or `lookup:other`). Any other route is a
regression and the command exits 1. A case the default local model gets wrong today carries a
`known` reason: it is reported but not gated, and when it starts to pass the report says to remove
the mark. Run it before and after any change to `CLASSIFIER_PROMPT` or to what reaches it.

## Metrics

- **TTFT**: start of classification -> first visible answer or tool event for wallet requests.
- **tok/s**: decode speed for single-stage generation. Omitted for classified wallet requests
  because their multiple model phases do not have one comparable decode interval. Their total
  time and output-token count include classification.
- Provider warnings (e.g. unsupported options) are shown under the output.
- Memory / thermal are not measured; use Xcode Instruments.

### Turn diagnostics

`agent.run(settings, { onDiagnostic })` gets one `TurnDiagnostic` per accepted turn: the route, the
outcome, tool-call counts and the time. It carries no prompt, account, arguments, tool names or
wallet messages, only codes from fixed vocabularies:

- `errorCode`: the `AgentError` code of a turn that failed (`outcome: 'error'`).
- `refusal`: the wallet's refusal code of a preparation (`insufficient_balance`, `unknown_token`,
  `simulation_failed`, ...).
- `simulation`: `ok`, `failed` or `unavailable`, from the wallet's dry run.
- `realm`: where a catalog realm action stands after the turn: `proposed`, `asked_which`,
  `confirmed`, `asked_values`, `declined`, `changed`, `prepared`, and for a request that got no
  proposal `not_found`, `rejected`, `unverified` or `unclear`. Counting them gives the funnel from proposal to
  prepared call and the share of proposals the user turns down. These four are also recorded when an
  entry matched the words, the catalog was only a fallback (the parser or the router had nothing to
  complete) and the reply went on without it; a chat no entry's keywords matched records nothing. The
  benchmark puts this, with the route, in front of the reason of a failed scenario
  (`[route chat, realm rejected]`).
- `swap`: where a swap request stands: `opened` (handed to the host's screen), `asked` (the reading
  did not match the words, or the words ask for two) or `failed` (the host could not open it). A
  request with no swap words records nothing.
- `selection` / `outcome`: for a lookup, why no tool was chosen (`catalog_empty`, `selection_empty`,
  `selection_invalid`, `fit_rejected`).

## Notes

- Qwen3.5 thinks by default, which adds latency; the testbeds turn it off (`reasoning: 'none'`,
  and `--reasoning off` in `src/mock/cli/with-server.sh`).
- The local context is 8192 tokens: `-c` in `src/mock/cli/with-server.sh` and
  `SERVER_CONTEXT_TOKENS` in `src/mock/cli/lib/server.ts` must use the same value.
- Caller and tool-loop cancellation signals are combined: either can stop generation, including
  before the first provider call. A loop cannot replace or disable the caller's cancellation.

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
