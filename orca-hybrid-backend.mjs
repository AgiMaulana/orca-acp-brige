import { createKiroDirectBackend, KIRO_DIRECT } from './kiro-direct-backend.mjs';
import { createAcpDirectBackend } from './acp-direct-backend.mjs';
import { accessSync, constants } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { discoverDirectAgents } from './direct-agent-discovery.mjs';

function resolveKiroCommand(env) {
  if (env.ORCA_ACP_KIRO_COMMAND) {
    return env.ORCA_ACP_KIRO_COMMAND;
  }
  const dirs = [...(env.PATH || '').split(delimiter).filter(Boolean), join(homedir(), '.local', 'bin')];
  for (const dir of dirs) {
    const candidate = join(dir, 'kiro-cli');
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {}
  }
  return 'kiro-cli';
}

// Orca remains the default route. Direct ACP agents are separate choices
// because their chats do not appear in Orca.
export function withDirectAgents(orca, env) {
  const route = env.ORCA_ACP_ROUTE || 'both';
  if (!['both', 'orca', 'direct'].includes(route)) {
    throw new Error('ORCA_ACP_ROUTE must be both, orca, or direct');
  }
  const kiro = createKiroDirectBackend({ executable: resolveKiroCommand(env) });
  const direct = new Map([[KIRO_DIRECT, {
    id: KIRO_DIRECT, name: 'Kiro (direct ACP)', prefix: 'kiro-direct:', backend: kiro
  }]]);
  let configured;
  try { configured = JSON.parse(env.ORCA_ACP_DIRECT_AGENTS || '[]'); }
  catch { throw new Error('ORCA_ACP_DIRECT_AGENTS must be a JSON array'); }
  if (!Array.isArray(configured)) throw new Error('ORCA_ACP_DIRECT_AGENTS must be a JSON array');
  const configuredIds = new Set();
  for (const entry of configured) {
    if (!entry || typeof entry.id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(entry.id) ||
        entry.id === KIRO_DIRECT || configuredIds.has(entry.id) || typeof entry.name !== 'string' || !entry.name ||
        typeof entry.command !== 'string' || !entry.command ||
        !Array.isArray(entry.args) || entry.args.some(arg => typeof arg !== 'string')) {
      throw new Error('Invalid direct ACP agent configuration');
    }
    configuredIds.add(entry.id);
  }
  // Explicit configurations override discovered entry points with the same ID.
  const discovered = discoverDirectAgents(env).filter(entry => !configuredIds.has(entry.id));
  for (const entry of [...discovered, ...configured]) {
    const prefix = 'acp-direct:' + entry.id + ':';
    direct.set(entry.id, {
      id: entry.id, name: entry.name + ' (direct ACP)', prefix,
      backend: createAcpDirectBackend({
        executable: entry.command, args: entry.args, name: entry.name, idPrefix: prefix
      })
    });
  }
  process.once('exit', () => {
    for (const agent of direct.values()) agent.backend.dispose();
  });
  const byHandle = id => typeof id === 'string'
    ? [...direct.values()].find(agent => id.startsWith(agent.prefix))?.backend : undefined;
  return {
    agentSelectorName: route === 'direct' ? 'Direct ACP agent' : 'Orca agent',
    async listAgents() {
      const agents = route === 'direct' ? [] : await orca.listAgents();
      if (route === 'orca') return agents;
      const extra = [...direct.values()].filter(agent => agent.id !== KIRO_DIRECT);
      const kiroAvailable = await kiro.available();
      if (kiroAvailable) extra.unshift(direct.get(KIRO_DIRECT));
      if (route === 'direct' && extra.length === 0) {
        throw new Error('No local direct ACP agents found');
      }
      if (extra.some(agent => agents.some(existing => existing.id === agent.id))) {
        throw new Error('A direct ACP agent ID conflicts with an Orca agent ID');
      }
      return [...agents, ...extra.map(({ id, name }, index) => ({
        id, name, default: route === 'direct' && index === 0
      }))];
    },
    isDirectAgent(agent) { return direct.has(agent); },
    listModels(cwd, agent) {
      return direct.get(agent)?.backend.listModels(cwd) ?? orca.listModels(cwd, agent);
    },
    modelEfforts(cwd, agent, model) {
      return direct.get(agent)?.backend.modelEfforts(cwd, model);
    },
    launchChat(options) {
      return (direct.get(options.agent)?.backend || orca).launchChat(options);
    },
    sendPrompt(chatId, text) { return (byHandle(chatId) || orca).sendPrompt(chatId, text); },
    waitForTurn(id) { return (byHandle(id) || orca).waitForTurn(id); },
    readHistory(id) { return (byHandle(id) || orca).readHistory(id); },
    closeChat(id) { byHandle(id)?.closeChat(id); },
    cancelChat(id) { return byHandle(id)?.cancelChat(id) || false; },
    dispose() { for (const agent of direct.values()) agent.backend.dispose(); }
  };
}
