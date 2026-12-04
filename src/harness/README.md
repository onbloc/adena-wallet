# Harness (`src/harness`)

Bounds and polices a tool-using run: `core/` is the `Harness` (step, token and time budget, scopes, decisions; no model and
no AI SDK), `mcp/` the tool sources backed by MCP servers (Onbloc) and a fake one for tests. `core` does not know its
plugins in `mcp`, and the harness imports neither the agent nor the model ([structure](../README.md)).

## Cancellation and execution limits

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
