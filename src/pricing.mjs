import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CONFIG_DIR, readJson } from './util.mjs';

// Community price list: https://github.com/BerriAI/litellm. Nothing about you is sent.
const SOURCE = 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';
const downloaded = () => path.join(CONFIG_DIR, 'prices-litellm.json');

/** Per million tokens. pricing.json (yours) overrides the downloaded list. */
export function pricing() {
  return { ...readJson(downloaded(), {}), ...readJson(path.join(CONFIG_DIR, 'pricing.json'), {}) };
}

export function fromLiteLLM(data) {
  const table = {};
  const perMillion = (value) => (value == null ? undefined : value * 1e6);
  for (const [model, p] of Object.entries(data)) {
    if (p.input_cost_per_token == null || p.output_cost_per_token == null) continue;
    table[model] = {
      input: perMillion(p.input_cost_per_token),
      output: perMillion(p.output_cost_per_token),
      cacheRead: perMillion(p.cache_read_input_token_cost),
      cacheWrite: perMillion(p.cache_creation_input_token_cost),
      cacheWrite1h: perMillion(p.cache_creation_input_token_cost_above_1hr)
    };
  }
  return table;
}

export async function updatePrices() {
  const response = await fetch(SOURCE, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`price list: HTTP ${response.status}`);
  const table = fromLiteLLM(await response.json());
  mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileSync(downloaded(), JSON.stringify(table));
  return { count: Object.keys(table).length, file: downloaded() };
}

/** null when the model is not listed: unknown is not free. */
export function priceOf(call, table) {
  const price = table[call.model];
  if (!price) return null;
  const u = call.usage;
  const write = price.cacheWrite ?? price.input;
  const long = u.cacheWrite1h ?? 0;
  return (u.input * price.input + u.output * price.output
    + u.cacheRead * (price.cacheRead ?? price.input)
    + (u.cacheWrite - long) * write
    + long * (price.cacheWrite1h ?? write)) / 1e6;
}
