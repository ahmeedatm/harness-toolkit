import { parseArgs } from 'node:util';
import { advise, formatAdvice } from './advise.mjs';
import { audit, formatAudit } from './audit.mjs';
import { bench, formatSummary } from './bench.mjs';
import { init } from './init.mjs';
import { config, exportSession, pushScore, signalScores } from './langfuse.mjs';
import { formatMetrics, metrics, money } from './metrics.mjs';
import { updatePrices } from './pricing.mjs';
import { findSession, listSessions, loadSession } from './sessions.mjs';

const HELP = `htk — harness-engineering toolbox

  htk sessions [--harness H] [--cwd DIR] [--limit 10]     recent sessions with cost/time/quality
  htk report [SESSION] [--harness H] [--cwd DIR]          one session in detail (default: latest)
  htk export [SESSION] [--scores] [--force]               send what is new to Langfuse
                                                          (--force resends all: duplicates in the same project)
  htk score SESSION --name N --value 0..1 [--comment C] [--turn I]
  htk audit [DIR] [--min-score 0]                         static harness audit
  htk advise [DIR] [--harness H] [--limit 20]             what to improve, from repo + sessions
  htk prices                                              download public model prices (for estimates)
  htk init [DIR]                                          add missing harness files (never overwrites)
  htk bench TASK_DIR --agent claude[:model] [--agent codex] [--variant DIR] [--reps N] [--out FILE]

SESSION is "latest", an id prefix or a transcript path. H is claude, codex, opencode or omp.
"latest" is the newest session of ANY directory: pass --cwd (exact directory, not its subfolders) or an id.
--scores sends htk.tool_error_rate, htk.repeated_calls and, when there are edits and a readable result, htk.verified.
Add --json to any read command. Exit codes: 0 ok, 1 audit below --min-score, 2 error.`;

const OPTIONS = {
  harness: { type: 'string' }, cwd: { type: 'string' }, limit: { type: 'string' }, json: { type: 'boolean' },
  force: { type: 'boolean' }, scores: { type: 'boolean' }, name: { type: 'string' }, value: { type: 'string' },
  comment: { type: 'string' }, turn: { type: 'string' }, 'min-score': { type: 'string' },
  agent: { type: 'string', multiple: true }, variant: { type: 'string', multiple: true },
  reps: { type: 'string' }, out: { type: 'string' }, help: { type: 'boolean', short: 'h' }
};

export async function main(argv) {
  const { values: flags, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  const [command, target] = positionals;
  const print = (data, format) => console.log(flags.json ? JSON.stringify(data, null, 2) : format(data));
  const session = () => findSession(target, { harness: flags.harness, cwd: flags.cwd });

  if (flags.help || !command) { console.log(HELP); return 0; }

  switch (command) {
    case 'sessions': {
      const refs = await listSessions({ harness: flags.harness, cwd: flags.cwd, limit: Number(flags.limit ?? 10) });
      const rows = [];
      for (const ref of refs) rows.push(metrics(await loadSession(ref)));
      print(rows, (all) => all.map((m) => [
        m.harness.padEnd(8), m.session.slice(0, 13).padEnd(13), (m.startedAt ?? '').slice(0, 16).padEnd(16),
        money(m.cost.usd).padStart(9), `${Math.round(m.time.activeMs / 60_000)}m`.padStart(5),
        `${m.quality.toolErrors} err`.padStart(7), m.quality.unverifiedEdits ? 'unverified' : '', m.cwd ?? ''
      ].join('  ')).join('\n') || 'no session found');
      return 0;
    }
    case 'report':
      print(metrics(await session()), formatMetrics);
      return 0;
    case 'export': {
      const s = await session();
      const result = await exportSession(s, { force: flags.force });
      if (flags.scores) for (const score of signalScores(metrics(s))) await pushScore(s, score);
      print({ session: s.id, ...result }, (r) => `${r.observations} new observation(s) in ${r.turns} turn(s) of ${r.session} sent to ${r.host}${config().captureContent ? '' : ' (no prompt/output content)'}`);
      return 0;
    }
    case 'score': {
      const value = Number(flags.value);
      if (!flags.name || flags.value === undefined || !Number.isFinite(value)) throw new Error('score needs --name and a numeric --value');
      await pushScore(await session(), { name: flags.name, value, comment: flags.comment, turn: flags.turn === undefined ? null : Number(flags.turn) });
      console.log(`score ${flags.name}=${value} sent`);
      return 0;
    }
    case 'audit': {
      const result = audit(target ?? '.');
      print(result, formatAudit);
      return result.score < Number(flags['min-score'] ?? 0) ? 1 : 0;
    }
    case 'advise':
      print(await advise(target ?? '.', { harness: flags.harness, limit: Number(flags.limit ?? 20) }), formatAdvice);
      return 0;
    case 'prices': {
      const { count, file } = await updatePrices();
      console.log(`${count} model prices saved to ${file}`);
      return 0;
    }
    case 'init':
      print(init(target ?? '.'), (rows) => rows.map((r) => `${r.status.padEnd(14)} ${r.file}`).join('\n'));
      return 0;
    case 'bench': {
      if (!target || !flags.agent) throw new Error('bench needs TASK_DIR and at least one --agent');
      const variants = flags.variant ? [null, ...flags.variant] : [null];
      const report = await bench(target, { agents: flags.agent, variants, reps: Number(flags.reps ?? 1), out: flags.out });
      print(report, (r) => formatSummary(r.summary));
      return 0;
    }
    default:
      console.error(`htk: unknown command "${command}"\n\n${HELP}`);
      return 2;
  }
}
