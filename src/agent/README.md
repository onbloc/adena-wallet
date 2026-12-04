# Agent (`src/agent`)

`AIAgent({ llm, harness, wallet, onAction })`: one turn is a classification, then a lookup, a preparation, a hand-off or a
plain answer. More: [realm calls and the catalog](REALM.md), [token swaps](SWAP.md), [the capability list](CAPABILITIES.md),
[the wallet port and its tools](wallet/README.md), [the harness limits](../harness/README.md#cancellation-and-execution-limits).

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

The package remains private; packing does not publish it. Only `dist`, the root README, and package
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

## What the host receives: one action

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

## Turn diagnostics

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
