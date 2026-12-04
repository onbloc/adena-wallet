# Testbeds (`src/mock`)

Test-only code; nothing in the library depends on it. [Scenarios, benchmark and gate](scenario/README.md),
[the mock wallet](wallet/README.md), the sample realm catalog in `realm/`, and the CLIs in `cli/` (`make chat`, `bench`,
`router`, `gate`, `catalog-check`).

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
make chat ARGS="--onbloc"                        # with an account: wallet data and actions (see [the wallet](wallet/README.md))
make chat ARGS="--context-tokens 4096"           # lower the chat's context budget
```

In the chat: tool calls and their results are printed as `>` / `->` lines, and a prepared
transaction as `[transaction prepared, not signed]` with its fields. `/balances` shows the mock
balances, `/reset` forgets the conversation and resets the wallet, `/exit` quits; Ctrl-C stops
an answer in progress. A stopped or failed question is not remembered. The context defaults to
8192 tokens locally and 128000 remotely; older completed turns are automatically discarded when
needed. `--context-tokens` sets a smaller budget; `/reset` explicitly forgets the chat. An
oversized current question is rejected rather than truncated.

## Notes

- Qwen3.5 thinks by default, which adds latency; the testbeds turn it off (`reasoning: 'none'`,
  and `--reasoning off` in `src/mock/cli/with-server.sh`).
- The local context is 8192 tokens: `-c` in `src/mock/cli/with-server.sh` and
  `SERVER_CONTEXT_TOKENS` in `src/mock/cli/lib/server.ts` must use the same value.
