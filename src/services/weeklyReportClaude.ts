import Anthropic from '@anthropic-ai/sdk';
import { DEFAULT_WEEKLY_REPORT_MODEL, DRAFT_BUDGET_MS, reportInstruction, reportRequest, weeklyReportSchema } from '../utils/weeklyReportAi.ts';
import type { Prompt } from '../utils/weeklyReportAi.ts';

/**
 * The Weekly Report's one Claude call (rules: src/utils/weeklyReportAi.ts; docs/WEEKLY_REPORT_RULES.md). Like visitExtract.ts: the model is
 * given NO tools, the week's log sits in a fenced block it is told is data, the instruction goes first and is marked cacheable, and
 * ANTHROPIC_API_KEY unset = no writer (the report then shows the week's facts under its five headings).
 *
 * The whole job has one budget (`DRAFT_BUDGET_MS`, 25 s): an attempt gets what is left, and a second attempt is made only when a
 * timeout / dropped connection / 429 / 5xx leaves enough of the budget to be worth it. A refusal or a bad request is never retried.
 * WEEKLY_REPORT_MODEL picks the model (default Haiku, which writes a week in well under 20 s).
 */

export type WriterUsage = { input: number; output: number; cacheRead: number; cacheWrite: number };
export type WriterOutcome = 'ok' | 'timeout' | 'refused' | 'unreadable' | 'failed';
export type WriterResult =
  | { ok: true; raw: unknown; usage: WriterUsage; model: string; ms: number }
  | { ok: false; outcome: Exclude<WriterOutcome, 'ok'>; ms: number; usage?: WriterUsage };

export type ReportWriter = { model: string; write: (prompt: Prompt) => Promise<WriterResult> };

/** Not worth starting another attempt with less than this left. */
export const MIN_RETRY_MS = 6_000;
const RETRY_PAUSE_MS = 300;
const MAX_TOKENS = 4_000;

type MessagesClient = { beta: { messages: { create: (params: never, options?: { timeout?: number; signal?: AbortSignal }) => Promise<Anthropic.Beta.BetaMessage> } } };

const isTimeout = (e: unknown) => e instanceof Anthropic.APIConnectionTimeoutError || (e instanceof Error && (e.name === 'AbortError' || e.name === 'TimeoutError'));
function retryable(error: unknown): boolean {
  if (error instanceof Anthropic.APIConnectionError) return true; // includes timeouts
  if (error instanceof Anthropic.APIError) {
    const s = error.status;
    return s === undefined || s === 408 || s === 409 || s === 429 || s >= 500;
  }
  return isTimeout(error);
}

/** null when no key is set. `client`, `now` and `sleep` are for tests. */
export function createReportWriter({
  apiKey = process.env.ANTHROPIC_API_KEY,
  model = process.env.WEEKLY_REPORT_MODEL || DEFAULT_WEEKLY_REPORT_MODEL,
  workspaceId = process.env.ANTHROPIC_WORKSPACE_ID,
  budgetMs = DRAFT_BUDGET_MS,
  client: injected,
  now = Date.now,
  sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
}: { apiKey?: string; model?: string; workspaceId?: string; budgetMs?: number; client?: unknown; now?: () => number; sleep?: (ms: number) => Promise<void> } = {}): ReportWriter | null {
  if (!apiKey && !injected) return null;
  // Made on the first draft, not when the server loads: on a Lambda the SDK is then loaded only when someone asks for one.
  let made = (injected ?? null) as MessagesClient | null;
  const client = () => (made ??= new Anthropic({
    apiKey, maxRetries: 0,
    ...(workspaceId ? { defaultHeaders: { 'anthropic-workspace-id': workspaceId } } : {})
  }) as MessagesClient);

  return {
    model,
    async write(prompt) {
      const started = now();
      const spent = () => now() - started;
      const params = {
        model, max_tokens: MAX_TOKENS,
        output_config: { effort: 'low', format: { type: 'json_schema', schema: weeklyReportSchema() } },
        // The stable part first and cacheable; this week's log last. No tools.
        system: [{ type: 'text', text: reportInstruction(), cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: [{ type: 'text', text: reportRequest(prompt) }] }]
      };
      let response: Anthropic.Beta.BetaMessage | null = null;
      let timedOut = false;
      for (let attempt = 1; attempt <= 2 && !response; attempt++) {
        const left = budgetMs - spent();
        if (left <= 0) return { ok: false, outcome: 'timeout', ms: spent() };
        try {
          response = await client().beta.messages.create(params as never, { timeout: left, signal: AbortSignal.timeout(left) });
        } catch (error) {
          timedOut = isTimeout(error);
          console.error(`[weekly-report] ${model} failed (attempt ${attempt}):`, error instanceof Anthropic.APIError ? `${error.status ?? 'no status'} ${error.name}` : error instanceof Error ? error.name : 'error');
          if (attempt === 2 || !retryable(error) || budgetMs - spent() < MIN_RETRY_MS) return { ok: false, outcome: timedOut ? 'timeout' : 'failed', ms: spent() };
          await sleep(RETRY_PAUSE_MS);
        }
      }
      const u = response!.usage as { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
      const usage: WriterUsage = { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 };
      if (response!.stop_reason === 'refusal') return { ok: false, outcome: 'refused', ms: spent(), usage };
      const block = response!.content.find((b) => b.type === 'text');
      if (!block || block.type !== 'text' || response!.stop_reason === 'max_tokens') return { ok: false, outcome: 'unreadable', ms: spent(), usage };
      let raw: unknown;
      try { raw = JSON.parse(block.text); } catch { return { ok: false, outcome: 'unreadable', ms: spent(), usage }; }
      return { ok: true, raw, usage, model: response!.model, ms: spent() };
    }
  };
}
