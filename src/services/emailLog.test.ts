import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewEmailRow } from '../db/emailLog/index.ts';
import type { KeptBody } from '../utils/emailLog.ts';

// sendEmail's real SES / Gmail paths are replaced by nodemailer fakes; the log's table by a list.
const sesSend = vi.fn<() => Promise<unknown>>(async () => ({}));
const smtpSend = vi.fn<() => Promise<unknown>>(async () => ({}));
vi.mock('nodemailer', () => ({
  default: { createTransport: (o: Record<string, unknown>) => ({ sendMail: o.SES ? sesSend : smtpSend }) }
}));
const saved: NewEmailRow[] = [];
const bodies: (KeptBody | null)[] = [];
let recordFails = false;
vi.mock('../db/emailLog/index.ts', () => ({
  recordEmails: async (rows: NewEmailRow[], _now?: Date, _db?: unknown, body: KeptBody | null = null) => {
    if (recordFails) throw new Error('database down'); saved.push(...rows); bodies.push(body); return rows.length;
  }
}));

const { logEmail } = await import('./emailLog.ts');
const { sendEmail } = await import('./emailService.ts');
const { settlePending } = await import('./pendingWork.ts');

beforeEach(() => {
  saved.length = 0; bodies.length = 0; recordFails = false;
  sesSend.mockReset().mockResolvedValue({}); smtpSend.mockReset().mockResolvedValue({});
  process.env.SES_FROM_EMAIL = 'noreply@easystones.com';
  process.env.SMTP_USER = 'backup@gmail.com'; process.env.SMTP_PASS = 'pw';
  delete process.env.AWS_LAMBDA_FUNCTION_NAME; delete process.env.RUNTIME;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

describe('logEmail', () => {
  it('writes one row per recipient with the feature, result and server', async () => {
    const n = await logEmail({ to: ['A@x.com', 'b@x.com'], cc: 'boss@x.com', subject: '147 customers to visit this week', kind: 'visit_reminder' }, { success: true, via: 'ses' }, { env: { AWS_LAMBDA_FUNCTION_NAME: 'easy-surfaces-prod-jobs' } });
    expect(n).toBe(3);
    expect(saved.map(r => [r.toAddress, r.role])).toEqual([['a@x.com', 'to'], ['b@x.com', 'to'], ['boss@x.com', 'cc']]);
    expect(saved[0]).toMatchObject({ subject: '147 customers to visit this week', kind: 'visit_reminder', result: 'sent', error: '', runtime: 'lambda:jobs' });
  });
  it('is "Other" with no kind, and keeps a failure\'s reason', async () => {
    await logEmail({ to: 'a@x.com', subject: 's' }, { success: false, error: 'SES error: no | SMTP error: no', via: null });
    expect(saved[0]).toMatchObject({ kind: 'other', result: 'failed', error: 'SES error: no | SMTP error: no', runtime: 'render' });
  });
  it('logs nothing for an email with nobody to send to', async () => {
    expect(await logEmail({ to: '', subject: 's' }, { success: true, via: 'ses' })).toBe(0);
    expect(saved).toEqual([]);
  });
  it('never throws, and says nothing when there is no database to write to', async () => {
    const record = async () => { throw new Error('DATABASE_URL is not set'); };
    expect(await logEmail({ to: 'a@x.com', subject: 's' }, { success: true }, { record, env: {} })).toBe(0);
    expect(console.warn).not.toHaveBeenCalled();
    expect(await logEmail({ to: 'a@x.com', subject: 's' }, { success: true }, { record, env: { DATABASE_URL: 'postgres://x' } })).toBe(0);
    expect(console.warn).toHaveBeenCalledOnce();
  });
});

describe('the message (kept 30 days, never with a sign-in link)', () => {
  it('hands the message over once for the email, and marks every row kept', async () => {
    await logEmail({ to: ['a@x.com', 'b@x.com'], subject: 'Daily Report', kind: 'daily_report', html: '<p>Report</p>' }, { success: true, via: 'ses' });
    expect(bodies).toEqual([{ html: '<p>Report</p>', text: '', truncated: false }]);
    expect(saved.map(r => r.bodyState)).toEqual(['kept', 'kept']);
  });
  it('keeps the message of a failed email too', async () => {
    await logEmail({ to: 'a@x.com', subject: 's', html: '<p>x</p>' }, { success: false, error: 'no', via: null });
    expect(bodies[0]).toMatchObject({ html: '<p>x</p>' });
  });
  it('never hands over a password email\'s message, even when asked to keep it', async () => {
    await logEmail({ to: 'new@x.com', subject: 'Your Easy Stones account', kind: 'account_setup', html: '<a href="https://x/set-password?token=t">Set</a>', keepBody: true }, { success: true, via: 'ses' });
    expect(bodies).toEqual([null]);
    expect(saved[0]).toMatchObject({ bodyState: 'withheld', subject: 'Your Easy Stones account' });
  });
  it('never hands over a message its sender marked keepBody: false', async () => {
    await logEmail({ to: 's@x.com', subject: 'Invite', kind: 'supplier', html: '<p>link</p>', keepBody: false }, { success: true, via: 'ses' });
    expect(bodies).toEqual([null]);
    expect(saved[0]!.bodyState).toBe('withheld');
  });
  it('marks a row "none" when there was no message', async () => {
    await logEmail({ to: 'a@x.com', subject: 's' }, { success: true, via: 'ses' });
    expect(bodies).toEqual([null]);
    expect(saved[0]!.bodyState).toBe('none');
  });
});

describe('sendEmail writes the log', () => {
  it('passes the message and keepBody through to the log', async () => {
    await sendEmail({ to: 'rep@x.com', subject: 'Hello', html: '<p>hi</p>', kind: 'selection_sheet' }); await settlePending();
    expect(bodies).toEqual([{ html: '<p>hi</p>', text: '', truncated: false }]);
    await sendEmail({ to: 'sup@x.com', subject: 'Invite', html: '<p>link</p>', kind: 'supplier', keepBody: false }); await settlePending();
    expect(bodies[1]).toBeNull();
  });
  const mail = { to: 'rep@x.com', subject: 'Hello', html: '<p>hi</p>' };
  it('logs a send by SES with its feature', async () => {
    const r = await sendEmail({ ...mail, kind: 'receipt_reminder' });
    await settlePending();
    expect(r).toEqual({ success: true, error: null, via: 'ses' });
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ toAddress: 'rep@x.com', kind: 'receipt_reminder', result: 'sent' });
  });
  it('logs the Gmail backup as such', async () => {
    sesSend.mockRejectedValue(new Error('not verified'));
    await sendEmail(mail); await settlePending();
    expect(saved[0]).toMatchObject({ result: 'sent_backup', kind: 'other' });
  });
  it('logs a failure with the reason', async () => {
    sesSend.mockRejectedValue(new Error('ses no')); smtpSend.mockRejectedValue(new Error('smtp no'));
    const r = await sendEmail(mail); await settlePending();
    expect(r.success).toBe(false);
    expect(saved[0]).toMatchObject({ result: 'failed' });
    expect(saved[0]!.error).toMatch(/ses no/);
  });
  it('answers the same when the log can not be written', async () => {
    recordFails = true;
    process.env.DATABASE_URL = 'postgres://x';
    const r = await sendEmail(mail); await settlePending();
    delete process.env.DATABASE_URL;
    expect(r).toEqual({ success: true, error: null, via: 'ses' });
    expect(saved).toEqual([]);
  });
});
