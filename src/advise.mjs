import { audit, lecture } from './audit.mjs';
import { duration, metrics } from './metrics.mjs';
import { listSessions, loadSession } from './sessions.mjs';

/** Recurring behaviour in recent sessions, turned into harness changes. */
export function findings(all) {
  const rows = all.filter((m) => m.activity.calls);
  const share = (filter, pool = rows) => ({ hit: pool.filter(filter).length, of: pool.length });
  const out = [];
  const add = (when, problem, change, ref) => { if (when) out.push({ problem, change, ref: lecture[ref] }); };

  const edited = rows.filter((m) => m.activity.edits);
  const unverified = share((m) => m.quality.unverifiedEdits, edited);
  add(unverified.hit / unverified.of >= 0.25,
    `${unverified.hit}/${unverified.of} sessions ended with edits that no check verified`,
    'Define "done" as a passing command in AGENTS.md and enforce it with a Stop hook.', 'L09');

  const failed = share((m) => m.quality.lastVerificationFailed, edited);
  add(failed.hit > 0, `${failed.hit}/${failed.of} sessions ended on a failing check`,
    'Block completion while the verification command fails.', 'L12');

  const errors = rows.reduce((t, m) => t + m.quality.toolErrors, 0);
  const tools = rows.reduce((t, m) => t + m.activity.tools, 0);
  add(tools > 20 && errors / tools > 0.1, `${Math.round((errors / tools) * 100)}% of tool calls fail (${errors}/${tools})`,
    'Find the commands that keep failing and document the correct invocation, or wrap them in scripts.', 'L03');

  const looping = share((m) => m.quality.loops.length >= 2);
  add(looping.hit / looping.of >= 0.25, `${looping.hit}/${looping.of} sessions repeat identical tool calls`,
    'Give faster feedback (targeted test command) and record findings in progress.md.', 'L11');

  const interrupted = share((m) => m.quality.interruptions > 0);
  add(interrupted.hit / interrupted.of >= 0.3, `you interrupted ${interrupted.hit}/${interrupted.of} sessions`,
    'Write down the scope limits you keep having to restate.', 'L07');

  const cached = rows.filter((m) => m.tokens.cacheHitRatio != null);
  const ratio = cached.reduce((t, m) => t + m.tokens.cacheHitRatio, 0) / (cached.length || 1);
  add(cached.length && ratio < 0.5, `average cache hit ratio is ${Math.round(ratio * 100)}%`,
    'Keep the system prompt and instruction files stable; avoid switching model or tools mid-session.', 'L04');

  const long = share((m) => m.time.activeMs > 45 * 60_000);
  add(long.hit / long.of >= 0.3, `${long.hit}/${long.of} sessions exceed ${duration(45 * 60_000)} of active time`,
    'Split the work with a feature list and hand off through files.', 'L08');
  return out;
}

export async function advise(root, { harness, limit = 20 } = {}) {
  const refs = await listSessions({ harness, cwd: root, limit });
  const sessions = [];
  for (const ref of refs) sessions.push(metrics(await loadSession(ref)));
  const report = audit(root);
  const priority = [...report.checks].filter((c) => !c.pass)
    .sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical'));
  return { root: report.root, score: report.score, sessionsAnalyzed: sessions.length, runtime: findings(sessions), static: priority };
}

export function formatAdvice(a) {
  const out = [`Improvements for ${a.root}`, `Static score ${a.score}/100 · ${a.sessionsAnalyzed} recent sessions analyzed`, '', 'Observed in sessions:'];
  if (!a.runtime.length) out.push(a.sessionsAnalyzed ? '  nothing above thresholds' : '  no sessions found for this directory');
  a.runtime.forEach((f, i) => out.push(`  ${i + 1}. ${f.problem}`, `     → ${f.change}`, `       ${f.ref}`));
  out.push('', 'Missing from the repo (first 5):');
  a.static.slice(0, 5).forEach((c, i) => out.push(`  ${i + 1}. ${c.message}${c.severity === 'critical' ? ' [critical]' : ''}`, `     → ${c.fix}`));
  return out.join('\n');
}
