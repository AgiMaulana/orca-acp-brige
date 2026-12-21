# Orca ACP Bridge

![ACP Bridge connecting an IDE to local coding agents](docs/cover.png)

[Orca plugin listing](https://orca.dev/plugins/agimaulana/orca-acp-brige) · [GitHub releases](https://github.com/AgiMaulana/orca-acp-brige/releases) · [Installed plugin setup](#connect-after-installing-from-orca-ade) · [Illustrations](#screenshots)

An experimental ACP v1 stdio adapter for the Orca desktop IDE (onorca.dev).
It launches a configured agent in the workspace and returns its replies to
an ACP client. The default route uses Orca chats. Optional direct ACP routes
run the selected provider in the workspace.

## Connect after installing from Orca ADE

Open <https://orca.dev/plugins/agimaulana/orca-acp-brige> to find ACP Bridge.
Install it from **Settings → Plugins** in Orca and enable it after reviewing
the access prompt.
The plugin supplies the server files. You do not need to clone the repository
or install a development folder.

1. In Orca's command palette, run **ACP Bridge: Show server path**. Copy the
   absolute path ending in `server.mjs` from the result.
2. Install Node.js 18 or newer if needed. Find the absolute paths to Node and
   the Orca CLI in your terminal with `command -v node` and
   `command -v orca`. Keep Orca running on the same machine, open the project
   as an Orca workspace, and make sure your chosen agent is installed and signed in.
3. In your ACP client, add a custom stdio agent using Node as the executable
   and the installed `server.mjs` path as its first argument. For JetBrains
   IDEs, open **AI Chat → Add Custom Agent** and merge this entry into
   `~/.jetbrains/acp.json`:

   ```json
   {
     "agent_servers": {
       "Orca Bridge": {
         "command": "/absolute/path/to/node",
         "args": ["/absolute/path/from/show-server-path/server.mjs"],
         "env": {
           "ORCA_CLI_COMMAND": "/absolute/path/to/orca",
           "ORCA_ACP_ROUTE": "orca",
           "ORCA_ACP_AGENT": "default"
         }
       }
     }
   }
   ```

   Replace all three paths with the values from steps 1 and 2. Preserve any
   existing entries in the file. On Windows, use the corresponding executable
   paths and escape backslashes in JSON, or use forward slashes. In PowerShell,
   use `(Get-Command node).Source` and `(Get-Command orca).Source` to locate them.
4. Save the configuration, reconnect or restart the ACP client, and select
   **Orca Bridge** in its agent picker. Open the project that matches the Orca
   workspace and send a prompt.

The client launches the bridge over stdin/stdout. Installing the Orca plugin
does not automatically register an agent in another IDE. After updating the
plugin, run **Show server path** again and update the client's argument if
the installed path changed. See [IDE configuration](#intellij-idea-and-android-studio)
for route and model options, including direct ACP agents.

## Backend architecture

`server.mjs` owns ACP messages, session state, picker behavior and cancellation.
It uses the `OrcaBackend` contract in [orca-backend.mjs](orca-backend.mjs).
The implementation in [orca-cli-backend.mjs](orca-cli-backend.mjs) calls the
local Orca CLI and translates its JSON into the contract. The hybrid backend
in [orca-hybrid-backend.mjs](orca-hybrid-backend.mjs) also routes explicitly
selected direct agents through [acp-direct-backend.mjs](acp-direct-backend.mjs).

The contract covers agent and model discovery, chat launch, prompt delivery,
turn waiting and history. Chat and request IDs are opaque to the ACP server.
The CLI adapter caches discovery for 60 seconds per workspace and agent.

To adopt an official API, implement the same methods in a new adapter and
register it in `createOrcaBackend`. Select it with `ORCA_ACP_BACKEND` once
implemented. The default is `cli`. An API available only inside Orca's
plugin worker would also need a supported way for the standalone ACP process
to communicate with that worker.

The adapter uses the CLI's supported harness catalogs. It does not expose
the native ADE catalog or enable model overrides for agents the CLI cannot
configure.

## Agent and model picker

The bridge discovers installed Orca agents and exposes ACP session selectors
for **Orca agent**, **Model**, and **Reasoning effort**. Select an agent first;
the model catalog is queried for the current workspace. Effort choices depend
on the selected model. Selectors appear according to the ACP client's UI
support; Android Studio versions may display them differently from a direct
Kiro connection.

The bridge exposes **Orca agent** as an ACP mode selector. When the selected
agent has a model catalog, the bridge also exposes the model and effort
selectors. Restart the ACP connection after updating the bridge so the IDE
starts the new server process. With Kiro selected through Orca, only the
agent selector is available because Orca does not expose Kiro model overrides.

Set `ORCA_ACP_AGENT=default` to follow the agent marked as default by Orca.
You can also set an agent ID such as `kiro` or `codex`. If the configured
agent is not installed, the bridge uses Orca's default installed agent.
When Orca has no default, the bridge uses the first installed agent.
If the variable is unset, the bridge still prefers `codex`.
Discovery does
not launch a chat. You can inspect the same catalogs with:

```sh
orca agent installed --json
orca agent models --agent codex --worktree path:/absolute/path/to/workspace --json
```

These are the agents installed on the host, including agents without an
existing running chat. Orca's CLI only exposes model overrides for supported
agents. If discovery fails, the agent can still be selected with Orca's defaults.

### Kiro models

Select **Kiro (direct ACP)** in the Orca agent menu to use Kiro's own model
and reasoning effort catalog. This option appears when `kiro-cli` is found.
It runs Kiro in the IDE workspace and forwards permission requests to the
ACP client. Direct sessions do not create an Orca chat or appear in Orca's
chat history. The regular **Kiro** option still uses Orca's chat route.

To select the direct route by default, set `ORCA_ACP_AGENT=kiro-direct`.
If Android Studio cannot find Kiro on its PATH, set
`ORCA_ACP_KIRO_COMMAND` to the absolute path returned by
`command -v kiro-cli`. The direct route uses Kiro's V3 engine and CLI login.
Kiro can take several seconds to publish its model catalog and to resolve
effort choices after a model change.

### Automatic direct ACP discovery

The bridge finds installed ACP entry points for Kiro, Antigravity, OpenCode,
Codex, Claude, Gemini, Qwen, Copilot and Amp. It checks the IDE's PATH and
common local executable directories. Only locally available commands are
listed. A listed command may still require sign-in or may lack model selectors.
Discovery never downloads packages or installs agents. Command names and
arguments follow the [ACP registry](https://github.com/agentclientprotocol/registry)
and installed CLI help.

Use `ORCA_ACP_ROUTE` to choose which agents an ACP server exposes.

| Value | Agent menu |
| --- | --- |
| `orca` | Orca CLI harnesses |
| `direct` | Direct ACP harnesses |
| `both` | Both routes, the default |

To keep the menus separate, add the two entries from
[jetbrains-acp.example.json](jetbrains-acp.example.json) to Android Studio's
ACP configuration. They appear as **Orca Bridge** and **Orca Direct ACP**
in the IDE's agent selector. Each has its own harness menu and model picker.
The IDE controls the composer buttons, so ACP does not let the bridge add
two gear buttons to one composer.

For an additional harness with its own ACP server, configure
`ORCA_ACP_DIRECT_AGENTS` as a JSON array in the IDE's environment. Each entry
requires a unique ID, name, executable and argument array. Explicit entries
override discovery for the same ID. Replace the example values with the
harness's actual ACP command.

```json
[
  {
    "id": "example-direct",
    "name": "Example",
    "command": "/absolute/path/to/agent-acp",
    "args": []
  }
]
```

The bridge reads model and effort selectors from the agent's ACP
`configOptions`. Agents must support ACP v1 and model selection through
`session/set_config_option`. Direct agents do not create Orca chats.
Commands are spawned with the argument array without a shell.

Changing the agent, model, or effort after a chat has started opens a new
Orca chat on the next prompt. The previous chat remains in Orca, but its
conversation context does not carry over. The bridge reports this change
to the client. Configuration cannot be changed during an active or
uncertain turn.

## IntelliJ IDEA and Android Studio

Install or update JetBrains AI Assistant if available for your IDE version.
Open AI Chat and select **Add Custom Agent**. JetBrains uses
`~/.jetbrains/acp.json` for custom agents. Merge the `agent_servers` entry
from `jetbrains-acp.example.json` into that file, preserving other entries.
Replace the example executable and server paths with paths on your machine.

Select **Orca Bridge** in AI Chat. Disable passing custom and IDE MCP
servers for this agent if the IDE sends them, since this bridge does not
forward client MCP servers. Open the project in Orca first so its workspace
can be resolved. See [JetBrains ACP documentation](https://www.jetbrains.com/help/ai-assistant/acp.html)
for the IDE setup.

### ACP configuration reference

The complete two-entry example is in
[jetbrains-acp.example.json](jetbrains-acp.example.json). Replace its paths
with paths on your machine before merging it into `~/.jetbrains/acp.json`.
The two entries start separate instances of the same bridge.

| Field | Meaning |
| --- | --- |
| `agent_servers` | The IDE's object containing custom ACP server definitions. Preserve existing entries when merging. |
| `Orca Bridge`, `Orca Direct ACP` | Display names in the IDE's agent picker. You can rename them. |
| `command` | Absolute path to the Node.js executable that starts the bridge. Find it with `command -v node`. |
| `args` | Arguments passed to Node. The first is the absolute path to this repository's `server.mjs`. |
| `env` | Environment variables passed to the bridge process. Paths here are literal strings. |
| `ORCA_CLI_COMMAND` | Path to the Orca CLI executable. Find it with `command -v orca`. Used by the Orca route and the combined route. Defaults to `orca` on PATH. |
| `ORCA_ACP_KIRO_COMMAND` | Path to `kiro-cli`. Find it with `command -v kiro-cli`. Optional when the bridge can find Kiro locally. |
| `ORCA_ACP_ROUTE` | `orca` shows Orca-managed harnesses, `direct` shows direct ACP harnesses, and `both` shows both. Defaults to `both`. |
| `ORCA_ACP_AGENT` | Initial harness ID. `default` follows Orca's default on the Orca route, and `kiro-direct` selects direct Kiro when available. The unset preference is `codex`. If unavailable, the bridge falls back to the first default or installed agent. |
| `ORCA_ACP_DIRECT_AGENTS` | Optional JSON array encoded as an environment string for additional or overridden direct ACP commands. Each object has `id`, `name`, `command` and `args`. See [Automatic direct ACP discovery](#automatic-direct-acp-discovery). |
| `ORCA_ACP_BACKEND` | Orca integration implementation. Defaults to `cli`, the only supported value today. Usually omit it. |

Use absolute executable paths when the IDE's PATH differs from your terminal.
JSON does not expand `~` or shell variables in these fields. Restart the ACP
connection after changing the configuration.

### Choose a setup

**Orca only.** Use Orca-managed chats and their supported model selectors.
Replace the example paths with your own.

```json
{
  "agent_servers": {
    "Orca Bridge": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/orca-acp-bridge/server.mjs"],
      "env": {
        "ORCA_CLI_COMMAND": "/absolute/path/to/orca",
        "ORCA_ACP_ROUTE": "orca",
        "ORCA_ACP_AGENT": "default"
      }
    }
  }
}
```

**Direct Kiro and other local ACP harnesses.** Start with Kiro and discover
other supported local ACP commands. Direct chats stay outside Orca's history.
The direct route does not require the Orca CLI.

```json
{
  "agent_servers": {
    "Orca Direct ACP": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/orca-acp-bridge/server.mjs"],
      "env": {
        "ORCA_ACP_KIRO_COMMAND": "/absolute/path/to/kiro-cli",
        "ORCA_ACP_ROUTE": "direct",
        "ORCA_ACP_AGENT": "kiro-direct"
      }
    }
  }
}
```

**Both, with separate menus.** Merge the two entries from
[jetbrains-acp.example.json](jetbrains-acp.example.json). Switch between them
in the IDE's agent picker. The bridge exposes the harness, model and effort
choices available from each route.

**Both in one menu.** Use the Orca-only example and change `ORCA_ACP_ROUTE`
to `both`. Add `ORCA_ACP_KIRO_COMMAND` if Kiro is outside the IDE's PATH.
The harness menu then includes Orca-managed and direct entries.

## Connect an IDE from source

Requirements: Node.js 18 or newer, a running Orca desktop with a recent CLI
supporting `agent launch/send/wait/read`, and an installed, authenticated
agent with Chat support. Open/register the project as an Orca workspace first.
The IDE and Orca must run on the same machine.

Configure a **custom ACP agent** in your IDE:

- Executable: the absolute path to Node (find it with `command -v node`).
- Arguments: the absolute path to `server.mjs` in this folder.
- Environment: optionally `ORCA_ACP_AGENT=default` to follow Orca's default
  agent, or `ORCA_ACP_AGENT=codex` to select Codex (the unset preference), and
  `ORCA_CLI_COMMAND=/usr/local/bin/orca` if the IDE cannot find the CLI.
  Use the actual absolute paths on your machine.

For example, the process invocation is:

```sh
ORCA_ACP_AGENT=codex ORCA_CLI_COMMAND=/usr/local/bin/orca /absolute/path/to/node /absolute/path/to/server.mjs
```

The process speaks newline-delimited JSON-RPC on stdin/stdout. An IDE starts
it automatically; a terminal invocation waits for protocol messages.
Select an agent ID from `orca agent installed --json`. If Orca cannot
launch that agent as a structured chat, enable Chat for it in Orca settings
or choose another agent. The client working directory must resolve to a
workspace known to Orca.

## Install from a source folder

For a local checkout or extracted release, you can install the plugin with:

```sh
orca plugin install /absolute/path/to/orca-acp-bridge --json
```

Review the access details before running the approval command returned by Orca.
For development, you can also point your ACP client directly at the checkout's
`server.mjs` without installing the plugin.

## Current limits

- Text prompts and final text replies only. Tool activity, incremental
  streaming, images and session restoration are not forwarded. Client MCP
  servers are accepted during setup but are not forwarded. Configure required
  MCP servers in Orca. Orca retains its own chat and workspace state.
- Orca controls agent permissions and launch settings. The bridge cannot
  request approvals in the ACP client. Review the selected agent's Orca
  permissions before use; Orca may launch agents with permission bypass
  settings. If a turn needs a question or approval, resolve it in Orca.
- The public CLI has no chat interrupt operation. Cancellation after sending
  cannot stop the Orca turn; the bridge waits for it to finish and reports
  cancellation. Stop the agent in Orca if immediate termination is needed.
  Closing the IDE does not terminate an Orca chat.
- A failed or interrupted CLI request can have an unknown outcome. Inspect
  Orca before retrying. The bridge refuses further prompts on an uncertain
  session; start a new ACP session after checking the chat.
- Replies are read from Orca's recent history after the turn completes.
  Truncated history or concurrent messages in the same chat can prevent
  reliable delivery. Avoid sending messages to the same chat from Orca
  while the IDE is using it.

## Troubleshooting

Check `orca status --json` and `orca agent installed --json`. Ensure the
IDE's environment can locate Node and the Orca CLI. If the workspace is
unknown, register it in Orca and reconnect. CLI errors are returned to the
ACP client; stdout is reserved for protocol messages.

Protocol reference: https://agentclientprotocol.com/protocol/v1/overview

## Screenshots

The following are illustrative previews of the available controls and routes. Actual controls depend on the ACP client and installed agents.

![Illustration of agent and model selectors](docs/agents.png)

![Illustration of Orca and direct ACP routes](docs/routes.png)

## License

[MIT](LICENSE)
