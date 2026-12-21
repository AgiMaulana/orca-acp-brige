# Orca ACP Bridge

An experimental ACP v1 stdio adapter for the Orca desktop IDE (onorca.dev).
It launches a configured agent in the workspace and returns its replies to
an ACP client. The default route uses Orca chats. Optional direct ACP routes
run the selected provider in the workspace.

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

### Other direct ACP agents

Orca's CLI supplies models for supported harnesses such as Codex, Claude,
OpenCode and OMP. For an additional harness with its own ACP server, configure
`ORCA_ACP_DIRECT_AGENTS` as a JSON array in the IDE's environment. Each entry
requires a unique ID, name, executable and argument array. For example, replace
the example values with the harness's actual ACP command.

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
The example uses the Node and Orca paths found on this Mac. Update the Node
path if your installed version changes.

Select **Orca Bridge** in AI Chat. Disable passing custom and IDE MCP
servers for this agent if the IDE sends them, since this bridge does not
forward client MCP servers. Open the project in Orca first so its workspace
can be resolved. See [JetBrains ACP documentation](https://www.jetbrains.com/help/ai-assistant/acp.html)
for the IDE setup.

## Connect an IDE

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

## Optional Orca plugin

The folder is also an Orca plugin. Install it from the extracted folder:

```sh
orca plugin install /absolute/path/to/orca-acp-bridge --json
```

Orca will return an approval command and the requested access. Review those
details before running the returned command. The plugin runs a trusted Node
worker with your account's access and requests no additional host API
capabilities. In Orca's command palette, run **ACP Bridge: Show server path**
to find the installed server file. Installing the plugin does not register
an ACP agent in your other IDE; configure that IDE separately. You can also
run the bridge directly from this folder without installing the plugin.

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
