// opencode plugin: exports the session to Langfuse when it goes idle (opt-in, see README).
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';

const self = realpathSync(fileURLToPath(import.meta.url));
const load = (rel) => new URL(rel, `file://${self}`);

export const HarnessToolkit = async () => ({
  event: async ({ event }) => {
    if (event.type !== 'session.idle') return;
    const { config } = await import(load('../src/langfuse.mjs'));
    const cfg = config();
    if (!cfg.autoExport || !cfg.publicKey || !cfg.secretKey) return;
    spawn('node', [fileURLToPath(load('../bin/htk.mjs')), 'export', event.properties.sessionID, '--harness', 'opencode'], {
      detached: true, stdio: 'ignore'
    }).unref();
  }
});
