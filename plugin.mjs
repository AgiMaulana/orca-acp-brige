import { fileURLToPath } from 'node:url';

export default function activate(orca) {
  orca.commands.register('acp.setup', () => {
    const path = fileURLToPath(new URL('./server.mjs', import.meta.url));
    return `Configure your IDE's ACP agent with Node as the executable and this file as its argument: ${path}`;
  });
}
