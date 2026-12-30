import { existsSync } from 'node:fs';
import path from 'node:path';
import { createSession, currentTurn, newTurn, tool, touch, usage } from '../model.mjs';
import { HOME } from '../util.mjs';

const dbPath = () => path.join(process.env.XDG_DATA_HOME || path.join(HOME, '.local', 'share'), 'opencode', 'opencode.db');

export const name = 'opencode';

async function open() {
  if (!existsSync(dbPath())) return null;
  const { DatabaseSync } = await import('node:sqlite');
  return new DatabaseSync(dbPath(), { readOnly: true });
}

export async function list() {
  const db = await open();
  if (!db) return [];
  try {
    return db.prepare('select id, directory, time_updated from session where parent_id is null').all()
      .map((row) => ({ harness: name, id: row.id, file: dbPath(), cwd: row.directory, mtime: row.time_updated }));
  } finally { db.close(); }
}

export async function load({ id }) {
  const db = await open();
  try {
    const row = db.prepare('select directory from session where id = ?').get(id);
    if (!row) throw new Error(`opencode session ${id} not found`);
    const session = createSession(name, id, dbPath(), row.directory);
    ingest(db, session, id, false);
    for (const child of db.prepare('select id from session where parent_id = ?').all(id)) {
      ingest(db, session, child.id, true);
    }
    return session;
  } finally { db.close(); }
}

function ingest(db, session, id, subagent) {
  const parts = new Map();
  for (const part of db.prepare('select message_id, data from part where session_id = ? order by time_created, id').all(id)) {
    if (!parts.has(part.message_id)) parts.set(part.message_id, []);
    parts.get(part.message_id).push(JSON.parse(part.data));
  }
  for (const row of db.prepare('select id, time_created, data from message where session_id = ? order by time_created, id').all(id)) {
    const message = JSON.parse(row.data);
    const own = parts.get(row.id) ?? [];
    const text = own.filter((part) => part.type === 'text').map((part) => part.text).join('\n');
    const ts = message.time?.created ?? row.time_created;
    if (message.role === 'user') { if (!subagent) newTurn(session, ts, text); continue; }

    const turn = subagent
      ? [...session.turns].reverse().find((t) => t.start <= ts) ?? currentTurn(session, ts)
      : currentTurn(session, ts);
    touch(turn, ts);
    touch(turn, message.time?.completed);
    const t = message.tokens ?? {};
    const tokens = usage({
      input: t.input, output: (t.output ?? 0) + (t.reasoning ?? 0),
      cacheRead: t.cache?.read, cacheWrite: t.cache?.write, reasoning: t.reasoning
    });
    // opencode writes cost 0 for subscription models: that is "unknown", not "free".
    turn.calls.push({ id: row.id, ts, model: message.modelID, usage: tokens, cost: message.cost || null, subagent });
    if (message.error?.name === 'MessageAbortedError') turn.interrupted = true;
    if (!subagent) turn.output = text || turn.output;
    for (const part of own.filter((p) => p.type === 'tool')) {
      const state = part.state ?? {};
      const exit = state.metadata?.exit;
      turn.tools.push(tool({
        id: part.callID, name: part.tool, ts: state.time?.start ?? ts, input: state.input,
        durationMs: state.time?.end ? state.time.end - state.time.start : null,
        isError: state.status === 'error' || (typeof exit === 'number' && exit !== 0)
      }));
    }
  }
}
