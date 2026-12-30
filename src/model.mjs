// Normalized session shared by every adapter:
//   session { harness, id, file, cwd, turns[], recordedCostUSD }
//   turn    { index, start, end, prompt, output, calls[], tools[], interrupted }
//   call    { id, ts, model, usage{input,output,cacheRead,cacheWrite,reasoning}, cost, subagent }
//   tool    { id, name, ts, durationMs, isError, kind, key, command }
// `input` is always UNCACHED input; `output` includes reasoning.

export function createSession(harness, id, file, cwd) {
  return { harness, id, file, cwd, turns: [], recordedCostUSD: null, recordedOutput: null };
}

export function newTurn(session, ts, prompt = '') {
  const turn = { index: session.turns.length, start: ts, end: ts, prompt, output: '', calls: [], tools: [], interrupted: false };
  session.turns.push(turn);
  return turn;
}

export const currentTurn = (session, ts) => session.turns.at(-1) ?? newTurn(session, ts);

export function touch(turn, ts) {
  if (!Number.isFinite(ts)) return;
  if (!Number.isFinite(turn.start) || ts < turn.start) turn.start = ts;
  if (!Number.isFinite(turn.end) || ts > turn.end) turn.end = ts;
}

export function usage({ input = 0, output = 0, cacheRead = 0, cacheWrite = 0, cacheWrite1h = 0, reasoning = 0 } = {}) {
  return { input: Math.max(0, input), output, cacheRead, cacheWrite, cacheWrite1h, reasoning };
}

const EDIT = /^(edit|write|multiedit|notebookedit|apply_patch|patch|filechange)$/i;
const SHELL = /^(bash|shell|exec|exec_command|commandexecution)$/i;
// Agents often write files through the shell: that is still an edit.
const SHELL_WRITE = /\bcat\s*>|\bsed\s+-i|\btee\s+[\w./~-]|<<-?\s*['"]?\w+['"]?\s*>/;
const READ = /^(read|grep|glob|ls|list|find|search)$/i;

export function tool({ id, name, ts, input, command, durationMs = null, isError = false }) {
  const kind = EDIT.test(name) ? 'edit' : SHELL.test(name) ? 'shell' : READ.test(name) ? 'read' : 'other';
  const raw = command ?? (kind === 'shell' ? input?.command ?? input?.cmd ?? '' : '');
  const cmd = Array.isArray(raw) ? raw.at(-1) : String(raw);
  return {
    id, name, ts, durationMs, isError, kind,
    command: cmd,
    writes: kind === 'edit' || (kind === 'shell' && SHELL_WRITE.test(cmd)),
    key: `${name}:${JSON.stringify(input ?? cmd ?? '')}`
  };
}
