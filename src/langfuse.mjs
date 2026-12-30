import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { priceOf, pricing } from './pricing.mjs';
import { CONFIG_DIR, STATE_DIR, readJson } from './util.mjs';

export function config() {
  const file = readJson(path.join(CONFIG_DIR, 'config.json'), {});
  const env = process.env;
  return {
    publicKey: env.LANGFUSE_PUBLIC_KEY ?? file.publicKey,
    secretKey: env.LANGFUSE_SECRET_KEY ?? file.secretKey,
    host: (env.LANGFUSE_HOST ?? env.LANGFUSE_BASE_URL ?? file.host ?? 'https://cloud.langfuse.com').replace(/\/$/, ''),
    captureContent: env.HTK_CAPTURE_CONTENT ? env.HTK_CAPTURE_CONTENT === '1' : Boolean(file.captureContent),
    autoExport: env.HTK_AUTO_EXPORT ? env.HTK_AUTO_EXPORT === '1' : Boolean(file.autoExport)
  };
}

const hex = (seed, length) => createHash('sha256').update(seed).digest('hex').slice(0, length);
export const traceId = (session, turn) => hex(`${session.harness}:${session.id}:${turn.index}`, 32);
const nanos = (ts) => `${BigInt(Math.round(ts))}000000`;

function attributes(object) {
  return Object.entries(object).filter(([, value]) => value != null && value !== '').map(([key, value]) => ({
    key,
    value: Array.isArray(value)
      ? { arrayValue: { values: value.map((item) => ({ stringValue: String(item) })) } }
      : { stringValue: typeof value === 'string' ? value : JSON.stringify(value) }
  }));
}

/** One trace per user turn; the harness session id groups them. */
export function toOtlp(session, turns, { captureContent = false, table = pricing() } = {}) {
  const content = (value) => (captureContent && value ? value.slice(0, 20_000) : null);
  const spans = turns.flatMap((turn) => {
    const trace = traceId(session, turn);
    const rootId = hex(`${trace}:root`, 16);
    const shared = {
      'langfuse.session.id': session.id,
      'langfuse.trace.name': `${session.harness} turn ${turn.index + 1}`,
      'langfuse.trace.tags': [session.harness, ...(session.cwd ? [path.basename(session.cwd)] : [])]
    };
    const span = (id, name, start, end, extra, parent = rootId, failed = false) => ({
      traceId: trace, spanId: id, ...(parent ? { parentSpanId: parent } : {}), name, kind: 1,
      startTimeUnixNano: nanos(start), endTimeUnixNano: nanos(Math.max(start, end)),
      attributes: attributes({ ...shared, ...extra }),
      ...(failed ? { status: { code: 2 } } : {})
    });

    let previous = turn.start;
    const generations = turn.calls.map((call) => {
      const u = call.usage;
      const cost = call.cost ?? priceOf(call, table);
      const start = previous;
      previous = call.ts;
      return span(hex(`${trace}:${call.id}`, 16), call.model ?? 'model', start, call.ts, {
        'langfuse.observation.type': 'generation',
        'langfuse.observation.model.name': call.model,
        'langfuse.observation.usage_details': {
          input: u.input, output: u.output, cache_read_input_tokens: u.cacheRead,
          cache_creation_input_tokens: u.cacheWrite,
          total: u.input + u.output + u.cacheRead + u.cacheWrite
        },
        'langfuse.observation.cost_details': cost == null ? null : { total: cost },
        'langfuse.observation.metadata.subagent': call.subagent ? 'true' : null
      });
    });
    const toolSpans = turn.tools.map((entry) => span(hex(`${trace}:${entry.id}`, 16), entry.name, entry.ts, entry.ts + (entry.durationMs ?? 0), {
      'langfuse.observation.type': 'tool',
      'langfuse.observation.input': content(entry.command),
      'langfuse.observation.level': entry.isError ? 'ERROR' : null
    }, rootId, entry.isError));

    return [span(rootId, `${session.harness} turn`, turn.start, turn.end, {
      'langfuse.observation.type': 'agent',
      'langfuse.observation.input': content(turn.prompt),
      'langfuse.observation.output': content(turn.output),
      'langfuse.observation.metadata.cwd': session.cwd,
      'langfuse.observation.metadata.interrupted': turn.interrupted ? 'true' : null
    }, null), ...generations, ...toolSpans];
  });

  return {
    resourceSpans: [{
      resource: { attributes: attributes({ 'service.name': 'harness-toolkit' }) },
      scopeSpans: [{ scope: { name: 'harness-toolkit' }, spans }]
    }]
  };
}

async function post(cfg, endpoint, body, headers = {}) {
  if (!cfg.publicKey || !cfg.secretKey) {
    throw new Error('Langfuse is not configured: set LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY, LANGFUSE_HOST (see README)');
  }
  const response = await fetch(`${cfg.host}${endpoint}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Basic ${Buffer.from(`${cfg.publicKey}:${cfg.secretKey}`).toString('base64')}`,
      ...headers
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000)
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Langfuse ${response.status} on ${endpoint}: ${text.slice(0, 300)}`);
  return text;
}

// One file per destination and session: a new Langfuse project gets the full history again.
const stateFile = (session, cfg) => path.join(STATE_DIR, `${session.harness}-${session.id}-${hex(`${cfg.host}|${cfg.publicKey}`, 8)}.json`);

/**
 * Sends only observations not sent yet, so a hook can call this after every turn. Langfuse does not
 * deduplicate re-sent spans (checked against 4.107): sending one twice counts its cost twice.
 */
export async function exportSession(session, { force = false, cfg = config() } = {}) {
  const file = stateFile(session, cfg);
  const sent = new Set(force ? [] : readJson(file, { spans: [] }).spans);
  const payload = toOtlp(session, session.turns.filter((turn) => turn.calls.length), cfg);
  const scope = payload.resourceSpans[0].scopeSpans[0];
  scope.spans = scope.spans.filter((span) => !sent.has(span.spanId));
  if (scope.spans.length) {
    await post(cfg, '/api/public/otel/v1/traces', payload, { 'x-langfuse-ingestion-version': '4' });
    for (const span of scope.spans) sent.add(span.spanId);
    mkdirSync(STATE_DIR, { recursive: true });
    writeFileSync(file, JSON.stringify({ spans: [...sent] }));
  }
  return { turns: new Set(scope.spans.map((span) => span.traceId)).size, observations: scope.spans.length, host: cfg.host };
}

/** Scores attach to a turn's trace (default: the last one). The id makes re-scoring overwrite. */
export async function pushScore(session, { name, value, comment, turn }, cfg = config()) {
  const target = turn == null
    ? session.turns.filter((t) => t.calls.length).at(-1)
    : session.turns[turn];
  if (!target) throw new Error('no such turn');
  const id = hex(`${traceId(session, target)}:${name}`, 32);
  await post(cfg, '/api/public/scores', {
    id, name, value, traceId: traceId(session, target), dataType: 'NUMERIC', ...(comment ? { comment } : {})
  });
}

export function signalScores(m) {
  const q = m.quality;
  return [
    { name: 'htk.tool_error_rate', value: q.toolErrorRate },
    { name: 'htk.repeated_calls', value: q.loops.length },
    { name: 'htk.verified', value: m.activity.edits ? Number(!q.unverifiedEdits && !q.lastVerificationFailed) : null }
  ].filter((score) => score.value != null);
}
