import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { agentPath } from './direct-agent-discovery.mjs';

const exec = promisify(execFile);

// A bidirectional ACP connection. Only permission requests are forwarded to
// the IDE. Other client methods are not advertised to the provider.
function connect(executable, args, name, onPermission) {
  const child = spawn(executable, args, {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, PATH: agentPath(process.env) }
  });
  const pending = new Map();
  let nextId = 0;
  let closed = false;
  let notification = () => {};
  const send = message => {
    if (!closed) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  };
  function fail(error) {
    closed = true;
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer);
      reject(error);
    }
    pending.clear();
  }
  child.on('error', error => fail(new Error(name + ': ' + error.message)));
  child.on('exit', (code, signal) => fail(new Error(name + ' exited: ' + (signal || code))));
  child.stdin.on('error', error => fail(new Error(name + ': ' + error.message)));
  child.stderr.resume();
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.method) {
      if (Object.hasOwn(message, 'id')) {
        const respond = message.method === 'session/request_permission' && onPermission
          ? Promise.resolve().then(() => onPermission(message.params))
          : Promise.reject(new Error('Unsupported ACP client request'));
        respond.then(result => send({ id: message.id, result })).catch(() =>
          send({ id: message.id, error: { code: -32601, message: 'Client request unavailable' } }));
      } else notification(message.method, message.params);
    } else {
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      clearTimeout(entry.timer);
      if (message.error) {
        entry.reject(Object.assign(new Error(name + ': ' + message.error.message), { code: message.error.code }));
      }
      else entry.resolve(message.result);
    }
  });
  return {
    notify(method, params) { send({ method, params }); },
    request(method, params, timeoutMs) {
      if (closed) return Promise.reject(new Error(name + ' connection closed'));
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        const timer = timeoutMs ? setTimeout(() => {
          pending.delete(id);
          reject(new Error(name + ': ' + method + ' timed out'));
        }, timeoutMs) : undefined;
        pending.set(id, { resolve, reject, timer });
        send({ id, method, params });
      });
    },
    onNotification(handler) { notification = handler; },
    close() {
      fail(new Error(name + ' connection closed'));
      child.kill();
    }
  };
}

async function openSession(executable, args, name, cwd, onPermission) {
  const peer = connect(executable, args, name, onPermission);
  let latestOptions;
  let ready;
  const hasCatalog = () => {
    const model = latestOptions?.find(option => option.category === 'model' || option.id === 'model');
    return (model?.options || []).reduce((n, item) => n + (item.options?.length || 1), 0) > 1;
  };
  peer.onNotification((method, params) => {
    if (method === 'session/update' && params?.update?.sessionUpdate === 'config_option_update') {
      latestOptions = params.update.configOptions;
      if (hasCatalog()) ready?.();
    }
  });
  try {
    await peer.request('initialize', {
      protocolVersion: 1, clientCapabilities: {},
      clientInfo: { name: 'orca-acp-bridge', version: '0.2.0' }
    }, 20_000);
    const session = await peer.request('session/new', { cwd, mcpServers: [] }, 30_000);
    if (!session.sessionId) throw new Error(name + ' did not return a session ID');
    latestOptions ??= session.configOptions || [];
    // Some providers publish the full catalog in a later update.
    if (!hasCatalog()) {
      await new Promise(resolve => {
        const timer = setTimeout(resolve, 12_000);
        ready = () => { clearTimeout(timer); resolve(); };
      });
    }
    session.configOptions = latestOptions;
    return { peer, session };
  } catch (error) {
    peer.close();
    throw error;
  }
}

function selectOptions(option) {
  return (option?.options || []).flatMap(item => item.options || [item]);
}

async function setModel(peer, session, model, name) {
  const option = session.configOptions?.find(item => item.category === 'model' || item.id === 'model');
  if (!option) throw new Error(name + ' did not expose a model selector');
  const result = await peer.request('session/set_config_option', {
    sessionId: session.sessionId, configId: option.id, value: model
  });
  const actual = result.configOptions?.find(item => item.id === option.id);
  if (actual?.currentValue !== model) throw new Error(name + ' did not apply model ' + model);
  return result.configOptions;
}

function effortsFrom(options) {
  const effort = options?.find(item => item.category === 'thought_level' || item.id === 'effortLevel');
  return selectOptions(effort).map(item => ({ value: item.value, label: item.name, description: item.description }));
}

export function createAcpDirectBackend({ executable, args, name, idPrefix }) {
  const chats = new Map();
  const turns = new Map();
  let available;
  const catalogs = new Map();
  return {
    available() {
      available ??= exec(executable, ['--version'], { timeout: 5000 })
        .then(() => true, () => false);
      return available;
    },
    listModels(cwd) {
      const cached = catalogs.get(cwd);
      if (cached && Date.now() - cached.time < 60_000) return cached.promise;
      const promise = (async () => {
        const { peer, session } = await openSession(executable, args, name, cwd);
        try {
          const model = session.configOptions?.find(option => option.category === 'model' || option.id === 'model');
          const values = selectOptions(model);
          return values.map(item => ({
            id: item.value, label: item.name, description: item.description,
            isDefault: item.value === model.currentValue,
            ...(item.value === model.currentValue ? { efforts: effortsFrom(session.configOptions) } : {})
          }));
        } finally { peer.close(); }
      })().catch(error => { catalogs.delete(cwd); throw error; });
      catalogs.set(cwd, { time: Date.now(), promise });
      return promise;
    },
    async modelEfforts(cwd, model) {
      const { peer, session } = await openSession(executable, args, name, cwd);
      try { return effortsFrom(await setModel(peer, session, model, name)); }
      finally { peer.close(); }
    },
    async launchChat({ cwd, model, effort, onPermission }) {
      const { peer, session } = await openSession(executable, args, name, cwd, onPermission);
      try {
        const configOptions = model ? await setModel(peer, session, model, name) : session.configOptions;
        if (effort) {
          const option = configOptions?.find(item => item.category === 'thought_level' || item.id === 'effortLevel');
          if (!selectOptions(option).some(item => item.value === effort)) {
            throw new Error(name + ' does not support effort ' + effort + ' for this model');
          }
          const result = await peer.request('session/set_config_option', {
            sessionId: session.sessionId, configId: option.id, value: effort
          });
          const actual = result.configOptions?.find(item => item.id === option.id);
          if (actual?.currentValue !== effort) throw new Error(name + ' did not apply effort ' + effort);
        }
        const id = idPrefix + randomUUID();
        chats.set(id, { peer, sessionId: session.sessionId, history: [], chunks: [] });
        peer.onNotification((method, params) => {
          if (method !== 'session/update' || params?.sessionId !== session.sessionId) return;
          const update = params.update;
          if (update?.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') {
            chats.get(id)?.chunks.push(update.content.text);
          }
        });
        return id;
      } catch (error) { peer.close(); throw error; }
    },
    async sendPrompt(chatId, text) {
      const chat = chats.get(chatId);
      if (!chat) throw new Error('Unknown ' + name + ' chat');
      const id = idPrefix + randomUUID();
      chat.chunks = [];
      chat.history.push({ role: 'user', text });
      const turn = chat.peer.request('session/prompt', {
        sessionId: chat.sessionId, prompt: [{ type: 'text', text }]
      }).then(result => {
        chat.history.push({ role: 'assistant', text: chat.chunks.join('') });
        return { status: 'done', outcome: result.stopReason === 'end_turn' ? 'success' : result.stopReason, turn: 'own' };
      });
      // waitForTurn observes this promise immediately after sendPrompt returns.
      turn.catch(() => {});
      turns.set(id, turn);
      return id;
    },
    async waitForTurn(id) {
      const turn = turns.get(id);
      if (!turn) throw new Error('Unknown ' + name + ' turn');
      try { return await turn; } finally { turns.delete(id); }
    },
    async readHistory(id) {
      const chat = chats.get(id);
      if (!chat) throw new Error('Unknown ' + name + ' chat');
      return chat.history;
    },
    closeChat(id) {
      const chat = chats.get(id);
      if (chat) { chat.peer.close(); chats.delete(id); }
    },
    cancelChat(id) {
      const chat = chats.get(id);
      if (!chat) return false;
      chat.peer.notify('session/cancel', { sessionId: chat.sessionId });
      return true;
    },
    dispose() {
      for (const chat of chats.values()) chat.peer.close();
      chats.clear();
      turns.clear();
    }
  };
}
