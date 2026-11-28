/**
 * Phase 0 of the voice assistant: can Claude pull a visit out of what a rep says, reliably and fast? No database,
 * nothing saved, no real customer data — the sentences below are invented.
 *
 *   ANTHROPIC_API_KEY=… node scripts/voice-extract-test.ts [--models claude-haiku-5-5,claude-sonnet-5-5,claude-opus-5-5] [--json out.json]
 *
 * Runs every sentence through each model, checks the answer against what a person would expect (the customer,
 * the visit type when it is clear, the days, and — most important — that nothing was made up: an outcome, a
 * follow-up or a type nobody said stays blank), and prints a score, the time per sentence and the cost.
 * Visit types are the starting list (Admin → Visit Types may differ).
 */
import fs from 'node:fs';
import { createVisitExtractor } from '../src/services/visitExtract.ts';
import { TYPES, today, cases, score, MADE_UP } from './voiceTestCases.ts';

// $ per million tokens (input, output), from Anthropic's price list, 2026-11.
const PRICES: Record<string, [number, number]> = {
  'claude-haiku-5-5': [0.10, 0.50],
  'claude-sonnet-5-5': [2, 10],
  'claude-opus-5-5': [4, 20]
};

const args = process.argv.slice(2);
const modelsArg = args[args.indexOf('--models') + 1];
const models = args.includes('--models') && modelsArg ? modelsArg.split(',') : ['claude-haiku-5-5', 'claude-sonnet-5-5'];
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : '';
if (!process.env.ANTHROPIC_API_KEY) { console.error('Set ANTHROPIC_API_KEY first.'); process.exit(1); }

const report: Record<string, unknown>[] = [];
for (const model of models) {
  const extractor = createVisitExtractor({ model });
  if (!extractor) { console.error('No API key.'); process.exit(1); }
  const [pi, po] = PRICES[model] || [0, 0];
  let passed = 0, total = 0, madeUp = 0, failedCalls = 0, input = 0, output = 0;
  const times: number[] = [];
  const bad: string[] = [];
  console.log(`\n=== ${model} (today ${today}) ===`);
  for (const c of cases) {
    const r = await extractor.extract(c.say, { types: TYPES, today });
    if (!r.ok) { failedCalls += 1; bad.push(`  ✗ "${c.say}" → ${r.reason}`); continue; }
    times.push(r.ms); input += r.usage.input; output += r.usage.output;
    const checks = score(r.visit, c.expect);
    const failures = checks.filter((k) => !k.ok);
    passed += checks.length - failures.length; total += checks.length;
    madeUp += failures.filter((k) => MADE_UP.has(k.name)).length;
    if (failures.length) bad.push(`  ✗ "${c.say}"\n${failures.map((k) => `      - ${k.detail}`).join('\n')}`);
    report.push({ model, say: c.say, answer: r.visit, failures: failures.map((k) => k.detail), ms: r.ms });
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)] ?? 0;
  const p90 = times[Math.floor(times.length * 0.9)] ?? 0;
  const cost = (input * pi + output * po) / 1_000_000;
  console.log(bad.join('\n') || '  all checks passed');
  console.log(`\n  ${passed}/${total} checks (${total ? Math.round((passed / total) * 100) : 0}%) · wrong outcome / follow-up / type: ${madeUp} · failed calls: ${failedCalls}`);
  console.log(`  time per sentence: median ${median} ms, slowest 10% over ${p90} ms`);
  console.log(`  cost: $${cost.toFixed(4)} for ${cases.length} sentences = about $${((cost / cases.length) * 100).toFixed(2)} per 100 visits (${input} in / ${output} out tokens)`);
}
if (jsonOut) { fs.writeFileSync(jsonOut, JSON.stringify(report, null, 2)); console.log(`\nFull answers written to ${jsonOut}`); }
