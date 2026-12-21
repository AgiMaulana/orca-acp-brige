import { createCliBackend } from './orca-cli-backend.mjs';
import { withDirectAgents } from './orca-hybrid-backend.mjs';

/** @typedef {{value: string, label?: string, description?: string}} Effort */
/** @typedef {{id: string, label?: string, description?: string, isDefault?: boolean, efforts?: Effort[]}} Model */
/**
 * The boundary between ACP and an Orca integration. Chat and request IDs are
 * opaque to the ACP server. Errors reject the promise. A failed launch or send
 * may have an unknown outcome, so callers must not automatically retry it.
 *
 * @typedef {object} OrcaBackend
 * @property {() => Promise<Array<{id: string, name: string, default: boolean}>>} listAgents
 * @property {(cwd: string, agent: string) => Promise<Model[]>} listModels
 * @property {(options: {cwd: string, agent: string, model?: string, effort?: string}) => Promise<string>} launchChat
 * @property {(chatId: string, text: string) => Promise<string>} sendPrompt
 * @property {(requestId: string) => Promise<{status: string, outcome?: string, turn?: string, blockedOn?: string}>} waitForTurn
 * @property {(chatId: string) => Promise<Array<{role: string, text: string}>>} readHistory
 * @property {(cwd: string, agent: string, model: string) => Promise<Effort[]> | undefined} [modelEfforts]
 * @property {(chatId: string) => void} [closeChat]
 * @property {(chatId: string) => boolean} [cancelChat]
 * @property {(agent: string) => boolean} [isDirectAgent]
 * @property {string} [agentSelectorName]
 * @property {() => void} [dispose]
 */

/** @returns {OrcaBackend} */
export function createOrcaBackend(env = process.env) {
  const kind = env.ORCA_ACP_BACKEND || 'cli';
  if (kind === 'cli') {
    const cli = createCliBackend({ executable: env.ORCA_CLI_COMMAND || 'orca' });
    return withDirectAgents(cli, env);
  }
  throw new Error('Unknown Orca backend: ' + kind);
}
