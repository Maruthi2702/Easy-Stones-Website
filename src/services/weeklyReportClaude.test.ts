import { describe, expect, it, vi } from 'vitest';
import Anthropic from '@anthropic-ai/sdk';
import { MIN_RETRY_MS, createReportWriter } from './weeklyReportClaude.ts';
import { buildPrompt, DEFAULT_WEEKLY_REPORT_MODEL } from '../utils/weeklyReportAi.ts';
import { sampleFacts } from '../utils/weeklyReportFixtures.ts';

const prompt = buildPrompt(sampleFacts());
const serverError = () => Anthropic.APIError.generate(500, { type: 'error' }, 'boom', new Headers());
const badRequest = () => Anthropic.APIError.generate(400, { type: 'error' }, 'bad', new Headers());
const reply = (over: Record<string, unknown> = {}) => ({
  model: 'm-1', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ accomplished: [], plan: [], activities: [], issues: [], ideas: [] }) }],
  usage: { input_tokens: 2000, output_tokens: 300, cache_read_input_tokens: 1500, cache_creation_input_tokens: 0 }, ...over
});
const writerWith = (create: ReturnType<typeof vi.fn>, extra: Record<string, unknown> = {}) =>
  createReportWriter({ apiKey: 'k', client: { beta: { messages: { create } } }, sleep: async () => {}, ...extra })!;

describe('the Weekly Report writer', () => {
  it('does not exist without a key, so the report falls back to the log', () => {
    expect(createReportWriter({ apiKey: '' })).toBeNull();
  });

  it('asks for the five lists with no tools, the week as data, and a cacheable instruction', async () => {
    const create = vi.fn().mockResolvedValue(reply());
    const result = await writerWith(create).write(prompt);
    expect(result).toMatchObject({ ok: true, model: 'm-1', usage: { input: 2000, output: 300, cacheRead: 1500, cacheWrite: 0 } });
    const [params, options] = create.mock.calls[0]!;
    expect(params.model).toBe(DEFAULT_WEEKLY_REPORT_MODEL);
    expect(params.tools).toBeUndefined();
    expect(params.system[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(params.output_config.format.type).toBe('json_schema');
    expect(params.messages[0].content[0].text).toBe(prompt.text);
    expect(options.timeout).toBeLessThanOrEqual(25_000);
  });

  it('retries a server error once while there is time, and says so only if it still fails', async () => {
    const create = vi.fn().mockRejectedValueOnce(serverError()).mockResolvedValueOnce(reply());
    expect((await writerWith(create).write(prompt)).ok).toBe(true);
    expect(create).toHaveBeenCalledTimes(2);
    const dead = vi.fn().mockRejectedValue(serverError());
    expect(await writerWith(dead).write(prompt)).toMatchObject({ ok: false, outcome: 'failed' });
    expect(dead).toHaveBeenCalledTimes(2);
  });

  it('never retries a bad request', async () => {
    const create = vi.fn().mockRejectedValue(badRequest());
    expect(await writerWith(create).write(prompt)).toMatchObject({ ok: false, outcome: 'failed' });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('calls a timeout a timeout, and does not start another attempt with too little time left', async () => {
    let t = 0;
    const create = vi.fn().mockImplementation(async () => { t += 25_000 - MIN_RETRY_MS + 1000; throw new Anthropic.APIConnectionTimeoutError(); });
    const out = await writerWith(create, { now: () => t }).write(prompt);
    expect(out).toMatchObject({ ok: false, outcome: 'timeout' });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('gives up at once when the budget is already spent', async () => {
    const create = vi.fn();
    expect(await writerWith(create, { budgetMs: 0 }).write(prompt)).toMatchObject({ ok: false, outcome: 'timeout' });
    expect(create).not.toHaveBeenCalled();
  });

  it('reports a refusal, a cut-off answer and an answer that isn’t JSON, with what they cost', async () => {
    const refused = await writerWith(vi.fn().mockResolvedValue(reply({ stop_reason: 'refusal' }))).write(prompt);
    expect(refused).toMatchObject({ ok: false, outcome: 'refused', usage: { input: 2000 } });
    expect(await writerWith(vi.fn().mockResolvedValue(reply({ stop_reason: 'max_tokens' }))).write(prompt)).toMatchObject({ ok: false, outcome: 'unreadable' });
    expect(await writerWith(vi.fn().mockResolvedValue(reply({ content: [{ type: 'text', text: 'Sure! Here is your report' }] }))).write(prompt)).toMatchObject({ ok: false, outcome: 'unreadable' });
    expect(await writerWith(vi.fn().mockResolvedValue(reply({ content: [] }))).write(prompt)).toMatchObject({ ok: false, outcome: 'unreadable' });
  });

  it('counts a missing usage block as zero', async () => {
    const out = await writerWith(vi.fn().mockResolvedValue(reply({ usage: {} }))).write(prompt);
    expect(out).toMatchObject({ ok: true, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } });
  });

  it('takes the model from the setting', async () => {
    const create = vi.fn().mockResolvedValue(reply());
    const w = createReportWriter({ apiKey: 'k', model: 'claude-other', client: { beta: { messages: { create } } } })!;
    expect(w.model).toBe('claude-other');
    await w.write(prompt);
    expect(create.mock.calls[0]![0].model).toBe('claude-other');
  });
});
