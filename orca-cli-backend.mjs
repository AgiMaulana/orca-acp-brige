import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export function createCliBackend({ executable }) {
  // Provider discovery can start a process. Cache it briefly per workspace.
  const cache = new Map();
  async function cached(key, load) {
    const existing = cache.get(key);
    if (existing && Date.now() - existing.time < 60_000) return existing.promise;
    const promise = load().catch(error => {
      if (cache.get(key)?.promise === promise) cache.delete(key);
      throw error;
    });
    cache.set(key, { time: Date.now(), promise });
    return promise;
  }

  async function run(args, allowTimeout = false) {
    let stdout;
    try {
      ({ stdout } = await exec(executable, [...args, '--environment', 'local', '--json'], {
        maxBuffer: 16 * 1024 * 1024
      }));
    } catch (error) {
      // The wait command can exit 2 with a valid JSON timeout result.
      if (allowTimeout && error.code === 2 && error.stdout) stdout = error.stdout;
      else {
        let detail = error.stderr?.trim() || error.message;
        try { detail = JSON.parse(error.stdout).error?.message || detail; } catch {}
        throw new Error('Orca CLI: ' + detail.slice(0, 1500));
      }
    }
    let response;
    try { response = JSON.parse(stdout); }
    catch { throw new Error('Orca CLI returned invalid JSON'); }
    if (!response.ok) throw new Error(response.error?.message || 'Orca CLI failed');
    return response.result;
  }

  return {
    listAgents() {
      return cached('agents', async () => {
        const result = await run(['agent', 'installed']);
        if (!Array.isArray(result.agents) || !result.agents.length) {
          throw new Error('No installed Orca agents found.');
        }
        return result.agents;
      });
    },

    listModels(cwd, agent) {
      return cached(JSON.stringify(['models', cwd, agent]), async () => {
        try {
          const result = await run(['agent', 'models', '--agent', agent, '--worktree', 'path:' + cwd]);
          return Array.isArray(result.models) ? result.models : [];
        } catch (error) {
          if (/does not support --model at launch/i.test(error.message)) return [];
          throw error;
        }
      });
    },

    async launchChat({ cwd, agent, model, effort }) {
      const args = ['agent', 'launch', '--agent', agent, '--worktree', 'path:' + cwd, '--surface', 'chat'];
      if (model) {
        args.push('--model', model);
        if (effort) args.push('--effort', effort);
      }
      const launch = await run(args);
      if (launch.outcome?.kind !== 'structured' || !launch.outcome.sessionId) {
        throw new Error('Orca did not launch a structured chat. Enable Chat for ' + agent + '.');
      }
      return 'orca_session_id:' + launch.outcome.sessionId.replace(/^orca_session_id:/, '');
    },

    async sendPrompt(chatId, text) {
      // Prefix the text so a leading option character cannot become a CLI flag.
      const sent = await run(['agent', 'send', '--id', chatId, '--text', 'User request:\n' + text]);
      if (!sent.receipt?.requestId) {
        throw new Error('Orca did not return a send receipt; inspect the chat before retrying.');
      }
      return sent.receipt.requestId;
    },

    waitForTurn(requestId) {
      return run(['agent', 'wait', requestId, '--timeout', '15'], true);
    },

    async readHistory(chatId) {
      const history = await run(['agent', 'read', chatId, '--limit', '100']);
      return (history.entries || [])
        .filter(entry => entry.kind === 'message')
        .map(({ role, text }) => ({ role, text: typeof text === 'string' ? text : '' }));
    }
  };
}
