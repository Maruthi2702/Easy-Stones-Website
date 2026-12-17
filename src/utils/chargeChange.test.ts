import { describe, it, expect } from 'vitest';
import {
  receiptFitsCharge, readChargeChange, judgeCharge, chargeChangedWords, chargeChangeLine, chargeChangeParts, acceptedPatch, mayVerifyChange, type ChargeChange
} from './chargeChange.ts';

const at = new Date('2026-12-17T18:00:00Z');
const flag: ChargeChange = { reference: 'R1', issuer: 'amex', at: at.toISOString(), by: 'Ann', was: { date: '2026-12-03', cents: 4500 }, now: { date: '2026-12-04', cents: 4850 } };

describe('receiptFitsCharge', () => {
  it('needs the exact amount and days no further apart than the check allows (3)', () => {
    expect(receiptFitsCharge({ date: '2026-12-03', cents: 4500 }, { date: '2026-12-03', cents: 4500 })).toBe(true);
    expect(receiptFitsCharge({ date: '2026-12-03', cents: 4500 }, { date: '2026-12-06', cents: 4500 })).toBe(true);
    expect(receiptFitsCharge({ date: '2026-12-03', cents: 4500 }, { date: '2026-11-30', cents: 4500 })).toBe(true);
    expect(receiptFitsCharge({ date: '2026-12-03', cents: 4500 }, { date: '2026-12-07', cents: 4500 })).toBe(false);
    expect(receiptFitsCharge({ date: '2026-12-03', cents: 4500 }, { date: '2026-12-03', cents: 4501 })).toBe(false);
  });
});

describe('readChargeChange', () => {
  it('reads what is stored, whatever either database hands back', () => {
    expect(readChargeChange(flag)).toEqual(flag);
    expect(readChargeChange(JSON.stringify(flag))).toEqual(flag);
    expect(readChargeChange({ ...flag, at })).toMatchObject({ at: at.toISOString() });
  });
  it('says there is no flag for null, "null", junk and half a flag', () => {
    for (const bad of [null, undefined, 'null', 'nope', 7, {}, { ...flag, was: null }, { ...flag, now: { date: 'x', cents: 1 } }, { ...flag, was: { date: '2026-12-03', cents: 1.5 } }]) {
      expect(readChargeChange(bad)).toBeNull();
    }
  });
});

describe('judgeCharge', () => {
  const base = {
    receipt: { date: '2026-12-03', cents: 4500 }, charge: { date: '2026-12-04', cents: 4850 }, before: { date: '2026-12-04', cents: 4500 },
    sameCard: true, held: null, reference: 'R1', issuer: 'amex', at, by: 'Ann'
  };
  it('a charge that still fits changes nothing', () => {
    expect(judgeCharge({ ...base, charge: { date: '2026-12-05', cents: 4500 } })).toEqual({ kind: 'fits' });
  });
  it('a changed amount or a day too far flags it, remembering what the charge was', () => {
    const v = judgeCharge(base);
    expect(v).toEqual({ kind: 'flag', change: { reference: 'R1', issuer: 'amex', at: at.toISOString(), by: 'Ann', was: { date: '2026-12-04', cents: 4500 }, now: { date: '2026-12-04', cents: 4850 } } });
    expect(judgeCharge({ ...base, charge: { date: '2026-12-20', cents: 4500 } }).kind).toBe('flag');
  });
  it('a second change keeps the first "was" and takes the newest "now"', () => {
    const v = judgeCharge({ ...base, held: flag, charge: { date: '2026-12-04', cents: 5000 } });
    expect(v).toMatchObject({ kind: 'flag', change: { was: flag.was, now: { date: '2026-12-04', cents: 5000 } } });
  });
  it('a charge on another card is let go, not asked about', () => {
    expect(judgeCharge({ ...base, sameCard: false })).toEqual({ kind: 'release' });
  });
});

describe('the words', () => {
  it('say what the charge was and what it is, and that someone has to verify', () => {
    expect(chargeChangedWords(flag)).toBe('Amex charge R1 changed in a later upload: $45.00 on 12-03-2026 → $48.50 on 12-04-2026 — please verify');
    expect(chargeChangedWords({ ...flag, issuer: 'encore' })).toMatch(/^Encore charge R1/);
  });
  it('line up the bank against the receipt', () => {
    expect(chargeChangeLine(flag, { date: '2026-12-03', cents: 4500 })).toBe('The Amex statement now has $48.50 on 12-04-2026; this receipt has $45.00 on 12-03-2026.');
  });
  it('name only what is different', () => {
    expect(chargeChangeParts({ date: '2026-12-03', cents: 4500 }, { date: '2026-12-04', cents: 4850 })).toEqual(['total $45.00 → $48.50']);
    expect(chargeChangeParts({ date: '2026-12-03', cents: 4500 }, { date: '2026-12-20', cents: 4500 })).toEqual(['day 12-03-2026 → 12-20-2026']);
    expect(chargeChangeParts({ date: '2026-12-03', cents: 4500 }, { date: '2026-12-20', cents: 4600 })).toHaveLength(2);
  });
});

describe('acceptedPatch', () => {
  const approved = { date: '2026-12-03', cents: 4500, status: 'approved', hasApproval: true };
  it('a changed total takes back the approvals, so an Approved receipt waits again', () => {
    const p = acceptedPatch(approved, { date: '2026-12-04', cents: 4850 });
    expect(p.clears).toBe(true);
    expect(p.set).toMatchObject({ date: '2026-12-04', month: '2026-12', cents: 4850, chargeChange: null, approval: null, secondApproval: null, status: 'waiting' });
    expect(p.words).toBe('Accepted the bank’s change · total $45.00 → $48.50 · date 12-03-2026 → 12-04-2026 · approvals cleared');
  });
  it('a waiting receipt stays waiting; only its approvals go', () => {
    const p = acceptedPatch({ ...approved, status: 'waiting' }, { date: '2026-12-03', cents: 5000 });
    expect(p.set).toMatchObject({ approval: null, secondApproval: null });
    expect(p.set).not.toHaveProperty('status');
  });
  it('a day alone keeps the approvals', () => {
    const p = acceptedPatch(approved, { date: '2026-12-20', cents: 4500 });
    expect(p.clears).toBe(false);
    expect(p.set).toMatchObject({ date: '2026-12-20', cents: 4500, chargeChange: null });
    expect(p.set).not.toHaveProperty('approval');
    expect(p.set).not.toHaveProperty('status');
    expect(p.words).toBe('Accepted the bank’s change · date 12-03-2026 → 12-20-2026');
  });
  it('a total that changes with nothing approved yet clears nothing', () => {
    const p = acceptedPatch({ ...approved, status: 'draft', hasApproval: false }, { date: '2026-12-03', cents: 4600 });
    expect(p.clears).toBe(false);
    expect(p.set).not.toHaveProperty('approval');
  });
});

describe('mayVerifyChange', () => {
  const receipt = { userId: 'u1', voided: null, chargeChange: flag };
  it('the cardholder with My receipts, or anyone who may edit any receipt', () => {
    expect(mayVerifyChange({ id: 'u1', canUse: true, canEditAny: false }, receipt)).toBe(true);
    expect(mayVerifyChange({ id: 'acct', canUse: false, canEditAny: true }, receipt)).toBe(true);
  });
  it('nobody else, nothing without a flag, nothing on a voided receipt', () => {
    expect(mayVerifyChange({ id: 'u2', canUse: true, canEditAny: false }, receipt)).toBe(false);
    expect(mayVerifyChange({ id: 'u1', canUse: false, canEditAny: false }, receipt)).toBe(false);
    expect(mayVerifyChange({ id: 'u1', canUse: true, canEditAny: true }, { ...receipt, chargeChange: null })).toBe(false);
    expect(mayVerifyChange({ id: 'u1', canUse: true, canEditAny: true }, { ...receipt, voided: new Date() })).toBe(false);
  });
});
