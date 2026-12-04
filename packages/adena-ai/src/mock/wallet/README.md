# Mock wallet and Onbloc funding (`src/mock/wallet`)


## The mock wallet (`src/mock/wallet`)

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

## The wallet: Onbloc reads, mock transactions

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
confirm the function first (see [Realm actions without a path](../../agent/REALM.md#realm-actions-without-a-path)).
