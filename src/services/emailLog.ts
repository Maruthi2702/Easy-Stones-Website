import { recordEmails, type NewEmailRow } from '../db/emailLog/index.ts';
import { bodyStateFor, bodyToKeep, cleanError, cleanKind, cleanSubject, recipientsOf, resultOf, runtimeName } from '../utils/emailLog.ts';
import type { EmailKind, KeptBody } from '../utils/emailLog.ts';

/**
 * Writes the Email log's rows for one email `sendEmail` has just handed over (rules: src/utils/emailLog.ts). One row per
 * recipient, To and Cc. **It never throws and never holds the send up**: `sendEmail` calls it after the email has gone, and
 * a log that can't be written (database down, not configured) is a warning, not a failed email.
 *
 * The message is kept once for the email (30 days, `bodyToKeep`), never for one that holds a sign-in or password link
 * (`account_setup`, or the sender's `keepBody: false`).
 */
export type LoggedEmail = { to?: string | string[]; cc?: string | string[]; subject?: string; kind?: EmailKind; html?: string; keepBody?: boolean };
export type SendOutcome = { success: boolean; error?: string | null; via?: 'ses' | 'smtp' | null };

export async function logEmail(
  email: LoggedEmail, outcome: SendOutcome,
  { record = (rows, body) => recordEmails(rows, undefined, undefined, body), env = process.env }:
    { record?: (rows: NewEmailRow[], body: KeptBody | null) => Promise<number>; env?: Record<string, string | undefined> } = {}
): Promise<number> {
  try {
    const result = resultOf(outcome);
    const kind = cleanKind(email.kind);
    const keep = { kind, keepBody: email.keepBody };
    const bodyState = bodyStateFor(email.html, keep);
    const rows: NewEmailRow[] = recipientsOf(email.to, email.cc).map(r => ({
      toAddress: r.address, role: r.role, subject: cleanSubject(email.subject), kind,
      result, error: result === 'failed' ? cleanError(outcome.error) : '', runtime: runtimeName(env), bodyState
    }));
    return rows.length ? await record(rows, bodyToKeep(email.html, keep)) : 0;
  } catch (err) {
    // Without a database (a local run, most tests) there is nothing to say; with one, a lost line is worth a warning.
    if (env.DATABASE_URL) console.warn('⚠️ Email log line not written:', (err as Error)?.message || err);
    return 0;
  }
}
