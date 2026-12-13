// The Credit Card Receipts cutover pause: only writes under /api/card-receipts are held, only while the env says so.
import { describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import {
  CARD_RECEIPTS_PAUSED_MESSAGE, cardReceiptsWritesPauseGate, cardReceiptsWritesPaused, isCardReceiptWrite
} from './cardReceiptsWritesPause';

describe('cardReceiptsWritesPaused', () => {
  it('is on only for "true", in any case and with spaces', () => {
    expect(cardReceiptsWritesPaused({ CARD_RECEIPTS_WRITES_PAUSED: 'true' } as never)).toBe(true);
    expect(cardReceiptsWritesPaused({ CARD_RECEIPTS_WRITES_PAUSED: ' TRUE ' } as never)).toBe(true);
    expect(cardReceiptsWritesPaused({ CARD_RECEIPTS_WRITES_PAUSED: 'yes' } as never)).toBe(false);
    expect(cardReceiptsWritesPaused({} as never)).toBe(false);
  });
});

describe('isCardReceiptWrite', () => {
  it('never holds a read', () => {
    for (const m of ['GET', 'head', 'OPTIONS']) expect(isCardReceiptWrite(m, '/api/card-receipts/expenses')).toBe(false);
  });
  it('holds a write under the prefix, with a query or a trailing slash', () => {
    expect(isCardReceiptWrite('POST', '/api/card-receipts')).toBe(true);
    expect(isCardReceiptWrite('PUT', '/api/card-receipts/expenses/e1?x=1')).toBe(true);
    expect(isCardReceiptWrite('DELETE', '/api/card-receipts/expenses/e1/')).toBe(true);
  });
  it('lets writes elsewhere through, even a lookalike path', () => {
    expect(isCardReceiptWrite('POST', '/api/customers')).toBe(false);
    expect(isCardReceiptWrite('POST', '/api/card-receipts-other')).toBe(false);
  });
});

describe('cardReceiptsWritesPauseGate', () => {
  const run = (method: string, url: string) => {
    const res = { set: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() } as unknown as Response;
    const next = vi.fn();
    cardReceiptsWritesPauseGate({ method, originalUrl: url, url } as Request, res, next);
    return { res, next };
  };

  it('passes everything while not paused', () => {
    delete process.env.CARD_RECEIPTS_WRITES_PAUSED;
    const { next, res } = run('POST', '/api/card-receipts/expenses');
    expect(next).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
  });

  it('answers 503 with Retry-After to a write while paused, and passes reads and other areas', () => {
    process.env.CARD_RECEIPTS_WRITES_PAUSED = 'true';
    try {
      const held = run('POST', '/api/card-receipts/expenses');
      expect(held.res.status).toHaveBeenCalledWith(503);
      expect(held.res.set).toHaveBeenCalledWith('Retry-After', '120');
      expect(held.res.json).toHaveBeenCalledWith({ message: CARD_RECEIPTS_PAUSED_MESSAGE, paused: true });
      expect(held.next).not.toHaveBeenCalled();
      expect(run('GET', '/api/card-receipts/expenses').next).toHaveBeenCalled();
      expect(run('POST', '/api/customers').next).toHaveBeenCalled();
    } finally { delete process.env.CARD_RECEIPTS_WRITES_PAUSED; }
  });
});
