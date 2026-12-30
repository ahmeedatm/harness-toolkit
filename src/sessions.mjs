import * as claude from './adapters/claude.mjs';
import * as codex from './adapters/codex.mjs';
import * as omp from './adapters/omp.mjs';
import * as opencode from './adapters/opencode.mjs';
import { mtime, realpath } from './util.mjs';

export const adapters = { claude, codex, opencode, omp };

function pick(harness) {
  if (!harness) return Object.values(adapters);
  if (!adapters[harness]) throw new Error(`unknown harness "${harness}" (${Object.keys(adapters).join(', ')})`);
  return [adapters[harness]];
}

export async function listSessions({ harness, cwd, since, limit } = {}) {
  let refs = (await Promise.all(pick(harness).map((adapter) => adapter.list()))).flat();
  if (since) refs = refs.filter((ref) => ref.mtime >= since);
  refs.sort((a, b) => b.mtime - a.mtime);
  if (!cwd) return limit ? refs.slice(0, limit) : refs;

  // Most formats only know their cwd once parsed, so parse newest-first until the limit is reached.
  const wanted = realpath(cwd);
  const matches = [];
  for (const ref of refs) {
    const dir = ref.cwd ?? (await adapters[ref.harness].load(ref)).cwd;
    if (dir && realpath(dir) === wanted) matches.push({ ...ref, cwd: dir });
    if (limit && matches.length >= limit) break;
  }
  return matches;
}

export const loadSession = async (ref) => adapters[ref.harness].load(ref);

/** `selector` is "latest", a session id (or unique prefix), or a transcript path. */
export async function findSession(selector = 'latest', { harness, cwd } = {}) {
  if (selector.endsWith('.jsonl')) {
    const guess = harness ?? detectHarness(selector);
    const id = selector.split('/').at(-1).replace('.jsonl', '').split('_').at(-1);
    return adapters[guess].load({ harness: guess, id, file: selector, mtime: mtime(selector) });
  }
  if (selector === 'latest') {
    const [ref] = await listSessions({ harness, cwd, limit: 1 });
    if (!ref) throw new Error('no session found');
    return loadSession(ref);
  }
  const refs = (await listSessions({ harness })).filter((ref) => ref.id.startsWith(selector));
  if (refs.length !== 1) throw new Error(`${refs.length} sessions match "${selector}"`);
  return loadSession(refs[0]);
}

export function detectHarness(file) {
  if (/[\\/]\.codex[\\/]|rollout-/.test(file)) return 'codex';
  if (/[\\/]\.omp[\\/]/.test(file)) return 'omp';
  return 'claude';
}
