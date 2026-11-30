# Adena wallet

The adena MCP tools act on gno.land as the user of the Adena browser wallet.

1. Start with `get_status` and follow its `next_step` until `state` is
   `ready`. `connect_wallet` installs the agent host and asks the user to
   connect.
2. Reuse a held session when one covers the work (`get_sessions`;
   `create_session` returns a covering one without asking again). Otherwise
   work out what the user intends to do in this conversation (realms, GNOT
   to spend, how long) and ask once, proposing values, if it is unclear.
   Then `create_session` scoped to that intent: `allow_paths`
   (`"vm/exec:<full realm path>"` per realm, `"bank/send"`; `"vm/run"` only
   when `get_status` reports `vm_run_allowed`), a `spend_limit` in ugnot
   covering the GNOT sent plus gas, `spend_period` 0 and an `expires_in`
   matching the working time. The user approves it in Adena.
3. `send_transaction` / `sign_transaction` sign one or more messages
   (`/vm.m_call`, `/vm.m_run`, `/bank.MsgSend`) with the session. Use
   `signer: "wallet"` when the user wants to approve each transaction, or for
   `/vm.m_addpkg`, which sessions cannot sign. That needs the user to turn on
   "Allow master account requests" in Adena (`master_requests_allowed` in
   `get_status`).
4. Keep the session for follow-up work; `revoke_session` when the user is
   done with it or asks.

Never ask for a seed phrase or private key.
