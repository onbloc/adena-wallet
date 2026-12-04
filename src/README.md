# Source layout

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
