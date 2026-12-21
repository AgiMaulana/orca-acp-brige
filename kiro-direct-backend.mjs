import { createAcpDirectBackend } from './acp-direct-backend.mjs';

export const KIRO_DIRECT = 'kiro-direct';

export function createKiroDirectBackend({ executable }) {
  return createAcpDirectBackend({
    executable,
    args: ['acp', '--agent-engine', 'v3', '--auth-method', 'cli'],
    name: 'Kiro ACP',
    idPrefix: 'kiro-direct:'
  });
}
