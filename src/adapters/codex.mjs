import path from 'node:path';
import { createSession, currentTurn, newTurn, tool, touch, usage } from '../model.mjs';
import { HOME, mtime, ms, readJsonl, textOf, walk } from '../util.mjs';

const root = () => process.env.CODEX_HOME || path.join(HOME, '.codex');

export const name = 'codex';

export function list() {
  return ['sessions', 'archived_sessions'].flatMap((dir) =>
    walk(path.join(root(), dir), (file) => file.endsWith('.jsonl')).map((file) => ({
      harness: name,
      id: path.basename(file, '.jsonl').match(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)?.[0] ?? path.basename(file, '.jsonl'),
      file,
      mtime: mtime(file)
    }))
  );
}

export function load({ id, file }) {
  const rows = readJsonl(file);
  const meta = rows.find((row) => row.type === 'session_meta')?.payload ?? {};
  const session = createSession(name, meta.id ?? id, file, meta.cwd ?? null);
  const hasRecords = rows.some((row) => row.type === 'token_usage_record');
  const hasItems = rows.some((row) => row.payload?.type === 'item_completed' && /Execution|FileChange|ToolCall/.test(row.payload.item.type));
  const seen = new Set();
  let model = null;

  const addCall = (callId, ts, modelName, u) => {
    if (seen.has(callId)) return;
    seen.add(callId);
    const turn = currentTurn(session, ts);
    const cached = u.cached_input_tokens ?? 0;
    const written = u.cache_write_input_tokens ?? 0;
    turn.calls.push({
      id: callId, ts, model: modelName, cost: null, subagent: false,
      usage: usage({
        input: (u.input_tokens ?? 0) - cached - written, output: u.output_tokens,
        cacheRead: cached, cacheWrite: written, reasoning: u.reasoning_output_tokens
      })
    });
    touch(turn, ts);
  };

  rows.forEach((row, index) => {
    const ts = ms(row.timestamp);
    const p = row.payload ?? {};
    if (row.type === 'turn_context') model = p.model ?? model;
    if (p.type === 'task_started') newTurn(session, ts);
    if (p.type === 'task_complete') {
      const turn = currentTurn(session, ts);
      turn.output = p.last_agent_message ?? turn.output;
      touch(turn, ts);
    }
    if (p.type === 'turn_aborted') currentTurn(session, ts).interrupted = true;
    if (row.type === 'token_usage_record') addCall(p.response_id ?? `row-${index}`, ts, p.model ?? model, p.usage ?? {});
    if (!hasRecords && p.type === 'token_count' && p.info?.last_token_usage) {
      addCall(`total-${p.info.total_token_usage?.total_tokens}`, ts, model, p.info.last_token_usage);
    }

    if (p.type === 'item_completed') {
      const item = p.item;
      const turn = currentTurn(session, ts);
      touch(turn, ts);
      if (item.type === 'UserMessage' && !turn.prompt) turn.prompt = textOf(item.content);
      const duration = item.duration ? item.duration.secs * 1000 + item.duration.nanos / 1e6 : null;
      const base = { id: item.id, ts: p.started_at_ms ?? ts, durationMs: duration };
      if (item.type === 'CommandExecution') {
        const command = Array.isArray(item.command) ? item.command.at(-1) : item.command;
        turn.tools.push(tool({ ...base, name: 'shell', command, input: { command }, isError: item.exit_code !== 0 }));
      } else if (item.type === 'FileChange') {
        turn.tools.push(tool({ ...base, name: 'apply_patch', input: item.changes, isError: item.status === 'failed' }));
      } else if (item.type === 'McpToolCall') {
        turn.tools.push(tool({ ...base, name: `${item.server}.${item.tool}`, input: item.arguments, isError: item.status === 'failed' }));
      }
    }

    if (!hasItems && (p.type === 'function_call' || p.type === 'custom_tool_call')) {
      let input = p.arguments ?? p.input;
      try { input = JSON.parse(input); } catch { /* free-form tool input */ }
      currentTurn(session, ts).tools.push(tool({ id: p.call_id, name: p.name, ts, input }));
    }
  });
  return session;
}
