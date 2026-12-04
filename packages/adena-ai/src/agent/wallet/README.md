# Wallet (`src/agent/wallet`)

The `WalletSdk` port the host implements, the zod tools that sit between the model and it, and how a host plugs in.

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
  The agent compares `summary.chainId` exactly with its own `chainId`; a draft for another chain
  gets a `wallet_failed` result and never reaches `simulate` or `onAction`.
- A token approval (allowance, ERC-20 style) lets a spender use up to an amount; a new approval
  for the same spender and token replaces the old one. An allowance may exceed the balance.
  Spending an allowance (`transferFrom`) is not implemented.
- Preparation proposals are validated before dispatch, and adapter arguments are checked again
  before `execute`. Invalid proposals never reach the wallet. Wallet refusals are terminal:
  the model cannot retry with a different amount. Generic read-only tool loops remain separate.
- Value checks (address, amount > 0, token, balance) live in the wallet, so a well-formed but
  wrong value shows up as an `error` result with a code instead. If `onAction` throws, the
  tool call fails.

## Host wallet integration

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
