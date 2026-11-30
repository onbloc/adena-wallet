---
name: adena
description: Use when the user wants to act on gno.land with their Adena wallet — check the wallet, connect it, send GNOT, call or run realm code, deploy a package, or sign a transaction — through the adena MCP tools (get_status, connect_wallet, create_session, get_sessions, revoke_session, send_transaction, sign_transaction).
---

# Adena wallet

The adena MCP tools act on gno.land as the user of the Adena browser wallet.
The user's master key never leaves Adena. Work goes through **session
accounts**: scoped keys the user approves once in Adena, which then sign
without popups.

## Flow

1. **`get_status`**. Always start here. If `state` is not `ready`, do what
   `next_step` says:
   - `host_not_installed`: call `connect_wallet`, which installs the agent host,
     or have the user run `npx -y @adena-wallet/mcp setup`.
   - `host_untrusted`: another program serves the agent socket; ask the user
     to stop it and run `npx -y @adena-wallet/mcp install-host`.
   - `adena_unreachable`: ask the user to open the browser and turn on
     *Settings → Security & Privacy → AI Agent Connection*; Adena opens a
     setup page that walks them through the rest.
   - `locked`: ask the user to unlock Adena.
   - `not_connected`: call `connect_wallet`. The user approves the connection
     in Adena.
2. **Reuse a session if one fits.** `get_status` and `get_sessions` list the
   sessions this server holds (`refresh: true` adds `spend_remaining`).
   `send_transaction` picks a covering session by itself, and
   `create_session` returns a covering one (`reused: true`) instead of asking
   the user again.
3. **Work out the user's intent before `create_session`.** One session should
   serve the user's whole piece of work in this conversation, not one call.
   Find out:
   - which realms they will call, including likely follow-ups (one
     `"vm/exec:<full realm path>"` each, up to 8), and whether they send GNOT
     (`"bank/send"`);
   - roughly how much GNOT the work sends, plus gas for the expected number
     of transactions;
   - how long they will keep working (an hour, a day, a week).

   If any of this is unclear, ask once and propose values, for example: *"I'll
   ask Adena for a session that can call gno.land/r/demo/counter and send
   GNOT, up to 5 GNOT, for 8 hours. OK?"*
4. **`create_session`** scoped to that intent and no wider:
   - `allow_paths`: `"vm/exec:gno.land/r/demo/counter"` per realm,
     `"bank/send"` to send coins. `"vm/run"` only if `get_status` reports
     `vm_run_allowed`; prefer `/vm.m_call` messages. Adena refuses `"*"`, a
     bare `"vm/exec"`, paths broader than one realm and `"bank/multisend"`.
   - `spend_limit`: one ugnot amount, e.g. `"5000000ugnot"`, covering the GNOT
     sent and gas. Leave `spend_period` at 0: the total a session may spend
     (limit × periods) cannot exceed `max_spend_limit` from `get_status`,
     which the user sets in Adena.
   - `expires_in`: the working time the user expects (default `1h`, at most
     `168h`).
   - `new: true` only when the user wants a different expiry or limit than a
     covering session has.

   The user approves it in Adena. Sessions cannot be widened later; when the
   scope grows, create one session for the whole new scope and revoke the one
   it replaces.
5. **`send_transaction`** / **`sign_transaction`** with one or more messages.
   They sign with the session by default. Use `simulate: true` to check a
   transaction first.
6. **Keep the session** for follow-up requests. Call **`revoke_session`**
   only when the user says they are done or asks for it, when a new session
   replaces it, or when its key was lost. The user approves it in Adena.

Ask for one approval at a time: Adena shows them one by one and reports
`approval_pending` while another is open. After `approval_timeout`, do not
simply retry; check `get_sessions` (with `refresh: true`) or the account's
transactions first, because the user may have approved just in time.

## Messages

Adena's format. Signer fields (`caller`, `creator`, `from_address`) may be
omitted.

```json
{"type": "/vm.m_call", "value": {"pkg_path": "gno.land/r/demo/counter", "func": "Incr", "args": [], "send": ""}}
{"type": "/vm.m_run", "value": {"send": "", "package": {"name": "main", "path": "", "files": [{"name": "main.gno", "body": "package main\n\nfunc main() {}\n"}]}, "max_send": ""}}
{"type": "/vm.m_addpkg", "value": {"package": {"name": "foo", "path": "gno.land/p/<namespace>/foo", "files": [{"name": "foo.gno", "body": "..."}]}}}
{"type": "/bank.MsgSend", "value": {"to_address": "g1...", "amount": "1000000ugnot"}}
```

A `/vm.m_run` script can send coins out of the wallet only up to its
`max_send`; leave it empty when the script sends nothing.

1 GNOT = 1,000,000 ugnot.

## Signing with the wallet instead

Pass `signer: "wallet"` to have the user approve and sign that transaction
in Adena with their master account. Use it when:

- the user asks to approve the transaction themselves, or
- it contains `/vm.m_addpkg` (package deployment), which sessions can never
  sign.

This only works if the user turned on **Allow master account requests** in
Adena (*Settings → Security & Privacy → AI Agent Connection*). `get_status`
reports it as `master_requests_allowed`. When it is off, the request fails
with `master_requests_disabled`; use a session, or ask the user to turn the
setting on.

## Rules

- Never ask for a seed phrase or private key. Session keys have none and are
  never shown.
- Tell the user what a session or transaction will allow before requesting
  it. They approve it in Adena.
- Session signing needs Adena running with this agent connected. On
  `not_connected` the user turned the agent connection off or removed the
  agent: stop and ask before reconnecting.
- Session keys live only in the MCP server's memory. After a restart,
  `get_sessions` shows `key_held: false`; revoke those sessions and create
  new ones.
- `session_required` errors list the `required_allow_paths`. Create a session
  with them, or use `signer: "wallet"`.
- If `create_session` fails with `session_mismatch` or `session_not_found`,
  stop and tell the user: the approval did not match the request. Do not
  retry until they have checked Adena > Manage Sessions.
- Never edit files under `~/.adena-agent`, the browser profile or the npm
  cache, and never talk to the agent socket directly.
