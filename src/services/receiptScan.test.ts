import { describe, it, expect, vi, beforeEach } from 'vitest';

// The call to Claude, with the SDK replaced: what matters here is what is sent for one file and for several.
const create = vi.fn();
vi.mock('@anthropic-ai/sdk', () => {
  class APIError extends Error { status = 500; }
  class Anthropic { static APIError = APIError; beta = { messages: { create } }; }
  return { default: Anthropic };
});

const { createReceiptScanner } = await import('./receiptScan.ts');

const categories = [{ name: 'fuel', label: 'Fuel', active: true }];
const answer = (over: Record<string, unknown> = {}) => ({
  stop_reason: 'end_turn', model: 'test', usage: { input_tokens: 10, output_tokens: 5 },
  content: [{ type: 'text', text: JSON.stringify({ isReceipt: true, date: '2026-11-12', merchant: 'Concentra', total: '307.00', subtotal: '', fees: '', tax: '', tip: '', category: 'fuel', ...over }) }]
});
const sent = () => create.mock.calls[0]![0] as { messages: { content: { type: string; text?: string; source?: { media_type?: string } }[] }[]; output_config: { format: { schema: { required: string[] } } } };

beforeEach(() => create.mockReset());

describe('reading with Claude', () => {
  it('sends one file with the one-receipt prompt, as before', async () => {
    create.mockResolvedValue(answer());
    const scanner = createReceiptScanner({ apiKey: 'k', model: 'test' })!;
    const r = await scanner.scan({ data: 'AAAA', mediaType: 'image/webp' }, { categories, today: '2026-11-30' });
    expect(r.ok && r.scan).toMatchObject({ merchant: 'Concentra', totalCents: 30700, onePayment: true });
    const content = sent().messages[0]!.content;
    expect(content.map((b) => b.type)).toEqual(['image', 'text']);
    expect(content[1]!.text).toContain('Read this company credit-card receipt');
    expect(sent().output_config.format.schema.required).not.toContain('onePayment');
  });

  it('sends several files in one call, each labelled, with the one-payment prompt and question', async () => {
    create.mockResolvedValue(answer({ onePayment: true }));
    const scanner = createReceiptScanner({ apiKey: 'k', model: 'test' })!;
    const r = await scanner.scan([
      { data: 'AAAA', mediaType: 'image/webp' }, { data: 'BBBB', mediaType: 'application/pdf' }, { url: 'https://cdn.test/CardReceipts/x.jpg', pdf: false }
    ], { categories, today: '2026-11-30' });
    expect(r.ok).toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
    const content = sent().messages[0]!.content;
    expect(content.map((b) => b.type)).toEqual(['text', 'image', 'text', 'document', 'text', 'image', 'text']);
    expect(content.filter((b) => b.type === 'text').map((b) => b.text).slice(0, 3)).toEqual(['File 1 of 3:', 'File 2 of 3:', 'File 3 of 3:']);
    expect(content.at(-1)!.text).toContain('Read these 3 files together');
    expect(sent().output_config.format.schema.required).toContain('onePayment');
  });

  it('says when the files look like different payments', async () => {
    create.mockResolvedValue(answer({ onePayment: false }));
    const scanner = createReceiptScanner({ apiKey: 'k', model: 'test' })!;
    const r = await scanner.scan([{ data: 'A', mediaType: 'image/webp' }, { data: 'B', mediaType: 'image/webp' }], { categories, today: '2026-11-30' });
    expect(r.ok && r.scan.onePayment).toBe(false);
  });

  it('is off without a key', () => {
    expect(createReceiptScanner({ apiKey: '' })).toBeNull();
  });
});
