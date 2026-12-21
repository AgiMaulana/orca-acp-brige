# Orca ACP Bridge

An experimental ACP v1 stdio adapter for the Orca desktop IDE (onorca.dev).
It launches a configured Orca chat agent in an existing workspace, sends
prompts through the Orca CLI, waits for the corresponding turn, and returns
the assistant text to an ACP client. Each ACP session gets its own Orca chat.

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
- Environment: optionally `ORCA_ACP_AGENT=codex` (default: codex) and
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
