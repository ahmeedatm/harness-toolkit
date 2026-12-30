import { priceOf, pricing } from './pricing.mjs';

const IDLE_MS = 5 * 60_000;
export const VERIFY = /\b((npm|pnpm|yarn|bun)( run)? (test|check|lint|build|typecheck|type-check)|node --test|pytest|cargo (test|check|clippy|build)|go (test|vet|build)|make (test|check|lint|e2e)|just (test|check|lint)|tsc|vitest|jest|playwright test|ruff|mypy|mix test|mvn (test|verify)|gradlew? (test|check)|dotnet (test|build)|init\.sh)\b/;

// `npm test | tail` exits with tail's status, `npm test || true` always with 0: a success proves nothing.
function hidesResult(command) {
  if (/pipefail/.test(command)) return false;
  const match = VERIFY.exec(command);
  const rest = command.slice(match.index + match[0].length).split(/&&|;|\n/)[0];
  return /(^|[^|])\|(?!\|)|\|\|\s*(true|echo|:)/.test(rest);
}

/**
 * Prefer what the harness recorded, but only when it covers the whole transcript: Claude Code restarts its
 * counter when a session is resumed. Otherwise estimate from the price table, and say which it is.
 */
function costOf(session, calls, tokens, table) {
  const recorded = session.recordedCostUSD;
  const complete = recorded != null && session.recordedOutput >= tokens.output * 0.9;
  if (complete) return { usd: recorded, source: 'harness', unpricedCalls: 0 };
  const costs = calls.map((call) => call.cost ?? priceOf(call, table));
  const unpricedCalls = costs.filter((cost) => cost == null).length;
  if (calls.length && !unpricedCalls) {
    const usd = costs.reduce((a, b) => a + b, 0);
    return { usd, source: calls.every((call) => call.cost != null) ? 'harness' : 'estimate', unpricedCalls };
  }
  // A partial total would read as a total: report it only when it is the harness's own lower bound.
  return { usd: recorded, source: recorded == null ? null : 'harness, partial', unpricedCalls };
}

export function metrics(session, table = pricing()) {
  const turns = session.turns.filter((turn) => turn.calls.length || turn.tools.length || turn.prompt);
  const calls = turns.flatMap((turn) => turn.calls);
  const tools = turns.flatMap((turn) => turn.tools).sort((a, b) => a.ts - b.ts);
  const sum = (items, value) => items.reduce((total, item) => total + (value(item) || 0), 0);
  const tokens = Object.fromEntries(['input', 'output', 'cacheRead', 'cacheWrite', 'reasoning']
    .map((key) => [key, sum(calls, (call) => call.usage[key])]));

  const stamps = [...turns.map((t) => t.start), ...turns.map((t) => t.end), ...calls.map((c) => c.ts),
    ...tools.map((t) => t.ts), ...tools.map((t) => t.ts + (t.durationMs ?? 0))]
    .filter(Number.isFinite).sort((a, b) => a - b);
  const activeMs = stamps.slice(1).reduce((total, ts, i) => total + Math.min(ts - stamps[i], IDLE_MS), 0);

  const cost = costOf(session, calls, tokens, table);

  const repeats = new Map();
  for (const entry of tools) repeats.set(entry.key, (repeats.get(entry.key) ?? 0) + 1);
  const loops = [...repeats].filter(([, count]) => count >= 3).map(([key, count]) => ({ call: key.slice(0, 120), count }));

  const checks = tools.filter((entry) => entry.kind === 'shell' && VERIFY.test(entry.command));
  const lastEdit = tools.findLastIndex((entry) => entry.writes && !entry.isError);
  const lastCheck = tools.findLastIndex((entry) => checks.includes(entry));
  const last = checks.at(-1);
  const resultHidden = Boolean(last && !last.isError && hidesResult(last.command));
  const promptTokens = tokens.input + tokens.cacheRead + tokens.cacheWrite;
  const errors = tools.filter((entry) => entry.isError).length;

  return {
    harness: session.harness,
    session: session.id,
    cwd: session.cwd,
    models: [...new Set(calls.map((call) => call.model).filter(Boolean))],
    startedAt: stamps.length ? new Date(stamps[0]).toISOString() : null,
    cost,
    time: {
      wallMs: stamps.length ? stamps.at(-1) - stamps[0] : 0,
      activeMs,
      toolMs: sum(tools, (entry) => entry.durationMs)
    },
    tokens: { ...tokens, total: promptTokens + tokens.output, cacheHitRatio: promptTokens ? tokens.cacheRead / promptTokens : null },
    activity: {
      turns: turns.length, calls: calls.length, subagentCalls: calls.filter((c) => c.subagent).length,
      tools: tools.length, edits: tools.filter((t) => t.writes).length
    },
    quality: {
      toolErrors: errors,
      toolErrorRate: tools.length ? errors / tools.length : 0,
      interruptions: turns.filter((turn) => turn.interrupted).length,
      loops,
      verificationRuns: checks.length,
      lastVerificationFailed: last && !resultHidden ? last.isError : null,
      verificationResultHidden: resultHidden,
      unverifiedEdits: lastEdit >= 0 && lastEdit > lastCheck
    }
  };
}

const n = (value) => value.toLocaleString('en-US');
const pct = (value) => (value == null ? 'n/a' : `${Math.round(value * 100)}%`);
export const duration = (value) => (value < 60_000 ? `${(value / 1000).toFixed(1)}s` : `${Math.floor(value / 60_000)}m${String(Math.round((value % 60_000) / 1000)).padStart(2, '0')}s`);
export const money = (value) => (value == null ? 'unknown' : `$${value.toFixed(4)}`);

export function formatMetrics(m) {
  const q = m.quality;
  return [
    `${m.harness} session ${m.session}`,
    `cwd       ${m.cwd ?? '?'}`,
    `models    ${m.models.join(', ') || '?'}`,
    `cost      ${money(m.cost.usd)}${m.cost.source ? ` (${m.cost.source})` : ''}${m.cost.unpricedCalls ? `, ${m.cost.unpricedCalls} calls unpriced (htk prices may allow an estimate)` : ''}`,
    `time      active ${duration(m.time.activeMs)} · wall ${duration(m.time.wallMs)} · tools ${duration(m.time.toolMs)}`,
    `tokens    in ${n(m.tokens.input)} · out ${n(m.tokens.output)} · cache read ${n(m.tokens.cacheRead)} · write ${n(m.tokens.cacheWrite)} · cache hit ${pct(m.tokens.cacheHitRatio)}`,
    `activity  ${m.activity.turns} turns · ${m.activity.calls} model calls (${m.activity.subagentCalls} sub) · ${m.activity.tools} tool calls · ${m.activity.edits} edits`,
    `quality   ${q.toolErrors} tool errors (${pct(q.toolErrorRate)}) · ${q.interruptions} interruptions · ${q.loops.length} repeated calls`,
    `verify    ${q.verificationRuns} runs${q.lastVerificationFailed ? ' · LAST ONE FAILED' : ''}${q.verificationResultHidden ? ' · LAST RESULT HIDDEN BY A PIPE OR ||' : ''}${q.unverifiedEdits ? ' · EDITS NOT VERIFIED' : ''}`
  ].join('\n');
}
