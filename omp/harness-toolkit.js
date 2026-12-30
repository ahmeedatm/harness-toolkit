// omp extension: exports the session to Langfuse when the agent loop ends (opt-in, see README).
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { config } from '../src/langfuse.mjs';

export default function harnessToolkit(pi) {
  pi.on('agent_end', async (_event, ctx) => {
    const cfg = config();
    if (!cfg.autoExport || !cfg.publicKey || !cfg.secretKey) return;
    const file = ctx.sessionManager.getSessionFile();
    if (!file) return;
    spawn('node', [fileURLToPath(new URL('../bin/htk.mjs', import.meta.url)), 'export', file, '--harness', 'omp'], {
      detached: true, stdio: 'ignore'
    }).unref();
  });
}
