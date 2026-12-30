import { chmodSync, copyFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TEMPLATES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates');

/** Never overwrites. */
export function init(root) {
  return ['AGENTS.md', 'progress.md', 'feature_list.json', 'init.sh'].map((file) => {
    const target = path.join(root, file);
    if (existsSync(target)) return { file, status: 'kept (exists)' };
    copyFileSync(path.join(TEMPLATES, file), target);
    if (file.endsWith('.sh')) chmodSync(target, 0o755);
    return { file, status: 'created' };
  });
}
