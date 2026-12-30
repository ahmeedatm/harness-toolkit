import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { HOME, realpath } from './util.mjs';

const expand = (dir) => realpath(dir.replace(/^~(?=$|\/)/, HOME));

/**
 * Why a session must not leave the machine under `exclude: { paths, remotes }`, or null.
 * Fails closed: what cannot be checked is not sent. Only the session's working directory is checked.
 */
export function exclusionReason(session, { paths = [], remotes = [] } = {}) {
  if (!paths.length && !remotes.length) return null;
  if (!session.cwd) return 'its working directory is unknown';
  const cwd = realpath(session.cwd);
  const inside = paths.map(expand).find((root) => cwd === root || cwd.startsWith(root + path.sep));
  if (inside) return `${cwd} is under an excluded path`;
  if (!remotes.length) return null;
  if (!existsSync(cwd)) return `${cwd} no longer exists, so its git remotes cannot be checked`;
  let urls = '';
  try {
    urls = execFileSync('git', ['-C', cwd, 'remote', '-v'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    if (!/not a git repository/i.test(String(error.stderr))) return `the git remotes of ${cwd} cannot be read`;
  }
  const hit = remotes.some((pattern) => urls.toLowerCase().includes(pattern.toLowerCase()));
  return hit ? `${cwd} has an excluded git remote` : null;
}
