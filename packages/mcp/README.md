# adena-mcp

Lets an AI agent act on gno.land as an Adena user through
[session accounts](https://github.com/gnolang/gno/blob/master/gno.land/adr/adr-001-session-subaccounts.md).
The user approves every session, and its revocation, in Adena; the master key
never leaves Adena. adena-mcp signs with the session key itself; the key has
no seed phrase, never leaves locked memory, and is never shown to the agent or
anyone else.

```
AI agent ──MCP stdio──▶ adena-mcp ──unix socket──▶ adena-agent-host ◀──native messaging── Adena
                            │                                                              │
                            └── session-signed tx (caller = user) ──▶ gno.land ◀── session create/revoke
```

| App | Started by | Role |
|---|---|---|
| `apps/adena-mcp` | the agent (MCP client config) | MCP server. Generates session keys in locked memory, signs and broadcasts transactions over RPC. |
| `apps/adena-agent-host` | the browser, when Adena connects | Native messaging host. Relays requests between `~/.adena-agent/agent.sock` and Adena. |

The layout follows `onbloc/market-data-service`: `apps/<app>/cmd/<binary>`,
app-private `internal` packages, and shared packages in `pkg/` (`bridge`,
`nativemsg`, `peercred`, `hostinstall`, `agentpath`). The extension side is
described in [packages/adena-extension/AGENT-HOST.md](../../packages/adena-extension/AGENT-HOST.md).

| Document | Covers |
|---|---|
| [docs/how-it-works.md](docs/how-it-works.md) | Design decisions, installation, and the connect, session, signing and revoke flows with sequence diagrams |
| [docs/security.md](docs/security.md) | Threat model, how keys and tokens are kept from leaking, the agent policy, platform hardening, limits |
| [docs/api.md](docs/api.md) | MCP tools, messages, errors, commands, configuration, socket and native messaging protocols |

## Sessions and signing

- **Session keys stay in adena-mcp.** Each is generated in locked memory
  without a seed phrase, is never written to disk, logged or shown to the
  agent, and is wiped when destroyed. Adena receives only its public key; the
  user approves the session in Adena, and Adena and the chain bound its
  realms, spend limit and expiry (see [Safety model](#safety-model)).
- **Sessions are single-use for now.** As a conservative default, agents are
  told to create a session for a task and revoke it when the task is done.
  This is guidance to the agent, not a limit the code enforces.
- **Planned:** after testing, a session will live for the expiry and spend
  limit the user approved, so follow-up work can use it without another
  approval.
- **The agent signs only with session keys.** For the master account it only
  builds the transaction; the user reviews and signs it in Adena
  (`signer: "wallet"`, refused unless the user allows master account
  requests).
- **Works with other MCP services.** An agent can combine these wallet tools
  with dApps and services that offer their own MCP servers.

## Setup

[docs/setup-guide.md](docs/setup-guide.md) is a short guide for people and
agents: channels, development builds, other clients, browser paths and what to
do in each state (`npx -y @adena-wallet/mcp guide` prints it).

With the published npm package (macOS, Linux and Windows, arm64 and x64), one
command sets up the machine:

```sh
npx -y @adena-wallet/mcp@<version> setup
```

It copies the agent host to `~/.adena-agent/bin`, registers it with every
installed browser, and adds the server, pinned to that version, to the AI
clients it finds: Claude Code and Codex through their CLIs, Cursor, Gemini
CLI, Claude Desktop, Windsurf and OpenCode through their JSON configs (a file
that is not plain JSON is left alone, and an existing `adena` entry is kept
unless `--force`, which replaces it in every client). `--clients claude,cursor`
picks clients, `--no-clients` only installs the host, `--dry-run` shows what
would change. A qa or rc build registers its dist-tag (`@adena-wallet/mcp@qa`,
`@rc`) instead of its version, so a newer one runs on the next client start;
see [Releasing to npm](#releasing-to-npm). Then:

1. In Adena, turn on **Settings → AI Agent Connection**.
   Adena opens a setup page in a tab that asks for the browser permission,
   restarts Adena when the browser needs it (a running service worker does not
   gain `connectNative`) and reopens itself, and waits for the host. The agent
   policy is set afterwards on the same settings screen in the popup.
2. Restart the AI client and ask it to connect the Adena wallet. Approve the
   connection in Adena.

Without `setup`, add the server by hand (see [Plugins and other clients](#plugins-and-other-clients));
`connect_wallet` installs the host on first use.

Every `adena-mcp` start keeps the installation current: it upgrades the host
copy in `~/.adena-agent/bin` when the release is newer, and rewrites the
browser manifests from the allowed extension list, which also covers browsers
installed since. It never installs the host on its own.

### Updates

`get_status` asks the npm registry for the dist-tag of the running build's
channel and reports a newer build as `update`, so the agent tells the user.

- **Releases** stay pinned; nothing updates by itself. The agent suggests
  `npx -y @adena-wallet/mcp@latest setup --force`, which pins the new release
  in every client, then a client restart. The tag is checked at most hourly.
- **qa and rc** always run the newest build of their channel: the client
  starts `npx --prefer-online -y @adena-wallet/mcp@qa` (or `@rc`), which skips
  npm's cached tag, so a restart picks up the new build. The tag is checked on
  every `get_status`.

Development builds do not check. `ADENA_MCP_NO_UPDATE_CHECK=1` turns the check
off.

### Local setup (from source)

To run a development build of Adena with adena-mcp built from this
repository. Needs Node.js with pnpm, Go 1.26 and `make`.

1. Build Adena from the repository root:

   ```sh
   git clone https://github.com/onbloc/adena-wallet.git
   cd adena-wallet
   pnpm install
   pnpm build
   ```

2. In Chrome, open `chrome://extensions`, turn on **Developer mode**, click
   **Load unpacked** and pick `packages/adena-extension/dist`.

3. Build the host and the server, register the host for that build, and add
   the server to Claude Code (run from the repository root):

   ```sh
   cd packages/mcp
   make build-all
   ./bin/adena-agent-host install -detect=false -extension-path ../../packages/adena-extension/dist
   claude mcp add adena -- "$PWD/bin/adena-mcp"
   ```

   For Codex, replace the last line with
   `codex mcp add adena -- "$PWD/bin/adena-mcp"`; other clients take the same
   absolute path (see [Plugins and other clients](#plugins-and-other-clients)).

4. Turn on **Settings → AI Agent Connection** in
   Adena and follow its setup page, then restart the AI
   client and ask it to connect the Adena wallet.

`-extension-path` computes the build's extension id from its directory. If
Chrome loaded the build through another path (a symbolic link, for example),
or on Windows, where `-extension-path` is not supported, pass the id that
`chrome://extensions` or Adena's setup page shows instead:
`-chrome-extension-id <id>`. Adena's setup page prints these commands with the
build's own id filled in.

`adena-agent-host uninstall` (or `npx -y @adena-wallet/mcp uninstall-host`)
removes the host manifests.

### Allowed Adena builds

The store builds of Adena (Chrome Web Store id `oefglhbffgfkcpboeackfgdagmlnihnh`,
Firefox `adena-wallet@onbloc.xyz`) may always start the host. Any other build,
such as a qa, rc or unpacked development build, must be added to the list in
`~/.adena-agent/extensions.json`, which installs, upgrades and every
`adena-mcp` start apply to the browser manifests. A manifest edited by hand is
therefore overwritten; the list is kept across setup runs and updates. Setup
adds an id with `--extension-id`, using the channel of the build (Adena's
setup page prints the command):

```sh
npx -y @adena-wallet/mcp@qa setup --extension-id <id>     # qa or development build; @rc for an rc build
npx -y @adena-wallet/mcp extensions                 # list allowed ids and unallowed Adena builds found
npx -y @adena-wallet/mcp extensions add <id>         # Chromium id (32 letters a-p) or Firefox add-on id
npx -y @adena-wallet/mcp extensions add -path <dir>  # unpacked build directory (not on Windows)
npx -y @adena-wallet/mcp extensions remove <id>
npx -y @adena-wallet/mcp extensions detect [-allow]  # offer each unpacked Adena build found in Chromium profiles
```

A build is recognized only by its manifest name, so detected builds are never
allowed without an answer: `install` and `extensions detect` ask on a
terminal, and otherwise print the `extensions add` command (`-allow-detected`
/ `-allow` accept them all). `connect_wallet` installs with the store builds
and the listed ids only. When Adena is unreachable, `get_status` names Adena
builds found in the browsers that are not allowed yet.

## Tools

| Tool | What it does |
|---|---|
| `get_status` | Setup state and the next step; when ready, the account, sessions and the user's policy |
| `connect_wallet` | Installs the host when missing and asks the user to approve the connection in Adena |
| `create_session` | Generates a session key and asks the user to authorize it, then checks it on chain against the request |
| `get_sessions` | This agent's sessions; `refresh` checks them on chain |
| `revoke_session` | Asks the user to revoke a session, then destroys its key |
| `send_transaction` | Signs and broadcasts `/vm.m_call`, `/vm.m_run`, `/vm.m_addpkg`, `/bank.MsgSend` messages |
| `sign_transaction` | Same, but returns the signed transaction without broadcasting |

Transactions are signed with a session by default, without a popup.
`signer: "wallet"` asks the user to sign with the master account in Adena;
it needs **Allow master account requests** (off by default) and is the only
way to deploy (`/vm.m_addpkg`). Inputs, results and errors are in
[docs/api.md](docs/api.md).

## Examples

What the user asks the agent, and what the user sees in Adena. The first
request of an agent process also asks to approve the connection.

| Ask the agent | What the agent does | Approvals in Adena |
|---|---|---|
| "What is in my Adena wallet?" | `get_status` | None |
| "Send 1 GNOT to g1…" | `create_session` with `bank/send` and a spend limit covering 1 GNOT plus gas, `send_transaction`, then `revoke_session` | Session, then revocation |
| "Call `Incr` on gno.land/r/demo/counter three times" | `create_session` with `vm/exec:gno.land/r/demo/counter`, three `send_transaction` calls, `revoke_session` | Session, then revocation; the calls open none |
| "Deploy this package to gno.land/p/<namespace>/foo" | `send_transaction` with `/vm.m_addpkg` and `signer: "wallet"`; sessions cannot deploy | The transaction itself; needs **Allow master account requests** |
| "Send 20 GNOT to g1…" | A session cannot spend more than the maximum set in Adena (10 GNOT by default), so Adena refuses it (`policy_violation`). The user raises the maximum, or allows master account requests for a `signer: "wallet"` transaction | Depends on the user's choice |

Read each approval: the session popup shows the allowed paths, spend limit,
period and expiry.

## Plugins and other clients

`plugin/` packages the server with an `adena` skill for Claude Code, Codex,
Cursor and Gemini CLI. The root `.claude-plugin/marketplace.json` makes it
installable with:

```sh
claude plugin marketplace add onbloc/adena-wallet
claude plugin install adena@adena
```

Other clients run the same command, `npx -y @adena-wallet/mcp@<version>`. Pin
the version, so a later publish does not run until you update; `setup` does
this for you:

| Client | Where |
|---|---|
| Codex CLI | `codex mcp add adena -- npx -y @adena-wallet/mcp@<version>`, or `[mcp_servers.adena]` in `~/.codex/config.toml` |
| Cursor | `mcpServers` in `~/.cursor/mcp.json` or `.cursor/mcp.json` |
| Claude Desktop | `mcpServers` in `claude_desktop_config.json` |
| Gemini CLI | `mcpServers` in `~/.gemini/settings.json` |
| Windsurf | `mcpServers` in `~/.codeium/windsurf/mcp_config.json` |
| VS Code | `servers` in `.vscode/mcp.json`, with `"type": "stdio"` |
| OpenCode | `mcp` in `opencode.json`: `{"type": "local", "command": ["npx", "-y", "@adena-wallet/mcp@<version>"], "enabled": true}` |

```json
{ "mcpServers": { "adena": { "command": "npx", "args": ["-y", "@adena-wallet/mcp@<version>"] } } }
```

On Windows, start it through `cmd`: `"command": "cmd", "args": ["/c", "npx", "-y", "@adena-wallet/mcp@<version>"]`.

Each client is connected to Adena separately. It shows up under Connected Apps
as `agent://<client name>.agent`.

### Troubleshooting

| Error | Fix |
|---|---|
| `Specified native messaging host not found.` | Run `setup` (or `install-host`) again |
| `Access to the specified native messaging host is forbidden.` | The extension id is not allowed: `npx -y @adena-wallet/mcp@<channel> setup --extension-id <id>` |
| `host_untrusted` | Another program serves `~/.adena-agent/agent.sock`. Stop it and run `install-host` again |
| `key_protection_unavailable` | This process could not protect session keys (see `key_protection` in `get_status`). Restart the server; `ADENA_MCP_ALLOW_UNHARDENED=1` accepts the risk |
| `session_mismatch` / `session_not_found` | The session on chain differs from the request, or is missing: the request was changed on its way to Adena. The key is destroyed; revoke unknown sessions in Adena > Manage Sessions and reinstall the host |
| `adena_unreachable` | Open the browser and go to AI Agent Connection in Adena: turn it on if it is off, or choose **Continue setup** if it is already on (turning it off drops the agents' approvals) |
| `not_connected` | Call `connect_wallet` and approve it in Adena |
| `session_required` | Create a session with the `required_allow_paths` in the error, or use `signer: "wallet"` |
| `master_requests_disabled` | Use a session, or turn on *Allow master account requests* in Adena |
| `session_key_lost` | The server restarted; revoke the session and create a new one |
| `approval_pending` | Another approval is open in Adena; finish it, then retry |
| `unidentified_agent` | The agent host could not read this process's identity from the OS; connections need it |
| `context_mismatch` | Adena is on another account or network than the session; switch back, then retry |
| `revoke_unconfirmed` | Adena did not report the revoke as committed on the session's network; the key is kept. Check `get_sessions` with `refresh` |
| `request_too_large` | A request, usually a package deployment, is over the 1 MiB protocol limit |
| `policy_violation` | The session request breaks Adena's agent policy: a total spend (spend limit × periods) above the maximum set on the AI Agent Connection screen, a path broader than one realm, `vm/run` while script sessions are off, `bank/multisend` or `*` |
| Adena says another browser serves agents | Only one browser at a time can serve the socket. Close the other one, or turn off AI Agent Connection there, then press **Check again** on Adena's setup page or reload Adena |

## Windows

The host and MCP server run on Windows 10 (1803) or later, which provide the
Unix domain sockets the two use.

- `install` writes the manifests under `native-messaging` in the agent home
  (`%USERPROFILE%\.adena-agent`, or `ADENA_AGENT_HOME`). It registers each one
  under the browser's
  `HKCU\Software\<browser>\NativeMessagingHosts\xyz.onbloc.adena_agent` key.
- Unpacked builds are detected from the profiles under `%LOCALAPPDATA%` and
  `%APPDATA%`, so redirected profiles are found. `-extension-path` is not
  supported, because the extension id cannot be computed from the path there.
- The agent home gets a protected ACL that grants access to the current user
  and SYSTEM only, in place of permission bits. Its socket and `sessions.json`
  inherit it, wherever `ADENA_AGENT_HOME` points, and entries already there
  that are open to anyone else are closed the same way. A directory owned by another
  account is taken over first, because an owner can always rewrite the ACL;
  if that is not possible, adena-mcp refuses to use it. The host's `bin`
  directory gets the same treatment. Anything inside the home that another
  account owns, such as a planted `native-messaging` manifest or a socket, is
  removed (adena-mcp and the installer recreate all of it), because an owner
  keeps control of its own files and can reach them by path through a
  directory it can no longer list.
- The host identifies each peer with `SIO_AF_UNIX_GETPEERPID` and refuses
  processes of other users, as on macOS and Linux.
- `adena-mcp.exe` runs the server in a protected child process, so two
  processes appear per server; see
  [Platform hardening](docs/security.md#platform-hardening).
- A running host executable cannot be overwritten, so reinstalling moves it to
  a unique `.old.<pid>.<time>` name first. Retired and staging copies are
  removed by a later install once no host runs them, except those of another
  installer that is still running. `uninstall-host` moves a host the browser
  still runs aside the same way instead of failing; close the browser to let
  a later install, or you, delete it.

## Safety model

In short (details in [docs/security.md](docs/security.md)):

- Adena signs with the master key only after the user approves a popup, and
  no agent request returns key material. Master account requests are off by
  default. What can reach the agent, path by path, is listed in
  [What can reach the agent](docs/security.md#what-can-reach-the-agent).
- Session keys exist only in adena-mcp's hardened, locked memory, are never
  stored or shown, and are wiped when destroyed. adena-mcp refuses to make
  keys if it cannot harden itself.
- Adena enforces the agent policy before any popup: one realm per `vm/exec`
  entry, `bank/send`, `vm/run` only if the user allows scripts, a total GNOT
  budget within the user's maximum (10 GNOT by default), at most 7 days. The
  chain enforces each session's scope, budget and expiry.
- A connection is bound to the approved process, identified from the OS.
  Turning the agent connection off stops adena-mcp from signing with its
  sessions, but only revocation (Adena's Manage Sessions) or expiry ends
  them on chain.
  Adena keeps the policy and grants encrypted with the wallet password.
- A prompt-injected agent that runs shell commands is a process of the same
  user: it cannot read keys, but it can change files the user owns. Read each
  approval, and run the agent in its sandbox; see
  [Limits](docs/security.md#limits) and
  [Recommendations](docs/security.md#recommendations).

## Configuration

Environment variables (`ADENA_AGENT_HOME`, `ADENA_MCP_APPROVAL_TIMEOUT`,
`ADENA_MCP_GAS_CEILING`, `ADENA_MCP_ALLOW_UNHARDENED`, ...) are listed in
[docs/api.md](docs/api.md#configuration).

## Development

adena-mcp is a pnpm workspace package, so the root `pnpm test` and `pnpm lint`
include it (they need Go and golangci-lint).

```sh
pnpm --filter @adena-wallet/mcp test                # go test -race, then the npm script tests
pnpm --filter @adena-wallet/mcp lint                # go vet and golangci-lint with .golangci.yaml
make test                                   # go test -race ./...
make lint                                   # golangci-lint with .golangci.yaml
make npm-pack NPM_VERSION=0.0.0-local       # npm packages and tarballs in dist/
```

### What is verified

| Area | Automated | Where |
|---|---|---|
| adena-mcp and the host: vet, unit tests, build | Linux, macOS, Windows (`-race` except on Windows) | `adena-mcp CI` workflow |
| adena-mcp lint | Linux | `adena-mcp CI` workflow |
| Session keys: locked memory, masking, destruction | Unit tests on all three OSes | `internal/sessionkey` |
| Process hardening and the Windows DACL | Unit tests on each OS | `internal/hardening` |
| Host install, extension detection, registry, agent home ACL | Unit tests on all three OSes | `pkg/hostinstall`, `pkg/agentpath` |
| Peer credentials | Unit test on Linux | `pkg/peercred` |
| Socket client and host relay | Unit tests on all three OSes | `pkg/bridge`, `apps/adena-agent-host/internal/relay` |
| Tools against a fake Adena and chain | Unit tests | `internal/tools` |
| Adena: request parsing, policy, encrypted storage, popups, setup page | vitest (jsdom), Linux | `Pull Request Test` workflow |
| Adena bundle loads (every entry, including `agent-setup.html`) | Smoke test, Linux | `Pull Request Test` workflow |
| npm release build | macOS, with `-race` | `_mcp-publish.yml`, called by `adena-mcp QA/RC Build` and `adena-mcp Release` |

Not automated: the end-to-end flow in a real browser (installing the host,
the permission prompt, the restart, approving popups, signing on a network).
It has to be checked by hand per OS and browser (Chrome, Brave, Edge,
Chromium, Firefox) before a release.

## Releasing to npm

Three workflows, run by hand from the Actions tab:

| Workflow | Inputs | Does |
|---|---|---|
| **adena-mcp Version Bump** (`mcp-bump.yml`) | `bump` (patch, minor, major) or `version` (X.Y.Z) | Commits the next version to `package.json` on `main` |
| **adena-mcp QA/RC Build** (`mcp-tag.yml`) | `channel` (qa, rc) | Publishes a qa or rc build of that version; qa also runs on a pushed request tag (below) |
| **adena-mcp Release** (`mcp-release.yml`) | `rc_tag` | Publishes an rc's X.Y.Z as the release |

The last two plan the version from `package.json` and the
`adena-wallet/mcp-v*` tags, then `_mcp-publish.yml` builds the platform
packages (in parallel; tests, vet and lint run in the `adena-mcp CI` workflow,
not here) and the `@adena-wallet/mcp` launcher on macOS (signing the macOS
binaries with the hardened runtime), tags the commit (reserving the version for
it) and publishes them to npm.

| Channel | Version | npm dist-tag | Branch |
|---|---|---|---|
| `qa` | `X.Y.Z-qa.<unix seconds>` | `qa` | any |
| `rc` | `X.Y.Z-rc.<unix seconds>` | `rc` | `main` |
| `release` | `X.Y.Z` of an rc, e.g. `adena-wallet/mcp-v0.2.0-rc.1796117400`; the rc's commit is rebuilt | `latest` | `main` |

X.Y.Z is the version in `package.json`. It must be above the latest
release, so a cycle starts with a bump (patch by default; bump again to minor
or major before the rc if the changes call for it). The build stamps the
version on every npm package; the plugin files are pinned separately (below).

**Tags.** All adena-mcp tags start with `adena-wallet/mcp-`, so they never
match the extension's `v*.*.*` release tags.

| Tag | Made by | Meaning |
|---|---|---|
| `adena-wallet/mcp-qa/<label>` | you, with `git push` | Asks for a qa build of the tagged commit. `<label>` is any name (e.g. `next`). Deleted after a successful run |
| `adena-wallet/mcp-vX.Y.Z-qa.<unix seconds>` | the workflow | A qa build, reserved for its commit before upload |
| `adena-wallet/mcp-vX.Y.Z-rc.<unix seconds>` | the workflow | An rc, reserved likewise; a release accepts it only once it is on npm |
| `adena-wallet/mcp-vX.Y.Z` | the workflow | A release, reserved likewise |
| `adena-wallet/mcp-pin/vX.Y.Z-rc.<unix seconds>` | the workflow | The rc's plugin pin commit, kept off `main` |

A qa build can come from any branch with a request tag, which also works
before the workflow reaches `main` (`workflow_dispatch` needs the file on the
default branch; a pushed tag does not):

```sh
git tag adena-wallet/mcp-qa/next && git push origin adena-wallet/mcp-qa/next
```

If a run fails, the request tag stays; delete it before pushing the same name
again: `git push origin :refs/tags/adena-wallet/mcp-qa/next && git tag -d adena-wallet/mcp-qa/next`.

- qa, rc and release versions must be above the latest release, so npx and
  the host's automatic upgrade treat them as newer, and `latest` never moves
  back. Semver orders them `X.Y.Z-qa.* < X.Y.Z-rc.* < X.Y.Z`.
- `qa` and `rc` are separate channels: an rc does not move the `qa` dist-tag,
  so testers on `@qa` stay on qa builds.
- A qa or rc server makes the host match its own version on start, in either
  direction, so a machine that moves between channels never runs a server and
  a host from different builds. A release replaces only an older host.
- A release ships plugin files that pin it, so the rc it comes from must pin
  `X.Y.Z`. When the plugin files pin another version, the rc run's `pin` job
  commits the new pin (`chore(adena-mcp): pin the plugin to X.Y.Z`) on top of
  the run's commit and builds that commit. The pin commit stays off `main`,
  under the tag `adena-wallet/mcp-pin/v<rc version>` and then the rc tag,
  because the marketplace installs from `main` and must never name a version
  that is not on npm. A release accepts an rc tag on such a commit only if
  its parent is on `main` and it changes nothing but the pin files.
- Once a release is published, the run pins `main` to the newest release on
  npm, not to its own version, so a late or retried run never moves `main`
  back.
  `main` requires pull requests, so the `onbloc-release` app must be allowed
  to bypass them in the branch protection; otherwise that step fails and says
  so, and `main` can be pinned by a PR instead.
- rc and release tags, the pin commit and GitHub releases are made by the
  `onbloc-release` app, through the `RELEASE_APP_ID` variable and the
  `RELEASE_APP_PRIVATE_KEY` secret of the `npm-release` environment. The app
  needs contents (read and write). qa tags, the promotion lock and the qa
  request tag deletion use the workflow token.
- A run pushes its version's tag before uploading any package. The push fails
  if the tag names another commit, so one version is never published from two
  sources.
- A failed run can be re-run, failed jobs or all: a qa or rc re-run finds the
  version its first attempt tagged (by the run's creation time) and finishes
  it while it is still above the latest release, or plans a new one above
  it; an rc reuses the pin commit an
  earlier attempt tagged; a release finds `main` already pinned; and versions
  already on npm, an existing tag on the same commit and an existing GitHub
  release are skipped. A release whose tag already exists is accepted only
  from the same rc commit.
- While `main` pins a version that is not released yet (the initial pin), an
  rc must be at least that version, since `main`'s pin only moves forward.
- Runs are not queued against each other, so none is ever cancelled. Each
  publishes under a holding dist-tag (`ci-pending`), then `scripts/release/promote.sh` (shared with the SDK, at the repository root)
  points the channel's dist-tag at the newest published build of that channel,
  never lower than where it is. It holds the tag `adena-wallet/mcp-promote-lock`
  while it reads, compares and writes. A run that finds the lock taken waits;
  it takes the lock over only when the GitHub API reports the holder's run
  attempt completed, since a lock's age does not prove its writer stopped.
  Every lock deletion is a compare-and-delete on the observed tag object
  (`--force-with-lease`). A failed registry read stops the run before anything
  is written. A run that finishes after a newer one therefore leaves `qa`,
  `rc` or `latest` on the newer build. If a run waits 15 minutes for a lock
  whose run cannot be found, it fails; delete the tag by hand once that run is
  known to have stopped.
- `release` takes the rc to release by name, so re-running it releases the
  same rc even if a newer one appeared meanwhile.
- rc and release runs also create a GitHub release for the tag (an rc as a
  prerelease, never marked Latest), with the npm install line and the PRs that
  touched `packages/mcp/` since the previous release.
- Secrets and where they live:
  - Publishing uses the `NPM_TOKEN` secret of the `npm-qa` environment for qa,
    and of the `npm-release` environment for rc and release.
  - `RELEASE_APP_PRIVATE_KEY` is an organization secret and `RELEASE_APP_ID`
    an organization variable. Only the rc pin job, rc/release publishing and
    the version bump use them; the bump runs from `main` only.
  - qa pushes its tags and the promotion lock with the workflow token.
- A qa run builds a branch, workflow included, so the environments carry the
  protection:
  - Give both environments required reviewers who cannot approve their own
    runs.
  - Add a tag ruleset that lets only the release app create rc and release
    tags: include `adena-wallet/mcp-v*` and exclude `adena-wallet/mcp-v*-qa.*`.
    The workflow token creates the qa tags and `adena-wallet/mcp-promote-lock`,
    so leave those outside the ruleset, and limit who may push the qa request
    tags (`adena-wallet/mcp-qa/*`). A release accepts only an rc tag with one
    stamp (`X.Y.Z-rc.<n>`), so a tag in the excluded pattern cannot pass as one.
    In the same ruleset turn on "Restrict updates", "Restrict deletions" and
    "Block force pushes": otherwise an rc tag could be moved to another `main`
    commit that pins the same version, and that commit, never tested as the
    rc, would be released; and deleting a release tag would make the next
    plan go backwards.
  - Limit `npm-release` with "Selected branches and tags" to the `main` branch
    and no tag rules.
- A release is refused unless its rc commit is on `main`. Moving to npm
  trusted publishing (OIDC) would drop the long-lived token; it needs the
  publisher configured on npmjs.com first. The workflow's actions are pinned to
  commit SHAs.
- The first publish of a package also becomes its `latest` on npm, whatever its
  dist-tag. Until the first release, `npx -y @adena-wallet/mcp` without a tag
  may run a qa build.
- A broken version cannot be unpublished after 72 hours. Mark it with
  `npm deprecate @adena-wallet/mcp@<version> "<reason>"` and point the dist-tag
  back: `npm dist-tag add @adena-wallet/mcp@<good version> <tag>` (and the same
  for each `@adena-wallet/mcp-<platform>` package).

**QA:**

```sh
npx -y @adena-wallet/mcp@qa setup           # first install
npx -y @adena-wallet/mcp@qa setup --force   # only if the client still pins an older version
```

After a new qa build, `get_status` reports it, and a restart of the AI client
runs it: the client starts `@adena-wallet/mcp@qa` with `--prefer-online`, which
resolves to the new build, and that build upgrades the host in
`~/.adena-agent/bin` on start. Reload the unpacked Adena build in
`chrome://extensions` when its zip changes; extracting each zip to the same
directory keeps its extension id, so it stays allowed.

Local checks: `node --test scripts/ launcher/` (launcher, client registration and
release planning) and `node scripts/release.mjs plan --channel qa` to see what a
run would publish.
