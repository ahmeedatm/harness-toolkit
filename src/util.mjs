import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const HOME = os.homedir();
export const CONFIG_DIR = process.env.HTK_CONFIG_DIR || path.join(HOME, '.config', 'harness-toolkit');
export const STATE_DIR = process.env.HTK_STATE_DIR || path.join(HOME, '.local', 'state', 'harness-toolkit');

export function readJsonl(file) {
  const rows = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch { /* a session being written can end mid-line */ }
  }
  return rows;
}

export function readJson(file, fallback) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw new Error(`${file}: ${error.message}`);
  }
}

export function walk(dir, match, depth = 6) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  return entries.flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return depth > 0 ? walk(full, match, depth - 1) : [];
    return match(entry.name) ? [full] : [];
  });
}

export const mtime = (file) => statSync(file).mtimeMs;

export function realpath(dir) {
  try { return realpathSync(dir); } catch { return path.resolve(dir); }
}

export const ms = (value) => (typeof value === 'number' ? value : value ? Date.parse(value) : NaN);

export function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((part) => part?.text ?? '').filter(Boolean).join('\n');
}
