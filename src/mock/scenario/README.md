# Scenario tests (real model)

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
- **Fixes** (`FIX_SCENARIOS`, several turns): when the wallet refuses the amount (balance too low,
  invalid), the assistant asks for the amount alone and keeps the request. A reply that is only a number
  (`5`, `5개`, `25 GNS` for the same token) is its new amount, with the recipient and token of the refused
  request; a number for another token reuses nothing. A longer reply (`ok then send 5`) still requires a
  restatement.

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

## Hosted model (OpenAI)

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
