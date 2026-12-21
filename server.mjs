#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';

const exec = promisify(execFile);
const executable = process.env.ORCA_CLI_COMMAND || 'orca';
const agent = process.env.ORCA_ACP_AGENT || 'codex';
const sessions = new Map();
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

// Invoke the CLI without a shell. Wait can exit 2 with a valid JSON result.
async function orca(args, allowTimeout = false) {
  let stdout;
  try {
    ({ stdout } = await exec(executable, [...args, '--environment', 'local', '--json'], {
      maxBuffer: 16 * 1024 * 1024
    }));
  } catch (error) {
    if (allowTimeout && error.code === 2 && error.stdout) stdout = error.stdout;
    else {
      let detail = error.stderr?.trim() || error.message;
      try { detail = JSON.parse(error.stdout).error?.message || detail; } catch {}
      throw new RpcError(-32603, 'Orca CLI: ' + detail.slice(0, 1500));
    }
  }
  let response;
  try { response = JSON.parse(stdout); }
  catch { throw new RpcError(-32603, 'Orca CLI returned invalid JSON'); }
  if (!response.ok) throw new RpcError(-32603, response.error?.message || 'Orca CLI failed');
  return response.result;
}

function getSession(id) {
  const session = sessions.get(id);
  if (!session) throw new RpcError(-32002, 'Unknown session');
  return session;
}

async function prompt(params) {
  const session = getSession(params.sessionId);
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
    if (!session.orcaId) {
      const launch = await orca(['agent', 'launch', '--agent', agent,
        '--worktree', 'path:' + session.cwd, '--surface', 'chat']);
      if (launch.outcome?.kind !== 'structured' || !launch.outcome.sessionId) {
        throw new RpcError(-32603, 'Orca did not launch a structured chat. Enable Chat for ' + agent + '.');
      }
      session.orcaId = 'orca_session_id:' + launch.outcome.sessionId.replace(/^orca_session_id:/, '');
    }
    if (session.cancelled) return { stopReason: 'cancelled' };
    // A fixed prefix keeps leading CLI option characters in the prompt from being parsed as flags.
    session.uncertain = true;
    const sent = await orca(['agent', 'send', '--id', session.orcaId, '--text', 'User request:\n' + text]);
    const requestId = sent.receipt?.requestId;
    if (!requestId) throw new RpcError(-32603, 'Orca did not return a send receipt; inspect the chat before retrying.');
    let result;
    do {
      result = await orca(['agent', 'wait', requestId, '--timeout', '15'], true);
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
    const history = await orca(['agent', 'read', session.orcaId, '--limit', '100']);
    const entries = history.entries || [];
    let lastUser = -1;
    for (let i = 0; i < entries.length; i++) {
      if (entries[i].kind === 'message' && entries[i].role === 'user') lastUser = i;
    }
    const replies = entries.slice(lastUser + 1)
      .filter(entry => entry.kind === 'message' && entry.role === 'assistant' && typeof entry.text === 'string');
    if (lastUser < 0 || !replies.length) {
      throw new RpcError(-32603, 'No assistant reply found in Orca history; inspect the chat.');
    }
    update(params.sessionId, replies.map(entry => entry.text).join('\n'));
    return { stopReason: 'end_turn' };
  } finally {
    session.active = false;
  }
}

async function dispatch(method, params = {}) {
  if (method === 'initialize') {
    if (typeof params.protocolVersion !== 'number') throw new RpcError(-32602, 'Missing protocolVersion');
    initialized = true;
    return {
      protocolVersion: 1,
      agentCapabilities: { loadSession: false, promptCapabilities: { image: false, audio: false, embeddedContext: false } },
      agentInfo: { name: 'orca-acp-bridge', title: 'Orca ACP Bridge', version: '0.1.0' },
      authMethods: []
    };
  }
  if (!initialized) throw new RpcError(-32000, 'Initialize first');
  if (method === 'session/new') {
    if (typeof params.cwd !== 'string' || !params.cwd.startsWith('/')) {
      throw new RpcError(-32602, 'cwd must be an absolute local path');
    }
    if (!Array.isArray(params.mcpServers)) throw new RpcError(-32602, 'mcpServers must be an array');
    let cwd;
    try {
      cwd = await realpath(params.cwd);
      if (!(await stat(cwd)).isDirectory()) throw new Error('not a directory');
    } catch { throw new RpcError(-32602, 'cwd must be an existing directory'); }
    const sessionId = randomUUID();
    sessions.set(sessionId, { cwd, active: false, mcpNotice: params.mcpServers.length > 0 });
    return { sessionId };
  }
  if (method === 'session/prompt') return await prompt(params);
  if (method === 'session/cancel') {
    const session = getSession(params.sessionId);
    if (session.active) {
      session.cancelled = true;
      // The public CLI cannot interrupt an active chat turn.
      update(params.sessionId, '\nCancellation requested. Orca may continue running; stop it in Orca if needed.\n');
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
  if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    send({ id: message?.id ?? null, error: { code: -32600, message: 'Invalid request' } });
    return;
  }
  const hasId = Object.hasOwn(message, 'id');
  // Do not block reading notifications while a prompt is running.
  dispatch(message.method, message.params ?? {}).then(result => {
    if (hasId) send({ id: message.id, result });
  }).catch(error => {
    if (hasId) send({ id: message.id, error: {
      code: error instanceof RpcError ? error.code : -32603,
      message: error.message || 'Internal error'
    } });
    else process.stderr.write('ACP notification: ' + error.message + '\n');
  });
});
