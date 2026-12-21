import { accessSync, constants, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, isAbsolute } from 'node:path';

// Local entry points for ACP distributions. Commands correspond to the
// published ACP registry or the installed CLI's documented ACP command.
// Discovery never installs packages or executes a command.
const knownAgents = [
  { id: 'antigravity-direct', name: 'Antigravity', commands: ['agy', 'antigravity'], args: ['acp', '--process-per-session'] },
  { id: 'opencode-direct', name: 'OpenCode', commands: ['opencode'], args: ['acp'] },
  { id: 'codex-direct', name: 'Codex', commands: ['codex-acp'], args: [] },
  { id: 'claude-direct', name: 'Claude', commands: ['claude-agent-acp'], args: ['--hide-claude-auth'] },
  { id: 'gemini-direct', name: 'Gemini', commands: ['gemini'], args: ['--acp'] },
  { id: 'qwen-direct', name: 'Qwen Code', commands: ['qwen'], args: ['--acp'] },
  { id: 'copilot-direct', name: 'GitHub Copilot', commands: ['copilot', 'copilot-language-server'], args: ['--acp'] },
  { id: 'amp-direct', name: 'Amp', commands: ['amp-acp'], args: [] }
];

export function agentPath(env) {
  return [...new Set([
    ...(env.PATH || '').split(delimiter).filter(Boolean),
    dirname(process.execPath), join(homedir(), '.local', 'bin'),
    '/opt/homebrew/bin', '/usr/local/bin'
  ])].join(delimiter);
}

function findExecutable(command, path) {
  const candidates = isAbsolute(command) ? [command] : path.split(delimiter).map(dir => join(dir, command));
  for (const candidate of candidates) {
    try {
      accessSync(candidate, constants.X_OK);
      if (statSync(candidate).isFile()) return candidate;
    } catch {}
  }
}

export function discoverDirectAgents(env) {
  const path = agentPath(env);
  return knownAgents.flatMap(({ id, name, commands, args }) => {
    const command = commands.map(candidate => findExecutable(candidate, path)).find(Boolean);
    return command ? [{ id, name, command, args }] : [];
  });
}
