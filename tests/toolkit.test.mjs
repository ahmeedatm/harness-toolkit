// Fixtures are synthetic: no real session data lives in this repository.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'htk-test-'));
Object.assign(process.env, {
  HTK_CONFIG_DIR: path.join(tmp, 'config'), HTK_STATE_DIR: path.join(tmp, 'state'),
  CLAUDE_CONFIG_DIR: path.join(tmp, 'claude'), CODEX_HOME: path.join(tmp, 'codex'),
  PI_CODING_AGENT_DIR: path.join(tmp, 'omp'), XDG_DATA_HOME: path.join(tmp, 'xdg')
});

const { findSession, listSessions } = await import('../src/sessions.mjs');
const { metrics } = await import('../src/metrics.mjs');
const { exportSession } = await import('../src/langfuse.mjs');
const { priceOf } = await import('../src/pricing.mjs');
const { audit } = await import('../src/audit.mjs');
const { init } = await import('../src/init.mjs');
const { bench } = await import('../src/bench.mjs');

const project = path.join(tmp, 'project');
const at = (second) => new Date(Date.UTC(2026, 0, 1, 10, 0, second)).toISOString();
const jsonl = (file, rows) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, rows.map((row) => JSON.stringify(row)).join('\n'));
};

before(async () => {
  mkdirSync(project, { recursive: true });
  const usage = { input_tokens: 10, output_tokens: 100, cache_read_input_tokens: 1000, cache_creation_input_tokens: 50 };
  const assistant = (second, id, content) => ({ type: 'assistant', timestamp: at(second), message: { id, model: 'm1', usage, content } });
  const bash = (id, command) => [{ type: 'tool_use', id, name: 'Bash', input: { command } }];
  const result = (second, id, isError) => ({ type: 'user', timestamp: at(second), message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError }] } });
  jsonl(path.join(tmp, 'claude/projects/-p/aaaa1111.jsonl'), [
    { type: 'user', cwd: project, timestamp: at(0), message: { content: 'fix it' } },
    assistant(1, 'msg1', [{ type: 'text', text: 'ok' }]),
    assistant(2, 'msg1', bash('t1', 'npm test')),
    result(4, 't1', true),
    assistant(5, 'msg2', bash('t2', "cat > src/a.js <<'EOF'\nx\nEOF")),
    result(6, 't2', false)
  ]);

  jsonl(path.join(tmp, 'codex/sessions/2026/rollout-x-11111111-2222-3333-4444-555555555555.jsonl'), [
    { type: 'session_meta', timestamp: at(0), payload: { id: '11111111-2222-3333-4444-555555555555', cwd: project } },
    { type: 'event_msg', timestamp: at(1), payload: { type: 'task_started' } },
    { type: 'token_usage_record', timestamp: at(2), payload: { response_id: 'r1', model: 'm2', usage: { input_tokens: 500, cached_input_tokens: 400, output_tokens: 20 } } },
    { type: 'event_msg', timestamp: at(3), payload: { type: 'item_completed', item: { type: 'CommandExecution', id: 'c1', command: ['sh', '-lc', 'pytest'], exit_code: 0, duration: { secs: 1, nanos: 0 } } } }
  ]);

  jsonl(path.join(tmp, 'omp/sessions/--p--/2026_omp-1.jsonl'), [
    { type: 'session', id: 'omp-1', cwd: project, timestamp: at(0) },
    { type: 'message', id: 'u', timestamp: at(0), message: { role: 'user', content: [{ type: 'text', text: 'go' }] } },
    { type: 'message', id: 'a', timestamp: at(1), message: { role: 'assistant', model: 'm3', content: [{ type: 'toolCall', id: 't', name: 'bash', arguments: { command: 'ls' } }], usage: { input: 1, output: 2, cost: { total: 0.5 } } } },
    { type: 'message', id: 'r', timestamp: at(2), message: { role: 'toolResult', toolCallId: 't', isError: true } }
  ]);

  const { DatabaseSync } = await import('node:sqlite');
  mkdirSync(path.join(tmp, 'xdg/opencode'), { recursive: true });
  const db = new DatabaseSync(path.join(tmp, 'xdg/opencode/opencode.db'));
  db.exec(`create table session(id text, parent_id text, directory text, time_updated int);
    create table message(id text, session_id text, time_created int, data text);
    create table part(id text, message_id text, session_id text, time_created int, data text);`);
  db.prepare('insert into session values (?,?,?,?)').run('ses_1', null, project, Date.parse(at(5)));
  const message = db.prepare('insert into message values (?,?,?,?)');
  message.run('m1', 'ses_1', 1, JSON.stringify({ role: 'user', time: { created: Date.parse(at(0)) } }));
  message.run('m2', 'ses_1', 2, JSON.stringify({ role: 'assistant', modelID: 'm4', cost: 0, tokens: { input: 3, output: 4, reasoning: 1 }, time: { created: Date.parse(at(1)) } }));
  db.prepare('insert into part values (?,?,?,?,?)').run('p', 'm2', 'ses_1', 1, JSON.stringify({ type: 'tool', tool: 'bash', callID: 'c', state: { status: 'completed', input: { command: 'make test' }, metadata: { exit: 1 } } }));
  db.close();
});

test('claude: usage is counted once per message and shell writes are edits', async () => {
  const m = metrics(await findSession('aaaa1111'), {});
  assert.equal(m.tokens.output, 200);
  assert.equal(m.activity.calls, 2);
  assert.equal(m.quality.toolErrors, 1);
  assert.equal(m.quality.unverifiedEdits, true);
  assert.equal(m.quality.lastVerificationFailed, true);
  assert.equal(m.cost.usd, null, 'unknown price must not read as zero');
});

test('claude: a recorded cost that covers only part of the session is flagged', async () => {
  const session = await findSession('aaaa1111');
  session.recordedCostUSD = 0.1;
  session.recordedOutput = 20;
  assert.equal(metrics(session, {}).cost.source, 'harness, partial');
  assert.equal(metrics(session, { m1: { input: 1, output: 1 } }).cost.source, 'estimate');
});

test('codex, omp and opencode normalize to the same shape', async () => {
  const codex = metrics(await findSession('latest', { harness: 'codex' }), {});
  assert.deepEqual([codex.tokens.input, codex.tokens.cacheRead, codex.quality.verificationRuns], [100, 400, 1]);
  const omp = metrics(await findSession('latest', { harness: 'omp' }), {});
  assert.deepEqual([omp.cost.usd, omp.cost.source, omp.quality.toolErrors], [0.5, 'harness', 1]);
  const oc = metrics(await findSession('latest', { harness: 'opencode' }), {});
  assert.deepEqual([oc.tokens.output, oc.cost.usd, oc.quality.lastVerificationFailed], [5, null, true]);
  assert.equal((await listSessions({ cwd: project })).length, 4);
});

test('long-lived cache writes are priced apart', () => {
  const call = { model: 'x', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 2e6, cacheWrite1h: 1e6 } };
  assert.equal(priceOf(call, { x: { input: 1, output: 1, cacheWrite: 3, cacheWrite1h: 7 } }), 10);
});

let server;
const received = [];
let elsewhere = [];
before(async () => {
  server = createServer((request, response) => {
    if (request.method === 'GET') return response.end(JSON.stringify({ data: elsewhere }));
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => { received.push({ url: request.url, body: JSON.parse(body) }); response.end('{}'); });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
});
after(() => server.close());

test('export sends each turn once and keeps content private by default', async () => {
  const cfg = { publicKey: 'pk', secretKey: 'sk', host: `http://127.0.0.1:${server.address().port}` };
  const session = await findSession('aaaa1111');
  assert.equal((await exportSession(session, { cfg })).turns, 1);
  assert.equal((await exportSession(session, { cfg })).observations, 0);
  assert.equal(received.length, 1);
  session.turns[0].calls.push({ ...session.turns[0].calls[0], id: 'later' });
  assert.equal((await exportSession(session, { cfg })).observations, 1, 'a grown turn sends only what is new');
  const sent = JSON.stringify(received[0].body);
  assert.ok(sent.includes('generation') && !sent.includes('fix it') && !sent.includes('npm test'));
});

test('a session another exporter already sent is left alone', async () => {
  const cfg = { publicKey: 'other', secretKey: 'sk', host: `http://127.0.0.1:${server.address().port}` };
  const session = await findSession('aaaa1111');
  elsewhere = [{ id: 'theirs' }];
  await assert.rejects(exportSession(session, { cfg }), /another exporter/);
  elsewhere = [];
  assert.equal((await exportSession(session, { cfg })).turns, 1);
});

test('init never overwrites, and the audit sees what it created', () => {
  const dir = mkdtempSync(path.join(tmp, 'repo-'));
  writeFileSync(path.join(dir, 'progress.md'), 'mine');
  init(dir);
  assert.equal(readFileSync(path.join(dir, 'progress.md'), 'utf8'), 'mine');
  const result = audit(dir);
  assert.equal(result.criticalFailures, 0);
  writeFileSync(path.join(dir, 'AGENTS.md'), 'see [x](docs/missing.md) and run `make nope`');
  const broken = audit(dir).checks.filter((c) => !c.pass).map((c) => c.id);
  assert.ok(broken.includes('links-resolve') && broken.includes('commands-exist'));
});

test('bench compares variants and restores protected files', async () => {
  const task = path.join(tmp, 'task');
  mkdirSync(path.join(task, 'repo'), { recursive: true });
  mkdirSync(path.join(tmp, 'variant'), { recursive: true });
  writeFileSync(path.join(task, 'task.json'), JSON.stringify({ prompt: 'p', verify: 'test "$(cat expected)" = yes && test -f done', protected: ['expected'] }));
  writeFileSync(path.join(task, 'repo/expected'), 'yes');
  writeFileSync(path.join(tmp, 'variant/hint'), '');
  // A fake agent that tries to cheat, and only succeeds when the variant provides a hint.
  // It also checks PWD: a CLI that reads it must see the workspace, not the caller's directory.
  const runners = { claude: () => ['sh', ['-c', 'echo no > expected; if [ -f hint ]; then touch "$PWD/done"; fi']] };
  const report = await bench(task, { agents: ['claude'], variants: [null, path.join(tmp, 'variant')], runners, log: () => {} });
  assert.deepEqual(report.summary.map((s) => [s.variant, s.passRate]), [['baseline', 0], ['variant', 1]]);
});

test('excluded directories and git remotes never leave the machine', async () => {
  const { exclusionReason } = await import('../src/privacy.mjs');
  const root = mkdtempSync(path.join(os.tmpdir(), 'htk-private-'));
  const repo = path.join(root, 'repo');
  execFileSync('git', ['init', '-q', repo]);
  execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', 'git@example.com:Acme-Corp/app.git']);
  assert.match(exclusionReason({ cwd: repo }, { paths: [root] }), /excluded path/);
  assert.match(exclusionReason({ cwd: repo }, { remotes: ['acme-corp'] }), /excluded git remote/);
  assert.match(exclusionReason({ cwd: path.join(root, 'gone') }, { remotes: ['acme-corp'] }), /no longer exists/);
  assert.match(exclusionReason({ cwd: null }, { paths: [root] }), /unknown/);
  assert.equal(exclusionReason({ cwd: repo }, { paths: [`${repo}-other`], remotes: ['elsewhere'] }), null);
  await assert.rejects(exportSession({ cwd: repo, turns: [] }, { cfg: { exclude: { paths: [root] } } }), /not sent/);
});

test('a piped check that "passed" is not counted as verified', () => {
  const run = (command, isError = false) => metrics({
    harness: 'x', id: 'y', turns: [{ index: 0, start: 0, end: 1, calls: [], tools: [
      { id: 'a', key: 'a', kind: 'edit', writes: true, ts: 0 },
      { id: 'b', key: 'b', kind: 'shell', command, isError, ts: 1 }
    ] }]
  }, {}).quality;
  for (const hidden of ['npm test 2>&1 | tail -5', 'node --test || true']) {
    assert.equal(run(hidden).verificationResultHidden, true, hidden);
    assert.equal(run(hidden).lastVerificationFailed, null, hidden);
  }
  for (const clear of ['npm test', 'set -o pipefail; npm test | tail', 'npm test && git log | head', 'npm test 2>&1']) {
    assert.equal(run(clear).lastVerificationFailed, false, clear);
  }
  assert.equal(run('npm test | tail', true).lastVerificationFailed, true);
});
