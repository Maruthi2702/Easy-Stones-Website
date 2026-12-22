import { recordEmails, type NewEmailRow } from '../db/emailLog/index.ts';
import { cleanError, cleanKind, cleanSubject, recipientsOf, resultOf, runtimeName } from '../utils/emailLog.ts';
import type { EmailKind } from '../utils/emailLog.ts';

/**
 * Writes the Email log's rows for one email `sendEmail` has just handed over (rules: src/utils/emailLog.ts). One row per
 * recipient, To and Cc. **It never throws and never holds the send up**: `sendEmail` calls it after the email has gone, and
 * a log that can't be written (database down, not configured) is a warning, not a failed email.
 */
export type LoggedEmail = { to?: string | string[]; cc?: string | string[]; subject?: string; kind?: EmailKind };
export type SendOutcome = { success: boolean; error?: string | null; via?: 'ses' | 'smtp' | null };

export async function logEmail(
  email: LoggedEmail, outcome: SendOutcome,
  { record = recordEmails, env = process.env }: { record?: (rows: NewEmailRow[]) => Promise<number>; env?: Record<string, string | undefined> } = {}
): Promise<number> {
  try {
    const result = resultOf(outcome);
    const rows: NewEmailRow[] = recipientsOf(email.to, email.cc).map(r => ({
      toAddress: r.address, role: r.role, subject: cleanSubject(email.subject), kind: cleanKind(email.kind),
      result, error: result === 'failed' ? cleanError(outcome.error) : '', runtime: runtimeName(env)
    }));
    return rows.length ? await record(rows) : 0;
  } catch (err) {
    // Without a database (a local run, most tests) there is nothing to say; with one, a lost line is worth a warning.
    if (env.DATABASE_URL) console.warn('⚠️ Email log line not written:', (err as Error)?.message || err);
    return 0;
  }
}
