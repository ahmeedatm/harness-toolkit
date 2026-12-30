// Static harness audit. The five subsystems (instructions, state, verification, scope, lifecycle) come from
// walkinglabs/learn-harness-engineering (MIT). Checks here are re-implemented and verify facts where possible
// (referenced files and scripts exist) rather than only matching keywords.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { readJson } from './util.mjs';

const LECTURES = 'https://walkinglabs.github.io/learn-harness-engineering/en/lectures/';
export const lecture = {
  L01: `${LECTURES}lecture-01-why-capable-agents-still-fail/`,
  L03: `${LECTURES}lecture-03-why-the-repository-must-become-the-system-of-record/`,
  L04: `${LECTURES}lecture-04-why-one-giant-instruction-file-fails/`,
  L05: `${LECTURES}lecture-05-why-long-running-tasks-lose-continuity/`,
  L06: `${LECTURES}lecture-06-why-initialization-needs-its-own-phase/`,
  L07: `${LECTURES}lecture-07-why-agents-overreach-and-under-finish/`,
  L08: `${LECTURES}lecture-08-why-feature-lists-are-harness-primitives/`,
  L09: `${LECTURES}lecture-09-why-agents-declare-victory-too-early/`,
  L11: `${LECTURES}lecture-11-why-observability-belongs-inside-the-harness/`,
  L12: `${LECTURES}lecture-12-why-every-session-must-leave-a-clean-state/`
};

export function audit(root) {
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new Error(`not a directory: ${root}`);
  const read = (file) => { try { return readFileSync(path.join(root, file), 'utf8'); } catch { return ''; } };
  const has = (...files) => files.find((file) => existsSync(path.join(root, file)));

  const instructionFile = has('AGENTS.md', 'CLAUDE.md');
  let instructions = instructionFile ? read(instructionFile) : '';
  // CLAUDE.md is often a one-line "@AGENTS.md" import: follow it.
  for (const [, ref] of instructions.matchAll(/^@([\w./-]+\.md)\s*$/gm)) instructions += `\n${read(ref)}`;

  const pkg = readJson(path.join(root, 'package.json'), null);
  const makefile = read('Makefile');
  const links = [...instructions.matchAll(/\]\((?!https?:|#|mailto:)([^)#\s]+)/g)].map((m) => m[1]);
  const deadLinks = links.filter((link) => !existsSync(path.join(root, link)));
  const deadCommands = [
    ...[...instructions.matchAll(/\b(?:npm|pnpm|yarn|bun) run ([\w:-]+)/g)].filter((m) => pkg && !pkg.scripts?.[m[1]]).map((m) => m[0]),
    ...[...instructions.matchAll(/`make ([\w-]+)/g)].filter((m) => !new RegExp(`^${m[1]}\\s*:`, 'm').test(makefile)).map((m) => `make ${m[1]}`)
  ];
  const lines = instructions.split('\n').length;
  const says = (pattern) => pattern.test(instructions);
  const skillDirs = ['.claude/skills', '.agents/skills', '.opencode/skills', '.omp/skills'].filter((d) => has(d) && readdirSync(path.join(root, d)).length);

  const check = (subsystem, id, pass, message, fix, ref, severity = 'recommended') =>
    ({ subsystem, id, pass: Boolean(pass), message, fix, ref: lecture[ref], severity });

  const checks = [
    check('instructions', 'instructions-file', instructionFile, 'AGENTS.md or CLAUDE.md exists', 'Create AGENTS.md: what the system is, how to verify, hard constraints.', 'L01', 'critical'),
    check('instructions', 'instructions-size', instructionFile && lines <= 200, `Instruction file stays a router (${instructionFile ? lines : 0} lines, max 200)`, 'Move detail to docs/ and link to it.', 'L04'),
    check('instructions', 'links-resolve', instructionFile && !deadLinks.length, 'Linked docs exist', `Fix dead links: ${deadLinks.join(', ')}`, 'L03'),
    check('instructions', 'commands-exist', instructionFile && !deadCommands.length, 'Documented commands exist', `These commands are documented but not defined: ${[...new Set(deadCommands)].join(', ')}`, 'L03', 'critical'),
    check('instructions', 'constraints', says(/\b(must( not)?|never|do not|don't|jamais|ne pas|interdit)\b/i), 'Hard constraints are stated', 'Add explicit MUST / MUST NOT rules.', 'L04'),

    check('verification', 'verify-command', says(/\b((npm|pnpm|yarn|bun)( run)? (test|check|lint|build)|pytest|cargo test|go test|make (test|check)|init\.sh)\b/), 'Verification command is documented', 'Add a Verification section with the exact command that must exit 0.', 'L09', 'critical'),
    check('verification', 'verify-entrypoint', has('init.sh') || /^(check|test)\s*:/m.test(makefile) || pkg?.scripts?.test || pkg?.scripts?.check, 'A one-command verification entrypoint exists', 'Add init.sh, `make check` or an npm "check" script.', 'L06', 'critical'),
    check('verification', 'tests-exist', has('tests', 'test', '__tests__', 'spec', 'src/test'), 'A test directory exists', 'Add at least one end-to-end test the agent can run.', 'L09'),
    check('verification', 'done-definition', says(/definition of done|done when|done only|termin[ée] (quand|lorsque)/i), '"Done" is defined by evidence', 'Add: "A task is done when the verification command passes, not when code is written."', 'L09'),
    check('verification', 'enforced-gate', has('.husky', '.pre-commit-config.yaml', '.github/workflows', '.gitlab-ci.yml') || /"(Stop|PreToolUse|PostToolUse)"/.test(read('.claude/settings.json') + read('.codex/hooks.json')), 'A gate enforces verification (hook or CI)', 'Instructions can be ignored; add a Stop hook, pre-commit or CI that runs the checks.', 'L09'),

    check('state', 'progress', has('progress.md', 'PROGRESS.md', 'claude-progress.md', 'docs/progress.md'), 'A progress file survives sessions', 'Add progress.md: current state, next step, blockers.', 'L05'),
    check('state', 'feature-list', has('feature_list.json', 'features.json', 'FEATURES.md', 'docs/plans'), 'Work items are tracked in the repo', 'Add feature_list.json with id, status and a verification per feature.', 'L08'),
    check('state', 'decisions', has('DECISIONS.md', 'docs/decisions', 'docs/adr'), 'Decisions are recorded', 'Add docs/decisions/ so the why is not lost with the context window.', 'L03'),

    check('scope', 'one-at-a-time', says(/one (feature|task) at a time|wip ?= ?1|une (seule )?(t[âa]che|feature) [àa] la fois/i), 'Work in progress is limited', 'Add: "One feature at a time; finish and verify before the next."', 'L07'),
    check('scope', 'boundaries', says(/scope|out of bounds|do not (modify|touch|edit)|p[ée]rim[èe]tre|ne pas (modifier|toucher)/i), 'Scope boundaries are written', 'State what the agent must not touch.', 'L07'),
    check('scope', 'permissions', has('.claude/settings.json', '.claude/settings.local.json', '.codex/config.toml', 'opencode.json', 'opencode.jsonc', '.omp/config.yml'), 'Project tool permissions are configured', 'Add a project config that scopes permissions.', 'L07'),

    check('lifecycle', 'bootstrap', has('init.sh', 'Makefile', 'scripts/setup.sh') || pkg?.scripts?.setup, 'A fresh session can bootstrap the project', 'Add init.sh that installs and verifies from scratch.', 'L06'),
    check('lifecycle', 'end-of-session', says(/end of session|before (ending|closing)|clock.out|handoff|fin de session/i) || has('session-handoff.md'), 'End-of-session routine is defined', 'Add: update progress, run checks, leave a clean tree.', 'L12'),
    check('lifecycle', 'skills', skillDirs.length, 'Repeated workflows are captured as skills', 'Turn workflows you keep re-explaining into skills (.claude/skills or .agents/skills).', 'L04')
  ];

  // Without an instruction file, checks about its content would only add noise.
  if (!instructionFile) {
    const dependent = ['instructions-size', 'links-resolve', 'commands-exist'];
    checks.splice(0, checks.length, ...checks.filter((c) => !dependent.includes(c.id)));
  }

  const subsystems = {};
  for (const item of checks) {
    const sub = (subsystems[item.subsystem] ??= { passed: 0, total: 0 });
    sub.total += 1;
    sub.passed += Number(item.pass);
  }
  return {
    root: path.resolve(root),
    score: Math.round((checks.filter((c) => c.pass).length / checks.length) * 100),
    criticalFailures: checks.filter((c) => !c.pass && c.severity === 'critical').length,
    subsystems,
    checks
  };
}

export function formatAudit(result) {
  const out = [`Harness audit: ${result.root}`, `Score: ${result.score}/100 · critical failures: ${result.criticalFailures}`];
  for (const [name, sub] of Object.entries(result.subsystems)) {
    out.push('', `${name} ${sub.passed}/${sub.total}`);
    for (const c of result.checks.filter((c) => c.subsystem === name)) {
      out.push(`  ${c.pass ? 'PASS' : c.severity === 'critical' ? 'FAIL' : 'WARN'} ${c.message}`);
      if (!c.pass) out.push(`       → ${c.fix}`, `         ${c.ref}`);
    }
  }
  return out.join('\n');
}
