import { existsSync } from 'node:fs';
import path from 'node:path';
import { createSession, currentTurn, newTurn, tool, touch, usage } from '../model.mjs';
import { HOME, mtime, ms, readJsonl, textOf, walk } from '../util.mjs';

const root = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude'), 'projects');

export const name = 'claude';

export function list() {
  return walk(root(), (file) => file.endsWith('.jsonl'), 1).map((file) => ({
    harness: name, id: path.basename(file, '.jsonl'), file, mtime: mtime(file)
  }));
}

export function load({ id, file }) {
  const rows = readJsonl(file);
  const session = createSession(name, id, file, rows.find((row) => row.cwd)?.cwd ?? null);
  const calls = new Map();
  const tools = new Map();
  ingest(session, rows, calls, tools, false);

  const subagentDir = path.join(path.dirname(file), id, 'subagents');
  if (existsSync(subagentDir)) {
    for (const sub of walk(subagentDir, (f) => f.endsWith('.jsonl'))) {
      ingest(session, readJsonl(sub), calls, tools, true);
    }
  }
  return session;
}

function turnAt(session, ts) {
  return [...session.turns].reverse().find((turn) => turn.start <= ts) ?? currentTurn(session, ts);
}

function ingest(session, rows, calls, tools, subagent) {
  for (const row of rows) {
    const ts = ms(row.timestamp);
    if (row.type === 'cost-state' && !subagent) {
      session.recordedCostUSD = row.totalCostUSD;
      session.recordedOutput = Object.values(row.modelUsage ?? {}).reduce((total, m) => total + (m.outputTokens ?? 0), 0);
    }
    const content = row.message?.content;

    if (row.type === 'user') {
      const results = Array.isArray(content) ? content.filter((part) => part.type === 'tool_result') : [];
      for (const result of results) {
        const entry = tools.get(result.tool_use_id);
        if (!entry) continue;
        entry.tool.isError = Boolean(result.is_error);
        entry.tool.durationMs = ts - entry.tool.ts;
        touch(entry.turn, ts);
      }
      if (results.length || subagent || row.isMeta || row.isCompactSummary) continue;
      const prompt = textOf(content);
      if (prompt.startsWith('[Request interrupted')) { currentTurn(session, ts).interrupted = true; continue; }
      newTurn(session, ts, prompt);
    }

    if (row.type === 'assistant' && row.message?.model !== '<synthetic>') {
      const turn = subagent ? turnAt(session, ts) : currentTurn(session, ts);
      touch(turn, ts);
      const message = row.message;
      const u = message.usage ?? {};
      // One API response spans several rows that repeat the usage: keep the last one per message id.
      let call = calls.get(message.id);
      if (!call) {
        call = { id: message.id, ts, model: message.model, cost: null, subagent };
        calls.set(message.id, call);
        turn.calls.push(call);
      }
      call.usage = usage({
        input: u.input_tokens, output: u.output_tokens,
        cacheRead: u.cache_read_input_tokens, cacheWrite: u.cache_creation_input_tokens,
        cacheWrite1h: u.cache_creation?.ephemeral_1h_input_tokens,
        reasoning: u.output_tokens_details?.thinking_tokens
      });
      if (!subagent) turn.output = textOf(content) || turn.output;
      for (const part of Array.isArray(content) ? content : []) {
        if (part.type !== 'tool_use' || tools.has(part.id)) continue;
        const entry = tool({ id: part.id, name: part.name, ts, input: part.input });
        tools.set(part.id, { tool: entry, turn });
        turn.tools.push(entry);
      }
    }
  }
}
