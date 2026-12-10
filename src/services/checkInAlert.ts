import type { Loose } from '../types/records.ts';
import { sendCheckInAlertEmail } from './emailService.ts';
import { startBackground } from './backgroundJob.ts';

/**
 * The "a visitor checked in" email to the office, sent after the check-in has answered.
 *
 * It used to be started inside the request and, on Lambda, waited for before answering (a Lambda is frozen
 * once it answers, src/services/pendingWork.ts): the front desk waited about 1.1 s for a mail server while the
 * check-in itself took 36 ms (2026-12-09). Now the jobs function sends it (`startBackground`, job
 * `checkin-alert`): one asynchronous invoke, no waiting on a mail server. Render has no jobs function and just
 * carries on in the background of the server, as before. A failure is logged, never shown to the visitor.
 */
export const CHECKIN_ALERT_JOB = 'checkin-alert';

/** What the email reads from a check-in. Nothing else leaves the request (the job gets this, not the record). */
export const alertFields = (checkIn: Loose) => ({
  name: checkIn.name, phone: checkIn.phone, email: checkIn.email,
  fabricatorCompany: checkIn.fabricatorCompany, fabricatorPhone: checkIn.fabricatorPhone, location: checkIn.location
});

export function alertAboutCheckIn(checkIn: Loose, deps: Parameters<typeof startBackground>[3] = {}) {
  const send = () => sendCheckInAlertEmail(checkIn);
  // `runId` makes the job's lease one per check-in, so two visitors arriving together never block each other's email.
  return startBackground(CHECKIN_ALERT_JOB, { runId: String(checkIn._id), checkIn: alertFields(checkIn) }, send, deps)
    .catch((err) => console.error('❌ Check-in email dispatch exception:', (err as Error)?.message || err));
}
