# Adena MCP setup guide

A short guide for people and AI agents. Print it with
`npx -y @adena-wallet/mcp@<channel> guide`.

The agent can check the state and ask for a connection. Only the user can
turn on AI Agent Connection, unlock Adena and approve requests in Adena's
popups. Never ask the user for a seed phrase or private key.

## Pick the channel

Use the package channel that matches the Adena build. Adena's setup page
(**Settings → AI Agent Connection**) prints the right command.

| Adena build | Package |
|---|---|
| Chrome Web Store / Firefox Add-ons | `@adena-wallet/mcp@latest` |
| rc build | `@adena-wallet/mcp@rc` |
| qa build, or any other development build | `@adena-wallet/mcp@qa` |

The store build is always allowed to use the agent host. Any other build has
its own extension id, which must be allowed once with `--extension-id`.

## Install it yourself

1. In Adena, turn on **Settings → AI Agent Connection**. The setup page
   shows this build's channel and extension id.
2. Run the command it shows. For example:

   ```sh
   npx -y @adena-wallet/mcp@qa setup --extension-id <extension id>
   ```

   The command does three things:
   - It installs the agent host and allows the store build plus the id you
     give.
   - It registers the server with the AI clients it finds: Claude Code,
     Codex, Cursor, Gemini CLI, Claude Desktop, Windsurf and OpenCode.
   - It prints the manifest it wrote for each browser and the ids those
     manifests allow.
3. Restart or reload the AI client. Then ask it to connect your Adena wallet,
   and approve the connection in Adena.

## Let your AI agent install it

Paste this to the agent, using the channel and id from the setup page:

```text
Set up the Adena MCP server on this machine. Read the guide first:
npx -y @adena-wallet/mcp@<channel> guide
Channel: <channel>. My Adena extension id: <extension id>.
```

The agent then works through these steps:

1. Run `npx -y @adena-wallet/mcp@<channel> setup --extension-id <extension id>`.
   - Leave out `--extension-id` for the store build.
   - Add `--clients <id>` to register only one client.
2. If its client is not in the setup output, add the stdio entry below to the
   client's config.
3. Ask the user to restart or reload the client. Then call `get_status` and
   follow the table under [States and next steps](#states-and-next-steps).

## Allowed extension ids

- **Finding the id:** open `chrome://extensions` (or `edge://extensions` and
  the like) and turn on Developer mode. The id is shown under each extension.
  Every build is named Adena, so compare ids: the store build is
  `oefglhbffgfkcpboeackfgdagmlnihnh`. Adena's setup page also shows the id
  of the build it runs in.
- **Kept across runs:** the allowed ids live in `~/.adena-agent/extensions.json`.
  The following all rewrite the manifests from that file, so an id stays
  allowed after each of them:
  - running setup again;
  - every adena-mcp start;
  - qa and rc updates.

  A manifest edited by hand is overwritten. Change the list with commands
  instead:

  ```sh
  npx -y @adena-wallet/mcp@<channel> extensions list
  npx -y @adena-wallet/mcp@<channel> extensions add <extension id>
  npx -y @adena-wallet/mcp@<channel> extensions remove <extension id>
  ```

## Safety

- **Allowing builds:** allow only an Adena build you loaded yourself, and
  check its id in `chrome://extensions`. Any extension can call itself
  Adena, and an extension loaded from a directory can even take the store
  build's id. The host refuses the store id while such a build is loaded,
  and setup names it.
- **Approving connections:** approve a connection only for the AI client you
  started. The popup shows the program's path, and any program on this
  computer can ask.
- **Steering by other content:** other MCP servers, web pages and files can
  steer an agent. Inside an approved session it signs without a popup, so:
  - do not auto-approve `send_transaction` or `sign_transaction` in the
    client;
  - keep sessions narrow, short and low;
  - revoke sessions when the task is done.

## Browser manifest paths

The manifest is `xyz.onbloc.adena_agent.json`. Setup writes it for each
browser it finds and skips the others.

| Browser | macOS (`~/Library/Application Support/…`) | Linux (`~/.config/…`) |
|---|---|---|
| Google Chrome | `Google/Chrome/NativeMessagingHosts` | `google-chrome/NativeMessagingHosts` |
| Chromium | `Chromium/NativeMessagingHosts` | `chromium/NativeMessagingHosts` |
| Brave | `BraveSoftware/Brave-Browser/NativeMessagingHosts` | `BraveSoftware/Brave-Browser/NativeMessagingHosts` |
| Microsoft Edge | `Microsoft Edge/NativeMessagingHosts` | `microsoft-edge/NativeMessagingHosts` |
| Firefox | `Mozilla/NativeMessagingHosts` | `~/.mozilla/native-messaging-hosts` |

On Windows the manifests are in `%USERPROFILE%\.adena-agent\native-messaging\<browser>`.
Each one is registered under the browser's `HKCU\Software\…\NativeMessagingHosts`
key.

Other Chromium-based browsers may read one of these locations. Ego Lite on
macOS has been reported to read Google Chrome's. If Google Chrome is not
installed, create `~/Library/Application Support/Google/Chrome` and run setup
again.

## Other MCP clients (stdio)

Add this server entry to the client's MCP config:

```json
{
  "mcpServers": {
    "adena": { "command": "npx", "args": ["--prefer-online", "-y", "@adena-wallet/mcp@qa"] }
  }
}
```

- **Channels:**
  - For rc, use `@adena-wallet/mcp@rc`.
  - For a release, use `["-y", "@adena-wallet/mcp@<version>"]`.
- **Windows:** use `"command": "cmd"` and put `"/c", "npx"` before the
  arguments.
- **OMP:** add the entry to `~/.omp/agent/.mcp.json`. Use this file when the
  default config is a read-only link, such as one from Home Manager. Then run
  `/mcp reload` and `/mcp list`.

Setup also leaves a linked or read-only config alone, and prints the entry to
add where that config is managed.

## States and next steps

`get_status` reports the state.

| State | Agent | User |
|---|---|---|
| MCP tools not listed | Check the client's MCP config and that the server loaded (OMP: `/mcp reload`, `/mcp list`) | Restart or reload the client |
| `host_not_installed` | Call `connect_wallet` to install the host, or ask the user to run setup | Run the setup command |
| `adena_unreachable` | Read `host_manifests` in the result: each installed manifest with the ids it actually allows (`configured_extension_ids` is the saved list). If the manifest of the user's browser does not allow their Adena id, or cannot be read, ask them to run setup with `--extension-id` | In that browser's Adena, turn on **Settings → AI Agent Connection**, or choose **Continue setup** if it is already on |
| `no_wallet` | Wait | Create or import a wallet in Adena |
| `not_connected` | When the user asks, call `connect_wallet` | Approve the connection in Adena's popup |
| `locked` | Wait | Unlock Adena |
| `ready` | Use the tools | Approve sessions and wallet requests in Adena |

Adena's setup page shows the same steps:
- "The agent host is not installed": run the setup command.
- "does not allow this Adena build": run setup with this build's
  `--extension-id`.
- "Agent host connected": the agent can now ask to connect, and you approve
  it in Adena.
