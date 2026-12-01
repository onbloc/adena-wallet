# Security

What adena-mcp, the agent host and Adena guarantee, against whom, and where
the guarantees end. [how-it-works.md](how-it-works.md) describes the flows
referred to here.

- [Summary](#summary)
- [Threat model](#threat-model)
- [Keys and secrets](#keys-and-secrets)
  - [The master key (Adena)](#the-master-key-adena)
  - [Session keys (adena-mcp)](#session-keys-adena-mcp)
  - [The agent host](#the-agent-host)
  - [The connection token](#the-connection-token)
  - [Stopping an agent](#stopping-an-agent)
  - [What can reach the agent](#what-can-reach-the-agent)
- [What limits an agent](#what-limits-an-agent)
- [Local processes](#local-processes)
- [Web pages and other extensions](#web-pages-and-other-extensions)
- [Adena's storage](#adenas-storage)
- [Platform hardening](#platform-hardening)
- [Limits](#limits)
- [Recommendations](#recommendations)

## Summary

- **The master key never leaves Adena.** No request an agent can make
  returns key material. Every master-account signature, and every session
  creation and revocation, is approved by the user in an Adena popup.
- **Session keys never leave adena-mcp's memory.** They are generated in
  locked memory without a mnemonic, never written to disk, logged or returned
  by a tool, and wiped when destroyed. The process refuses debuggers and
  memory reads by other processes of the user, and refuses to create keys if
  it cannot.
- **What a session may do is enforced by Adena and the chain**, not by the
  agent: one realm per `vm/exec` entry, `bank/send`, `vm/run` only if the
  user allows scripts, a total GNOT budget within the user's maximum, and at
  most 7 days.
- **An approved agent is one process.** Its token works only from the process
  it was issued to, as the operating system identifies it.

## Threat model

| Actor | Can | Cannot |
|---|---|---|
| The AI agent, including one steered by prompt injection | Call every tool; ask for sessions, revocations and (if allowed) master signatures; sign with a session it holds within that session's scope | Get the master key or a session key; widen a session; exceed the user's policy; sign as the master account without the user's approval |
| Another process of the same user | Connect to the socket and ask for a connection (the user sees the program in the popup); change files the user owns (see [Limits](#limits)) | Use another process's connection; read a hardened adena-mcp's memory; make Adena sign without a popup |
| Another user of the machine | | Reach the socket, `~/.adena-agent`, or the processes (owner-only files, peer user checks) |
| A web page | Use Adena as a dApp, as before | Claim an agent identity; answer an approval popup |
| Another extension | | Talk to Adena's background or start the host (native messaging allows only Adena's ids) |
| An RPC node | Refuse or delay transactions, report wrong data | Forge a signature or alter a signed transaction |

Out of scope: root or an administrator, the kernel, a compromised browser,
and a compromised Adena or adena-mcp release.

## Keys and secrets

### The master key (Adena)

- The wallet is stored as Adena always stores it: encrypted with a key derived
  from the user's password (Argon2id, XChaCha20-Poly1305). Agent support adds
  no new copy, export path or storage of key material.
- The agent requests Adena handles (`get_status`, `connect`, `get_account`,
  `create_session`, `revoke_session`, `send_transaction`, `sign_transaction`)
  return only addresses, chain ids, RPC URLs, transaction hashes, signed
  transactions, settings and the connection token. None returns a private
  key, mnemonic or password.
- Nothing is signed with the master key without a popup:
  - session creation and revocation open the transaction popup;
  - `send_transaction` and `sign_transaction` (signer `wallet`) open the
    transaction or sign popup, and are refused before any popup unless the
    user turned on **Allow master account requests** (off by default);
  - only `/vm.m_call`, `/vm.m_run`, `/vm.m_addpkg` and `/bank.MsgSend` are
    accepted, and their signer fields must be the wallet's own address.
- A request acts only for the account and network the connection was checked
  for; if the user switches meanwhile, it fails with `context_mismatch` and
  nothing is signed.
- Approvals are queued and never replace a popup the user is looking at.

### Session keys (adena-mcp)

- **Generation:** 32 random bytes directly in a
  [memguard](https://github.com/awnumar/memguard) buffer: mlocked (never
  swapped), guard pages, outside the Go heap. No mnemonic is derived, so there
  is nothing to back up, export or recover.
- **At rest in memory:** the key is masked with a per-key random pad kept in
  its own locked buffer, and the masked key is sealed in an enclave (encrypted
  while idle).
- **Signing** opens the enclave for one signature, unmasks into a locked
  buffer, signs, and zeroes and destroys every copy.
- **Destroying** a key (revocation, rejection, shutdown) destroys its pad, so
  the ciphertext left in memory no longer yields the key.
- **Never exposed:** keys are not written to disk, logged, or returned by a
  tool. A `Key` formats, logs and serializes as its address. `sessions.json`
  holds addresses, public keys and the approved scope only.
- **Never shared with Adena:** Adena receives only the public key.
- **Process hardening** happens before any key exists (see
  [Platform hardening](#platform-hardening)). If any step fails,
  `create_session` refuses to make keys and `get_status` lists the failures
  under `key_protection`; `ADENA_MCP_ALLOW_UNHARDENED=1` accepts the risk.
- Keys do not survive a restart; their sessions show `key_held: false`, can
  still be revoked, and otherwise expire on chain.

### The agent host

The host holds no key, token or other secret. It relays requests between the
socket and Adena, and sets each request's `peer` from the OS (see
[Local processes](#local-processes)).

### The connection token

- 32 random bytes, issued only after the user approves a connection, and only
  to the process the host identified (pid and start time from the OS).
- adena-mcp keeps it in memory only and never returns it to the agent.
- Adena stores only its SHA-256 hash, together with that pid and start time,
  inside its encrypted grants. A token sent from any other process, including
  one captured by taking over the socket path, does not match.
- Removing the agent under Connected Apps, turning the agent connection off,
  or losing the `nativeMessaging` permission drops its grants.

### Stopping an agent

- Turning the agent connection off, or removing the agent under Connected
  Apps, stops adena-mcp from signing with its sessions: before every session
  signature it checks with Adena that its process is still connected to the
  session's master account, and refuses while Adena or the browser is not
  running. Simulations are sent without a signature, so an RPC node cannot
  broadcast them; the one exception is `/vm.m_run`, which the chain only
  simulates signed, so it is simulated only for a `send_transaction` that
  broadcasts it anyway.
- That pauses the sessions; it does not revoke them. They stay valid on chain
  until they expire or are revoked, and a transaction already signed with
  `sign_transaction` stays valid too. The AI Agent Connection screen says so
  and links to Manage Sessions, where the user sees the master account's
  sessions and revokes them (one, or all).

### What can reach the agent

Neither key nor anything that unlocks one (private key, mnemonic, password,
session key) is sent to the agent or written anywhere it can read. Checked
against the code:

| Path | What it carries |
|---|---|
| Adena's results | Each method builds its result from named fields only: `get_status` (version, wallet and connection state, policy, chain id, RPC URL), `connect` (address, chain id, RPC URL, connection token), `get_account` (address, chain id, RPC URL), `create_session` / `revoke_session` / `send_transaction` (transaction hash, height, address, chain id, RPC URL), `sign_transaction` (the signed transaction, signer address, chain id). From a popup's answer only the hash and height, or the encoded signed transaction, are taken. Adena accepts no other method |
| Adena's errors | Fixed messages. A failed transaction carries the chain's log. An unexpected error is reported as `internal_error` with a fixed text; its details stay in the extension console |
| Approval popups | The request's messages, memo, gas, network and account id. Signing happens inside Adena |
| Agent host | Rewrites only each request's `id` and `peer` and passes the rest through. It logs errors and its start, never request contents or tokens |
| adena-mcp | A session key formats, logs and serializes as its address only (`String`, `GoString`, `Format`, `LogValue`, `MarshalJSON`, `MarshalText`; `TestFormattingNeverExposesInternals`). Tool results carry the public session record. The connection token is removed from `connect_wallet`'s result and kept in memory. `sessions.json` holds public data only |
| Tool inputs | No tool takes a private key, mnemonic or password, and the agent instructions forbid asking the user for one |

A signed transaction carries a signature, not a key.

## What limits an agent

The user's approval and these rules bound what a session can do, whatever
the agent asks for:

| Rule | Enforced by |
|---|---|
| `allow_paths` entries: `vm/exec:<full realm path>` (the chain also allows its sub-paths) and `bank/send` | Adena |
| `vm/run` only when **Allow script (vm/run) sessions** is on (default off), since a script can call any realm as the user | Adena |
| Refused: `*`, `vm/exec` without a path, paths broader than one realm (`vm/exec:gno.land`, a whole namespace), `bank/multisend`, anything else; at most 16 entries | Adena |
| Total spend: `spend_limit × windows ≤ maximum`, where windows is 1 for `spend_period` 0, otherwise `floor((lifetime + 300s) / spend_period) + 1`. Maximum: 10 GNOT by default, set by the user. Gas fees count | Adena; the chain enforces each window |
| Lifetime at most 7 days, expiry in the future | Adena; the chain enforces expiry |
| Sessions never sign `auth/*` messages or deploy packages | The chain (and adena-mcp refuses `/vm.m_addpkg` up front) |
| Every message matches the session's `allow_paths` | The chain |

The spend limit bounds GNOT only. A session allowed to call a realm can move
the tokens and NFTs that realm holds for the user, and use realm permissions
the user has (admin roles, names, votes), because the caller is the user.

After approval, adena-mcp reads the session from the chain and destroys the
key if its key, scope, budget or expiry differ from the request
(`session_mismatch`, `session_not_found`).

## Local processes

- The socket and `~/.adena-agent` are owner-only. The host refuses peers of
  another user (`SO_PEERCRED` on Linux, `LOCAL_PEERCRED` on macOS, the
  peer's token SID on Windows).
- The host sets each request's `peer` (pid, start time, executable) from the
  OS and replaces whatever the client sent. Adena refuses to connect a process
  without a pid and start time.
- A process of the same user, including another MCP server, can reach the
  socket.
  - Without a token it gets only `ping` and `get_status`: Adena's version
    and whether a wallet exists.
  - It can ask to connect. The popup shows the agent's name and the
    program that started it, which the host reads from the OS. After a
    rejected or ignored popup, that program's new connection popups pause
    for a minute.
  - It cannot reuse another process's connection, since the token is bound
    to the issuing process.
  - Every session and master account request still needs the user's
    approval in Adena.
- adena-mcp writes a request, and its token, only to a socket whose serving
  process is a host executable a browser manifest names (`host_untrusted`
  otherwise). This stops another program from posing as the host on the
  socket path. It does not stop a process that replaces the host binary
  itself (see [Limits](#limits)).
- `setup`, `install-host`, `uninstall-host` and `extensions` run only the
  host shipped in the npm package. It checks the agent home before it copies
  itself there, registers or deletes anything, so a binary planted in a
  directory another account controls is never run.
- Clients cannot send `cancel`; only the host does, for its own clients'
  abandoned requests.

## Web pages and other extensions

- A web page's request takes its protocol and hostname from the browser's
  sender information, never from the page, and the `agent:` protocol is
  refused for pages. A page cannot pass as a connected agent.
- Adena accepts an answer to an approval popup only from its own extension
  pages, and an answer to an agent popup only from that popup's window.
  Content scripts relay requests only.
- Native messaging lets only the store builds of Adena and the ids the user
  added start the host. Other extensions cannot reach Adena's background.
- An extension the user loads from a directory, in Developer mode or with
  `--load-extension`, can take any Chromium id through a copied manifest
  `key`, the store build's id included.
  - The store build is never loaded that way. While a profile has the store
    id loaded from a directory, the host refuses to serve that id, and the
    installer, `extensions list` and `get_status` name the build.
  - A development build's id is derived from its directory, so another
    extension gets that id only from the same directory.
  - A Firefox temporary add-on can declare the store add-on id when the real
    add-on is not installed in that profile; this is not detected.
- Allowing an id prints where that id is loaded and what its manifest calls
  itself, and warns that a name proves nothing. Allow only builds you loaded
  yourself.
- The setup page's request to retry the host (`AGENT_HOST_RECONNECT`) is
  accepted only from Adena's own pages: content scripts share the extension
  id, so the sender's URL is checked too. It can only start a connection
  attempt.

## Adena's storage

`chrome.storage.local` has no integrity protection: another process of the
user could edit it while the browser is closed. The settings and grants that
decide what agents may do are therefore stored encrypted and authenticated:

| Key | Content | Protection |
|---|---|---|
| `AGENT_HOST_POLICY` | Allow master account requests, maximum spend, allow script sessions | XChaCha20-Poly1305 under the wallet password's Argon2id key and the wallet salt, tagged `agent-policy-v1` |
| `AGENT_HOST_CONNECTION_GRANTS` | Token hashes with pid and start time, per account and agent | Same, tagged `agent-grants-v1` |
| `AGENT_HOST_CONNECTION_TOKENS` | A plain copy of the grants | None. Used only while the wallet is locked, to tell an approved process to wait for an unlock; it never authorizes a request |
| `AGENT_HOST_ENABLED` | The agent connection switch | None; turning it on still needs the `nativeMessaging` permission |
| `AGENT_SETUP_RESUME` | When the setup page asked for a restart | None; at most it reopens the setup page once, within a minute of the restart |

- A record that is missing, does not decrypt, or carries the wrong tag reads
  as the defaults (master requests off, 10 GNOT, scripts off, no grants).
  Tampering can turn things off, never on.
- The key is the vault's own (password and Argon2id), so the stored records
  are no easier to attack offline than the vault.
- Changing the password re-encrypts them; if that is impossible, they are
  dropped. Resetting the wallet deletes them.
- Not detected: rolling back to an older record the user once saved.

## Platform hardening

| Platform | adena-mcp |
|---|---|
| macOS | Core dumps off. `PT_DENY_ATTACH` refuses debuggers. Release binaries are signed with the hardened runtime, which refuses `task_for_pid` and injected libraries. Builds from source are not signed. |
| Linux | Core dumps off. The dumpable flag is cleared, so other processes of the user cannot ptrace it or read `/proc/<pid>/mem`. Release binaries are built static (`CGO_ENABLED=0`), so `LD_PRELOAD` does not apply. |
| Windows | `adena-mcp.exe` runs the server in a child process it creates with protected process and thread security descriptors and a restricted token default DACL, then keeps only a wait/query handle. Other processes of the user, the npm launcher included, can only wait for, query and stop it: no memory access, no thread takeover. A DACL set after start could not take back the launcher's full-access handle, which is why the server is relaunched. Two processes appear per server. |

On Windows the agent home and the host's `bin` directory get a protected ACL
for the user and SYSTEM; a directory owned by another account is taken over
first, and anything inside owned by another account is removed. A junction or
symbolic link in place of either directory is refused. The socket is a Unix
domain socket (Windows 10 1803 or later).

## Limits

- **Root, administrators and the kernel** can read any process's memory,
  including a key while it signs. On Windows, a process with
  `SeDebugPrivilege` can too, and there is a window of microseconds between
  creating the protected child and dropping the full handle to it.
- **The signing library** makes short-lived copies inside the elliptic-curve
  computation.
- **Files the user owns can be changed by the user's own processes.** AI
  coding agents usually run shell commands as the user, so a prompt-injected
  agent is such a process. It can replace the host in `~/.adena-agent/bin`,
  edit the browser manifests or `HKCU` keys, or the npx cache. A replaced
  host sees every request and could alter one before Adena shows it, and
  could fake the RPC URL that the post-approval check uses. What still holds
  is enforced inside Adena and on chain: the policy, the approval popup, and
  the session's scope.
- **Rollback** of Adena's encrypted agent records is not detected.
- **Several browsers:** only one serves agents at a time; `get_status` names
  it.

## Recommendations

- Approve a connection only for the AI client you started; check the program
  path in the popup.
- Another MCP server, a web page or a file the agent reads can steer the
  agent (prompt injection). Within an approved session the agent signs
  without a popup. `send_transaction` and `sign_transaction` are marked
  destructive so MCP clients ask before running them: do not auto-approve
  them. Keep sessions narrow, short and low, and revoke them when done.

- Read each approval in Adena: a session's key, paths, spend limit, period
  and expiry are shown there.
- Run the agent in its sandbox where it has one. Deny it writes to
  `~/.adena-agent`, the browser profile and native messaging directories, and
  the npm cache, and allow it to connect to `~/.adena-agent/agent.sock`.
- Keep the spend maximum low, script sessions off, and master account
  requests off unless a task needs them.
- Pin the release in the MCP client configuration (`setup` does this).
  `get_status` reports a newer release, so pinning does not leave you behind;
  the check reads only the package's public dist-tags from the npm registry
  (`ADENA_MCP_NO_UPDATE_CHECK=1` turns it off).
