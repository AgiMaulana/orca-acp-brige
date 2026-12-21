#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import { createOrcaBackend } from './orca-backend.mjs';

const backend = createOrcaBackend();
const preferredAgent = process.env.ORCA_ACP_AGENT || 'codex';
const ORCA_DEFAULT = '__orca_default__';
const sessions = new Map();
const clientRequests = new Map();
let initialized = false;

class RpcError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function send(message) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
}

function update(sessionId, text) {
  send({ method: 'session/update', params: {
    sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }
  } });
}

function requestPermission(sessionId, params) {
  const id = 'permission-' + randomUUID();
  return new Promise((resolve, reject) => {
    clientRequests.set(id, { resolve, reject, sessionId });
    send({ id, method: 'session/request_permission', params: { ...params, sessionId } });
  });
}

function getSession(id) {
  const session = sessions.get(id);
  if (!session) throw new RpcError(-32002, 'Unknown session');
  return session;
}

async function configureAgent(session, agentId) {
  let catalog = [];
  let catalogError;
  try { catalog = await backend.listModels(session.cwd, agentId); }
  catch (error) { catalogError = error.message; }
  session.agent = agentId;
  session.catalog = catalog;
  session.catalogError = catalogError;
  session.model = ORCA_DEFAULT;
  session.effort = ORCA_DEFAULT;
}

function selectedModel(session) {
  return session.model === ORCA_DEFAULT
    ? session.catalog.find(model => model.isDefault)
    : session.catalog.find(model => model.id === session.model);
}

function options(session) {
  const list = [{
    id: 'agent', name: backend.agentSelectorName || 'Orca agent', category: 'mode',
    type: 'select', currentValue: session.agent,
    ...(session.catalogError ? { description: 'Model discovery unavailable: ' + session.catalogError } : {}),
    options: session.agents.map(item => ({ value: item.id, name: item.name || item.id }))
  }];
  if (session.catalog.length) {
    list.push({
      id: 'model', name: 'Model', category: 'model', type: 'select',
      currentValue: session.model,
      options: [{ value: ORCA_DEFAULT, name: backend.isDirectAgent?.(session.agent) ? 'Provider default' : 'Orca default' },
        ...session.catalog.map(model => ({
          value: model.id, name: model.label || model.id,
          ...(model.description ? { description: model.description } : {})
        }))]
    });
  }
  const efforts = selectedModel(session)?.efforts || [];
  if (efforts.length) {
    list.push({
      id: 'effort', name: 'Reasoning effort', category: 'thought_level',
      type: 'select', currentValue: session.effort,
      options: [{ value: ORCA_DEFAULT, name: 'Model default' },
        ...efforts.map(effort => ({
          value: effort.value, name: effort.label || effort.value,
          ...(effort.description ? { description: effort.description } : {})
        }))]
    });
  }
  return list;
}

async function makeConfig(cwd) {
  const installed = await backend.listAgents();
  const orcaDefault = installed.find(item => item.default);
  const initial = (preferredAgent === 'default'
    ? orcaDefault
    : installed.find(item => item.id === preferredAgent))
    || orcaDefault || installed[0];
  const config = { cwd, agents: installed };
  await configureAgent(config, initial.id);
  return config;
}

// Apply dependent options in order: changing agent resets model and effort;
// changing model resets effort. Unknown initial values are ignored per ACP.
async function applyOption(session, entry, initial = false) {
  const invalid = () => { if (!initial) throw new RpcError(-32602, 'Invalid config option'); };
  const option = options(session).find(item => item.id === entry.configId);
  if (!option || !option.options.some(item => item.value === entry.value) ||
      (entry.type !== undefined && entry.type !== 'id')) return invalid();
  if (option.currentValue === entry.value) return;
  if (entry.configId === 'agent') await configureAgent(session, entry.value);
  else if (entry.configId === 'model') {
    if (entry.value !== ORCA_DEFAULT && backend.modelEfforts) {
      const efforts = await backend.modelEfforts(session.cwd, session.agent, entry.value);
      if (efforts) {
        session.catalog = session.catalog.map(model =>
          model.id === entry.value ? { ...model, efforts } : model);
      }
    }
    session.model = entry.value;
    session.effort = ORCA_DEFAULT;
  } else {
    // Effort requires --model on Orca's launch command. Resolve the catalog's
    // default model when the user explicitly chooses an effort for it.
    if (session.model === ORCA_DEFAULT && entry.value !== ORCA_DEFAULT) {
      session.model = selectedModel(session).id;
    }
    session.effort = entry.value;
  }
}

async function initialOptions(session, entries) {
  if (entries === undefined) return;
  if (!Array.isArray(entries)) throw new RpcError(-32602, 'configOptions must be an array');
  const seen = new Set();
  for (const entry of entries) {
    if (!entry || typeof entry.configId !== 'string' ||
        (entry.type !== undefined && entry.type !== 'id' && entry.type !== 'boolean') ||
        (entry.type === 'boolean' ? typeof entry.value !== 'boolean' : typeof entry.value !== 'string') ||
        seen.has(entry.configId)) {
      throw new RpcError(-32602, 'Invalid or duplicate initial config option');
    }
    seen.add(entry.configId);
    await applyOption(session, entry, true);
  }
}

async function workspacePath(value) {
  if (typeof value !== 'string' || !value.startsWith('/')) {
    throw new RpcError(-32602, 'cwd must be an absolute local path');
  }
  try {
    const cwd = await realpath(value);
    if (!(await stat(cwd)).isDirectory()) throw new Error('not a directory');
    return cwd;
  } catch { throw new RpcError(-32602, 'cwd must be an existing directory'); }
}

async function prompt(params) {
  const session = getSession(params.sessionId);
  if (session.configuring) throw new RpcError(-32602, 'Session configuration is changing');
  if (session.uncertain) throw new RpcError(-32603, 'Previous turn may still be active. Inspect Orca and open a new ACP session.');
  if (session.active) throw new RpcError(-32602, 'A prompt is already running');
  if (!Array.isArray(params.prompt) || !params.prompt.length ||
      params.prompt.some(block => block.type !== 'text' || typeof block.text !== 'string')) {
    throw new RpcError(-32602, 'Only text prompt blocks are supported');
  }
  const text = params.prompt.map(block => block.text).join('\n');
  if (!text.trim()) throw new RpcError(-32602, 'Empty prompt');
  session.active = true;
  session.cancelled = false;
  try {
    if (session.mcpNotice) {
      update(params.sessionId, 'Android Studio supplied MCP servers. This bridge does not forward them to Orca; configure required servers in Orca.\n\n');
      session.mcpNotice = false;
    }
    if (!session.chatId) {
      session.chatId = await backend.launchChat({
        cwd: session.cwd,
        agent: session.agent,
        model: session.model === ORCA_DEFAULT ? undefined : session.model,
        effort: session.effort === ORCA_DEFAULT ? undefined : session.effort,
        onPermission: request => requestPermission(params.sessionId, request)
      });
    }
    if (session.cancelled) return { stopReason: 'cancelled' };
    session.uncertain = true;
    const requestId = await backend.sendPrompt(session.chatId, text);
    let result;
    do {
      result = await backend.waitForTurn(requestId);
      if (result.status === 'timed_out' && result.blockedOn) {
        throw new RpcError(-32603, 'Orca is waiting for ' + result.blockedOn +
          ' in its chat UI. Resolve it there; the turn may still be running.');
      }
    } while (result.status === 'timed_out');
    if (result.status === 'done') session.uncertain = false;
    if (session.cancelled) return { stopReason: 'cancelled' };
    if (result.status !== 'done' || result.outcome !== 'success') {
      throw new RpcError(-32603, 'Orca turn did not complete successfully: ' + JSON.stringify(result));
    }
    if (result.turn !== 'own') throw new RpcError(-32603, 'Orca shared this turn with another message; inspect the chat.');
    const entries = await backend.readHistory(session.chatId);
    let lastUser = -1;
    for (let i = 0; i < entries.length; i++) {
      if (entries[i].role === 'user') lastUser = i;
    }
    const replies = entries.slice(lastUser + 1)
      .filter(entry => entry.role === 'assistant' && typeof entry.text === 'string');
    if (lastUser < 0 || !replies.length) {
      throw new RpcError(-32603, 'No assistant reply found in Orca history; inspect the chat.');
    }
    update(params.sessionId, replies.map(entry => entry.text).join('\n'));
    return { stopReason: 'end_turn' };
  } finally {
    session.active = false;
    if (session.closed && session.chatId) backend.closeChat?.(session.chatId);
  }
}

async function dispatch(method, params = {}) {
  if (method === 'initialize') {
    if (typeof params.protocolVersion !== 'number') throw new RpcError(-32602, 'Missing protocolVersion');
    initialized = true;
    return {
      protocolVersion: 1,
      agentCapabilities: {
        loadSession: false, sessionCapabilities: { options: {}, close: {} },
        promptCapabilities: { image: false, audio: false, embeddedContext: false }
      },
      agentInfo: { name: 'orca-acp-bridge', title: 'Orca ACP Bridge', version: '0.2.1' },
      authMethods: []
    };
  }
  if (!initialized) throw new RpcError(-32000, 'Initialize first');
  if (method === 'session/options') {
    if (params.sessionId != null) throw new RpcError(-32602, 'Existing session queries are not supported');
    const cwd = await workspacePath(params.cwd);
    return { configOptions: options(await makeConfig(cwd)) };
  }
  if (method === 'session/new') {
    if (!Array.isArray(params.mcpServers)) throw new RpcError(-32602, 'mcpServers must be an array');
    const cwd = await workspacePath(params.cwd);
    const session = await makeConfig(cwd);
    await initialOptions(session, params.configOptions);
    const sessionId = randomUUID();
    sessions.set(sessionId, { ...session, active: false, mcpNotice: params.mcpServers.length > 0 });
    return { sessionId, configOptions: options(session) };
  }
  if (method === 'session/set_config_option') {
    const session = getSession(params.sessionId);
    if (session.active || session.configuring || session.uncertain) {
      throw new RpcError(-32602, 'Cannot change configuration while the Orca turn is active or uncertain');
    }
    session.configuring = true;
    try {
      const before = JSON.stringify([session.agent, session.model, session.effort]);
      await applyOption(session, params);
      const after = JSON.stringify([session.agent, session.model, session.effort]);
      if (before !== after && session.chatId) {
        backend.closeChat?.(session.chatId);
        session.chatId = undefined;
        update(params.sessionId, 'Configuration changed. The next prompt will start a new chat; previous chat context will not carry over.\n\n');
      }
      return { configOptions: options(session) };
    } finally { session.configuring = false; }
  }
  if (method === 'session/prompt') return await prompt(params);
  if (method === 'session/close') {
    const session = getSession(params.sessionId);
    session.closed = true;
    sessions.delete(params.sessionId);
    if (session.active) {
      session.cancelled = true;
      if (session.chatId) backend.cancelChat?.(session.chatId);
    } else if (session.chatId) backend.closeChat?.(session.chatId);
    for (const [id, request] of clientRequests) {
      if (request.sessionId === params.sessionId) {
        clientRequests.delete(id);
        request.reject(new Error('ACP session closed'));
      }
    }
    return {};
  }
  if (method === 'session/cancel') {
    const session = getSession(params.sessionId);
    if (session.active) {
      session.cancelled = true;
      const forwarded = session.chatId && backend.cancelChat?.(session.chatId);
      update(params.sessionId, forwarded
        ? '\nCancellation requested.\n'
        : '\nCancellation requested. Orca may continue running; stop it in Orca if needed.\n');
    }
    return {};
  }
  throw new RpcError(-32601, 'Method not found: ' + method);
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on('line', line => {
  let message;
  try { message = JSON.parse(line); }
  catch { send({ id: null, error: { code: -32700, message: 'Parse error' } }); return; }
  // Responses to permission requests sent to the ACP client.
  if (message && !message.method && clientRequests.has(message.id)) {
    const request = clientRequests.get(message.id);
    clientRequests.delete(message.id);
    if (message.error) request.reject(new Error(message.error.message || 'Permission request failed'));
    else request.resolve(message.result);
    return;
  }
  if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    send({ id: message?.id ?? null, error: { code: -32600, message: 'Invalid request' } });
    return;
  }
  const hasId = Object.hasOwn(message, 'id');
  // Do not block reading notifications while a prompt is running.
  dispatch(message.method, message.params ?? {}).then(result => {
    if (hasId) send({ id: message.id, result });
    // Some IDEs refresh composer controls from the update notification.
    if (message.method === 'session/new' && hasId) {
      send({ method: 'session/update', params: {
        sessionId: result.sessionId,
        update: { sessionUpdate: 'config_option_update', configOptions: result.configOptions }
      } });
    }
    if (message.method === 'session/set_config_option' && hasId) {
      send({ method: 'session/update', params: {
        sessionId: message.params.sessionId,
        update: { sessionUpdate: 'config_option_update', configOptions: result.configOptions }
      } });
    }
  }).catch(error => {
    if (hasId) send({ id: message.id, error: {
      code: error instanceof RpcError ? error.code : -32603,
      message: error.message || 'Internal error'
    } });
    else process.stderr.write('ACP notification: ' + error.message + '\n');
  });
});

input.on('close', () => {
  backend.dispose?.();
  for (const request of clientRequests.values()) request.reject(new Error('ACP client disconnected'));
  clientRequests.clear();
});
