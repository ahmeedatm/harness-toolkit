#!/usr/bin/env node
// Turn-end hook (Claude Code, Codex). Does nothing unless auto-export is enabled, returns at once,
// and never fails the agent's turn.
import { spawn } from 'node:child_process';
import { openSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../src/langfuse.mjs';
import { STATE_DIR } from '../src/util.mjs';

try {
  const cfg = config();
  if (cfg.autoExport && cfg.publicKey && cfg.secretKey) {
    let input = '';
    for await (const chunk of process.stdin) input += chunk;
    const { transcript_path: transcript, session_id: id } = JSON.parse(input);
    mkdirSync(STATE_DIR, { recursive: true });
    const log = openSync(path.join(STATE_DIR, 'export.log'), 'a');
    const cli = fileURLToPath(new URL('../bin/htk.mjs', import.meta.url));
    spawn(process.execPath, [cli, 'export', transcript || id], { detached: true, stdio: ['ignore', log, log] }).unref();
  }
} catch (error) {
  console.error(`harness-toolkit: ${error.message}`);
}
