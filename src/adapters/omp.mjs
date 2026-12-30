import path from 'node:path';
import { createSession, currentTurn, newTurn, tool, touch, usage } from '../model.mjs';
import { HOME, mtime, ms, readJsonl, textOf, walk } from '../util.mjs';

const root = () => path.join(process.env.PI_CODING_AGENT_DIR || path.join(HOME, '.omp', 'agent'), 'sessions');

export const name = 'omp';

export function list() {
  return walk(root(), (file) => file.endsWith('.jsonl'), 1).map((file) => ({
    harness: name, id: path.basename(file, '.jsonl').split('_').at(-1), file, mtime: mtime(file)
  }));
}

const usageOf = (u = {}) => usage({
  input: u.input, output: u.output, cacheRead: u.cacheRead, cacheWrite: u.cacheWrite, reasoning: u.reasoningTokens
});

export function load({ id, file }) {
  const rows = readJsonl(file);
  const meta = rows.find((row) => row.type === 'session') ?? {};
  const session = createSession(name, meta.id ?? id, file, meta.cwd ?? null);
  const tools = new Map();

  for (const row of rows) {
    const ts = ms(row.timestamp);
    if (row.type === 'model_usage') {
      // Side calls (titles, memory, …) are billed too.
      const turn = currentTurn(session, ts);
      turn.calls.push({ id: row.id, ts, model: row.model, usage: usageOf(row.usage), cost: row.usage?.cost?.total ?? null, subagent: true });
    }
    if (row.type !== 'message') continue;
    const message = row.message;
    if (message.role === 'user') { newTurn(session, ts, textOf(message.content)); continue; }
    const turn = currentTurn(session, ts);
    touch(turn, ts);
    if (message.role === 'assistant') {
      turn.calls.push({
        id: row.id, ts, model: message.model, usage: usageOf(message.usage),
        cost: message.usage?.cost?.total ?? null, subagent: false
      });
      turn.output = textOf(message.content) || turn.output;
      if (message.stopReason === 'aborted') turn.interrupted = true;
      for (const part of message.content ?? []) {
        if (part.type !== 'toolCall') continue;
        const entry = tool({ id: part.id, name: part.name, ts, input: part.arguments });
        tools.set(part.id, entry);
        turn.tools.push(entry);
      }
    }
    if (message.role === 'toolResult') {
      const entry = tools.get(message.toolCallId);
      if (entry) { entry.isError = Boolean(message.isError); entry.durationMs = ts - entry.ts; }
    }
  }
  return session;
}
