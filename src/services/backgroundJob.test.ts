import { describe, expect, it, vi } from 'vitest';
import { startBackground } from './backgroundJob.ts';

const quiet = { error: vi.fn() };

describe('starting long work without waiting for it', () => {
  it('runs it right here when no jobs function is set (Render)', async () => {
    const inline = vi.fn(async () => {}); const send = vi.fn();
    expect(await startBackground('sps-import-run', { runId: 'r1' }, inline, { functionName: '', send, log: quiet })).toBe('inline');
    expect(inline).toHaveBeenCalledOnce(); expect(send).not.toHaveBeenCalled();
  });
  it('logs, never throws, when the work run here fails', async () => {
    const log = { error: vi.fn() };
    await startBackground('x', {}, async () => { throw new Error('db down'); }, { functionName: '', log });
    await new Promise((r) => setTimeout(r, 5));
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('x failed'), 'db down');
  });
  it('hands it to the jobs function when one is set, and does not run it here', async () => {
    const inline = vi.fn(async () => {}); const send = vi.fn(async () => {});
    expect(await startBackground('sps-import-run', { runId: 'r1' }, inline, { functionName: 'es-jobs', send, log: quiet })).toBe('handed-off');
    expect(send).toHaveBeenCalledWith('es-jobs', 'sps-import-run', { runId: 'r1' });
    expect(inline).not.toHaveBeenCalled();
  });
  it('keeps the request alive when the hand-off fails: the saved run is found by the sweeper', async () => {
    const log = { error: vi.fn() };
    const r = await startBackground('sps-import-run', { runId: 'r1' }, async () => {}, { functionName: 'es-jobs', send: async () => { throw new Error('AccessDenied'); }, log });
    expect(r).toBe('handed-off'); expect(log.error).toHaveBeenCalled();
  });
});
