// The voice assistant's SDK client is made on the first turn, not when the server loads (a Lambda then loads the SDK
// only when someone talks: src/lambda/lazyPackage.ts), and kept for the turns after.
import { describe, expect, it, vi } from 'vitest';

const create = vi.fn();
const ctor = vi.fn();
vi.mock('@anthropic-ai/sdk', () => {
  class APIError extends Error { status = 500; }
  class APIConnectionError extends Error {}
  class Anthropic { static APIError = APIError; static APIConnectionError = APIConnectionError; beta = { messages: { create } }; constructor(o: unknown) { ctor(o); } }
  return { default: Anthropic };
});
const { createVisitExtractor } = await import('./visitExtract.ts');

const types = [{ name: 'drop_off', label: 'Drop-off' }];

describe('the voice assistant SDK client', () => {
  it('is not made when the extractor is, only on the first turn, and once', async () => {
    create.mockResolvedValue({ stop_reason: 'end_turn', content: [{ type: 'tool_use', name: 'fill_visit', input: {} }], usage: { input_tokens: 1, output_tokens: 1 } });
    const extractor = createVisitExtractor({ apiKey: 'k', workspaceId: 'wrkspc_9', sleep: async () => {} })!;
    expect(ctor).not.toHaveBeenCalled();
    await extractor.extract('one', { types, today: '2026-12-21' });
    await extractor.extract('two', { types, today: '2026-12-21' });
    expect(ctor).toHaveBeenCalledTimes(1);
    expect(ctor.mock.calls[0]![0]).toMatchObject({ apiKey: 'k', maxRetries: 0, defaultHeaders: { 'anthropic-workspace-id': 'wrkspc_9' } });
  });

  it('is never made without a key', () => {
    ctor.mockClear();
    expect(createVisitExtractor({ apiKey: '' })).toBeNull();
    expect(ctor).not.toHaveBeenCalled();
  });
});
