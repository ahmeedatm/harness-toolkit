import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { duration, metrics, money } from './metrics.mjs';
import { listSessions, loadSession } from './sessions.mjs';
import { readJson } from './util.mjs';

/** Headless command per harness. Each one may edit files inside the throwaway workspace. */
export const RUNNERS = {
  claude: (prompt, model) => ['claude', ['-p', prompt, '--permission-mode', 'acceptEdits', '--allowedTools', 'Bash', ...(model ? ['--model', model] : [])]],
  codex: (prompt, model) => ['codex', ['exec', '--sandbox', 'workspace-write', '--skip-git-repo-check', ...(model ? ['--model', model] : []), prompt]],
  opencode: (prompt, model, dir) => ['opencode', ['run', '--auto', '--dir', dir, ...(model ? ['--model', model] : []), prompt]],
  omp: (prompt, model) => ['omp', ['-p', '--auto-approve', ...(model ? ['--model', model] : []), prompt]]
};

export function parseAgent(spec) {
  const [harness, ...model] = spec.split(':');
  if (!RUNNERS[harness]) throw new Error(`unknown harness "${harness}"`);
  return { harness, model: model.join(':') || null };
}

function run(command, args, cwd, timeoutMs, shell = false) {
  return new Promise((resolve) => {
    // PWD too: opencode trusts it over the process cwd and would otherwise work on the caller's repository.
    const child = spawn(command, args, { cwd, shell, env: { ...process.env, PWD: cwd }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const keep = (chunk) => { output = (output + chunk).slice(-4000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    // Kill the whole process group, or grandchildren keep running after a timeout.
    const timer = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ } }, timeoutMs);
    child.on('error', (error) => { clearTimeout(timer); resolve({ code: 127, output: error.message }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? 124, output }); });
  });
}

export function loadTask(dir) {
  const task = readJson(path.join(dir, 'task.json'), null);
  if (!task?.prompt || !task?.verify) throw new Error(`${dir}/task.json needs "prompt" and "verify"`);
  return task;
}

/**
 * Runs the same task per agent × variant × repetition. A variant is a directory of harness files
 * (AGENTS.md, skills, hooks…) copied over the task repo: that is the A/B test of a harness change.
 */
export async function bench(taskDir, { agents, variants = [null], reps = 1, out, log = console.error, runners = RUNNERS }) {
  const task = loadTask(taskDir);
  const results = [];
  for (const spec of agents) {
    const { harness, model } = parseAgent(spec);
    for (const variant of variants) {
      for (let rep = 1; rep <= reps; rep += 1) {
        const workspace = mkdtempSync(path.join(os.tmpdir(), 'htk-bench-'));
        if (existsSync(path.join(taskDir, 'repo'))) cpSync(path.join(taskDir, 'repo'), workspace, { recursive: true });
        if (variant) cpSync(variant, workspace, { recursive: true });
        spawnSync('git', ['init', '-q'], { cwd: workspace });
        const label = variant ? path.basename(path.resolve(variant)) : 'baseline';
        log(`▶ ${spec} · ${label} · run ${rep}/${reps}`);

        const started = Date.now();
        const [command, args] = runners[harness](task.prompt, model, workspace);
        const agent = await run(command, args, workspace, (task.timeoutSec ?? 600) * 1000);
        const elapsedMs = Date.now() - started;
        // The agent must not be able to weaken the check: restore the task's protected files first.
        for (const file of task.protected ?? []) cpSync(path.join(taskDir, 'repo', file), path.join(workspace, file), { recursive: true });
        const check = await run(task.verify, [], workspace, 120_000, true);

        const [ref] = await listSessions({ harness, cwd: workspace, since: started - 1000, limit: 1 });
        const m = ref ? metrics(await loadSession(ref)) : null;
        results.push({
          agent: spec, variant: label, rep, passed: check.code === 0, agentExit: agent.code, elapsedMs, workspace,
          metrics: m, ...(agent.code ? { agentOutput: agent.output } : {}), ...(check.code ? { verifyOutput: check.output } : {})
        });
      }
    }
  }
  const report = { task: path.resolve(taskDir), at: new Date().toISOString(), results, summary: summarize(results) };
  if (out) {
    mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    writeFileSync(out, JSON.stringify(report, null, 2));
  }
  return report;
}

export function summarize(results) {
  const groups = Map.groupBy(results, (r) => `${r.agent}\u0000${r.variant}`);
  const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
  return [...groups.values()].map((rows) => ({
    agent: rows[0].agent,
    variant: rows[0].variant,
    runs: rows.length,
    passRate: mean(rows.map((r) => Number(r.passed))),
    costUSD: mean(rows.map((r) => r.metrics?.cost.usd).filter((v) => v != null)),
    elapsedMs: mean(rows.map((r) => r.elapsedMs)),
    tokens: mean(rows.map((r) => r.metrics?.tokens.total).filter((v) => v != null)),
    toolErrors: mean(rows.map((r) => r.metrics?.quality.toolErrors).filter((v) => v != null))
  }));
}

export function formatSummary(summary) {
  const rows = summary.map((s) => [
    s.agent, s.variant, String(s.runs), `${Math.round(s.passRate * 100)}%`, money(s.costUSD), duration(s.elapsedMs),
    s.tokens == null ? '?' : Math.round(s.tokens).toLocaleString('en-US'), s.toolErrors == null ? '?' : s.toolErrors.toFixed(1)
  ]);
  return [['agent', 'variant', 'runs', 'pass', 'cost', 'time', 'tokens', 'tool errors'], ...rows]
    .map((row) => `| ${row.join(' | ')} |`)
    .flatMap((line, i) => (i ? [line] : [line, `|${'---|'.repeat(8)}`]))
    .join('\n');
}
