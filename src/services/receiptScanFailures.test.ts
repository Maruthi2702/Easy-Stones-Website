// Reading a receipt: every way the answer can fail is a plain "couldn't read", never an exception; the model fallbacks and the
// workspace header are set only where they apply; a stored file is sent by its address and a PDF as a document.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const create = vi.fn();
const ctor = vi.fn();
vi.mock('@anthropic-ai/sdk', () => {
  class APIError extends Error { status = 529; }
  class Anthropic { static APIError = APIError; beta = { messages: { create } }; constructor(o: unknown) { ctor(o); } }
  return { default: Anthropic };
});
const { createReceiptScanner, DEFAULT_RECEIPT_MODEL } = await import('./receiptScan.ts');
const Sdk = (await import('@anthropic-ai/sdk')).default as unknown as { APIError: new (m: string) => Error };

const categories = [{ name: 'fuel', label: 'Fuel', active: true }];
const opts = { categories, today: '2026-11-30' };
const png = { data: 'AAAA', mediaType: 'image/png' as const };
const good = (extra: Record<string, unknown> = {}) => ({
  stop_reason: 'end_turn', model: 'm', usage: { input_tokens: 1, output_tokens: 2 },
  content: [{ type: 'text', text: JSON.stringify({ isReceipt: true, date: '2026-11-12', merchant: 'Shell', total: '10.00', subtotal: '', fees: '', tax: '', tip: '', category: 'fuel' }) }], ...extra
});
const scanner = (o: Record<string, unknown> = {}) => createReceiptScanner({ apiKey: 'k', model: 'test', workspaceId: '', ...o })!;

beforeEach(() => { create.mockReset(); ctor.mockReset(); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

describe('a read that does not work', () => {
  it('a refusal is "refused"', async () => {
    create.mockResolvedValue(good({ stop_reason: 'refusal' }));
    expect(await scanner().scan(png, opts)).toMatchObject({ ok: false, reason: 'refused' });
  });
  it('no text, or an answer cut off at the token limit, is "unreadable"', async () => {
    create.mockResolvedValue(good({ content: [] }));
    expect(await scanner().scan(png, opts)).toMatchObject({ ok: false, reason: 'unreadable' });
    create.mockResolvedValue(good({ stop_reason: 'max_tokens' }));
    expect(await scanner().scan(png, opts)).toMatchObject({ ok: false, reason: 'unreadable' });
  });
  it('text that is not JSON is "unreadable"', async () => {
    create.mockResolvedValue(good({ content: [{ type: 'text', text: 'not json' }] }));
    expect(await scanner().scan(png, opts)).toMatchObject({ ok: false, reason: 'unreadable' });
  });
  it('an API error is "failed", and is logged with its status', async () => {
    create.mockRejectedValue(new Sdk.APIError('overloaded'));
    expect(await scanner().scan(png, opts)).toMatchObject({ ok: false, reason: 'failed' });
    expect((console.error as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toContain('answered 529');
  });
  it('any other error is "failed" too', async () => {
    create.mockRejectedValue(new Error('network'));
    expect(await scanner().scan(png, opts)).toMatchObject({ ok: false, reason: 'failed' });
    expect((console.error as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toBe('[receipt-scan] failed:');
  });
});

describe('what is sent', () => {
  it('a good answer carries the usage and the model that answered', async () => {
    create.mockResolvedValue(good());
    const r = await scanner().scan(png, opts);
    expect(r).toMatchObject({ ok: true, usage: { input: 1, output: 2 }, model: 'm' });
  });
  it('a stored file goes by its address, a PDF as a document', async () => {
    create.mockResolvedValue(good());
    await scanner().scan([{ url: 'https://cdn.test/a.pdf', pdf: true }, { data: 'B', mediaType: 'application/pdf' }], opts);
    const blocks = create.mock.calls[0]![0].messages[0].content.filter((b: { type: string }) => b.type !== 'text');
    expect(blocks[0]).toEqual({ type: 'document', source: { type: 'url', url: 'https://cdn.test/a.pdf' } });
    expect(blocks[1]).toEqual({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'B' } });
  });
  it('server-side fallbacks are asked for only on models that have them', async () => {
    create.mockResolvedValue(good());
    await scanner({ model: 'claude-opus-5-5' }).scan(png, opts);
    expect(create.mock.calls[0]![0].betas).toEqual(['server-side-fallback-2026-07-01']);
    create.mockClear();
    await scanner({ model: 'claude-haiku-5-5' }).scan(png, opts);
    expect(create.mock.calls[0]![0].betas).toBeUndefined();
  });
  it('the workspace header goes only with a workspace id', async () => {
    create.mockResolvedValue(good());
    await scanner({ workspaceId: 'wrkspc_1' }).scan(png, opts);
    expect(ctor.mock.calls[0]![0].defaultHeaders).toEqual({ 'anthropic-workspace-id': 'wrkspc_1' });
    ctor.mockClear();
    await scanner().scan(png, opts);
    expect(ctor.mock.calls[0]![0].defaultHeaders).toBeUndefined();
  });
  it('the SDK client is made on the first scan, not when the server loads, and then kept', async () => {
    create.mockResolvedValue(good());
    const s = scanner();
    expect(ctor).not.toHaveBeenCalled();
    await s.scan(png, opts);
    await s.scan(png, opts);
    expect(ctor).toHaveBeenCalledTimes(1);
  });
  it('the model defaults to Opus 5.5', () => {
    expect(DEFAULT_RECEIPT_MODEL).toBe('claude-opus-5-5');
    expect(createReceiptScanner({ apiKey: 'k', workspaceId: '' })!.model).toBe(process.env.RECEIPT_SCAN_MODEL || 'claude-opus-5-5');
  });
});

describe('warm (2026-12-21)', () => {
  it('makes the client once, without calling the API, and the reading after it reuses that client', async () => {
    const s = scanner();
    s.warm!();
    s.warm!();
    expect(ctor).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
    create.mockResolvedValue(good());
    expect(await s.scan(png, opts)).toMatchObject({ ok: true });
    expect(ctor).toHaveBeenCalledTimes(1);
  });
});
