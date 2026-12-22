/**
 * Sends a visit-schedule reminder (words: src/utils/visitReminders.ts): one email and one push to one person.
 * Email only through `sendEmail` (SES, then Gmail), push only through `sendPushToUsers` (iPhone; Android once its
 * push exists). Nothing here throws: a reminder is never part of a save, and `reached` says whether any of it got
 * through so the caller can give the day's claim back when it did not.
 */
import { sendEmail as realSendEmail } from './emailService.ts';
import { sendPushToUsers } from './apns.ts';
import { SENDER_NAME } from '../utils/emailSender.ts';
import { VISITS_PATH } from '../utils/visitReminders.ts';
import type { VisitWords } from '../utils/visitReminders.ts';
import { siteBase, type ReminderSenders } from './receiptReminders.ts';

const escapeHtml = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']));

/** The email: a heading, a line, the customers as rows, a button. Tables and outright colours so a forward keeps its look. */
export function visitEmailHtml(words: VisitWords, link: string) {
  const row = (r: { title: string; sub: string }, first: boolean) => `
        <tr><td style="padding:12px 16px;${first ? '' : 'border-top:1px solid #e2e8f0;'}font-family:Inter,Arial,sans-serif">
          <div style="font-size:15px;font-weight:600;color:#0f172a">${escapeHtml(r.title)}</div>
          <div style="font-size:13px;color:#64748b;padding-top:3px">${escapeHtml(r.sub)}</div>
        </td></tr>`;
  return `
    <div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;color:#0f172a">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px"><tr>
        <td width="30" height="30" align="center" valign="middle" bgcolor="#c9a227" style="width:30px;height:30px;border-radius:8px;font-weight:700;font-size:15px;color:#1f1a08">E</td>
        <td style="padding-left:10px;font-size:12px;font-weight:700;letter-spacing:1px;color:#334155">EASY SURFACES</td>
      </tr></table>
      <h2 style="margin:0 0 12px;font-size:22px;line-height:1.25;color:#0f172a">${escapeHtml(words.headline)}</h2>
      <p style="margin:0 0 16px;line-height:1.55;color:#334155">${escapeHtml(words.intro)}</p>
      ${words.rows.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 ${words.more ? '8' : '22'}px;border:1px solid #e2e8f0;border-radius:10px;border-collapse:separate">${words.rows.map((r, i) => row(r, i === 0)).join('')}</table>` : ''}
      ${words.more ? `<p style="margin:0 0 22px;font-size:13px;color:#64748b">and ${words.more} more</p>` : ''}
      ${link ? `<p style="margin:0 0 22px"><a href="${escapeHtml(link)}" style="display:inline-block;background:#c9a227;color:#1f1a08;font-weight:700;text-decoration:none;padding:13px 22px;border-radius:10px">${escapeHtml(words.button)}</a></p>` : ''}
      <p style="margin:0;font-size:13px;color:#5a6574;line-height:1.5;border-top:1px solid #e2e8f0;padding-top:14px">Dashboard → Visits</p>
    </div>`;
}

export type Recipient = { id: string; email: string };

/** Sends one person their email and push. `reached` = at least one of the two was handed over. */
export async function deliverVisitMessage(to: Recipient, words: VisitWords, { senders = {}, link = '' }: { senders?: ReminderSenders; link?: string } = {}) {
  const sendEmail = senders.sendEmail ?? realSendEmail;
  const sendPush = senders.sendPush ?? sendPushToUsers;
  const url = link || (siteBase() ? `${siteBase()}${VISITS_PATH}` : '');
  let email = false, push = false;
  const address = String(to.email ?? '').trim();
  if (address) {
    try {
      const r = await sendEmail({ to: address, subject: words.subject, html: visitEmailHtml(words, url), defaultSenderName: SENDER_NAME, kind: 'visit_reminder' });
      if (r?.success === false) console.error(`⚠️ Visit reminder email to ${address} failed: ${r.error ?? ''}`);
      else email = true;
    } catch (err) {
      console.error(`⚠️ Visit reminder email to ${address} threw:`, (err as Error)?.message || err);
    }
  }
  try {
    const sent = (await sendPush([to.id], { title: words.title, body: words.body, path: VISITS_PATH })) as { sent?: number } | undefined;
    push = Boolean(sent && typeof sent.sent === 'number' ? sent.sent > 0 : sent);
  } catch (err) {
    console.error('⚠️ Visit reminder push threw:', (err as Error)?.message || err);
  }
  return { email, push, reached: email || push };
}
