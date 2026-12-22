/**
 * Sends card receipt reminders (words: src/utils/receiptReminders.ts). Email: ONE email per cardholder's receipts, to everyone
 * who should hear about them at once, the sender copied once (owner, 2026-12-09; it used to be a separate email per person).
 * Push: one per person, since a push reaches one phone. Email only through `sendEmail` (SES, then Gmail), push only through
 * `sendPushToUsers` (iPhone / Android). Nothing throws: a reminder is never part of a save.
 */
import { sendEmail as realSendEmail } from './emailService.ts';
import { sendPushToUsers } from './apns.ts';
import { devicesFor } from '../db/pushDevices/index.ts';
import { SENDER_NAME } from '../utils/emailSender.ts';
import type { EmailKind } from '../utils/emailLog.ts';
import {
  RECEIPTS_PATH, groupByRecipient, groupForEmail, nameOfPerson, reminderGroupEmailWords, reminderPushWords, type EmailWords, type Person, type ReminderItem, type StaffIndex
} from '../utils/receiptReminders.ts';

export type ReminderSenders = {
  sendEmail?: (o: { to: string; subject: string; html: string; defaultSenderName?: string; replyTo?: string; cc?: string; kind?: EmailKind }) => Promise<{ success: boolean; error?: string | null }>;
  sendPush?: (userIds: string[], m: { title: string; body: string; path: string }) => Promise<{ sent: number; failed?: number; configured?: boolean } | void>;
  /** Of these people, who has a phone registered for push. */
  phonesOf?: (userIds: string[]) => Promise<string[]>;
};

/** What `deliverReminders` takes: its email sender may be handed several addresses at once (one shared email). */
export type SharedEmailSenders = Omit<ReminderSenders, 'sendEmail'> & {
  sendEmail?: (o: { to: string | string[]; subject: string; html: string; defaultSenderName?: string; replyTo?: string; cc?: string | string[]; kind?: EmailKind }) => Promise<{ success: boolean; error?: string | null }>;
};

const escapeHtml = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']));

/** The site's address for the email's button (the caller's own origin when there is one). */
export const siteBase = (origin = '') => (origin || process.env.FRONTEND_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');

/** Of these people, who has a phone registered for push; null when that couldn't be read (nobody is then ruled out). */
export async function phoneSetOf(ids: readonly string[], senders: ReminderSenders = {}): Promise<Set<string> | null> {
  if (!ids.length) return new Set();
  try {
    return new Set(await (senders.phonesOf ?? defaultPhonesOf)([...ids]));
  } catch (err) {
    console.error('Receipt reminders: could not read phones:', (err as Error)?.message || err);
    return null;
  }
}

const defaultPhonesOf = async (ids: string[]) => [...new Set((await devicesFor(ids)).map((d) => String(d.userId)))];

/**
 * `bare` (the receipt reminders, owner 2026-12-09): no logo row and no headline — the sender's name and the subject already say both,
 * so the email opens straight on its first sentence. The statement notice keeps the full layout.
 */
export function reminderEmailHtml(words: EmailWords, link: string, { bare = false }: { bare?: boolean } = {}) {
  // Tables and outright colours, so a forward keeps its look (see the Selection Sheet email).
  // The box has rounded corners but mail clients ignore overflow:hidden, so a cell that sits in a corner is rounded itself
  // (9px = the box's 10px minus its 1px border); otherwise a grey band's square corner shows past the border.
  const corners = (top: boolean, bottom: boolean, side: 'l' | 'r') => {
    const t = top ? '9px' : '0';
    const b = bottom ? '9px' : '0';
    return top || bottom ? `border-radius:${side === 'l' ? `${t} 0 0 ${b}` : `0 ${t} ${b} 0`};` : '';
  };
  const row = (r: { title: string; sub: string; amount: string; note?: string }, first: boolean, last = false, top = false) => `
        <tr>
          <td style="padding:16px 16px 18px;${first ? '' : 'border-top:1px solid #e2e8f0;'}${corners(top, last, 'l')}font-family:Inter,Arial,sans-serif;color:#0f172a">
            <div style="font-size:15px;font-weight:600;color:#0f172a">${escapeHtml(r.title)}</div>
            ${r.sub ? `<div style="font-size:13px;line-height:1.4;color:#64748b;padding-top:7px">${escapeHtml(r.sub)}</div>` : ''}
            ${r.note ? `<div style="font-size:13px;line-height:1.4;color:#64748b;padding-top:5px">${escapeHtml(r.note)}</div>` : ''}
          </td>
          <td align="right" valign="top" style="padding:16px 16px 18px;${first ? '' : 'border-top:1px solid #e2e8f0;'}${corners(top, last, 'r')}font-family:Inter,Arial,sans-serif;font-size:15px;font-weight:700;color:#0f172a;white-space:nowrap">${escapeHtml(r.amount)}</td>
        </tr>`;
  // The opening words are paragraphs with **bold** marks; the statement notice has one plain sentence.
  const paragraphs = words.paras?.length ? words.paras : [words.intro];
  const boldMarks = (t: string) => escapeHtml(t).replace(/\*\*(.+?)\*\*/g, '<strong style="font-weight:700;color:#0f172a">$1</strong>');
  // A heading row per bank (owner, 2026-12-10), its receipts under it; plain rows when no bank is known.
  const heading = (g: { heading: string; amount: string }, first: boolean) => `
        <tr>
          <td style="padding:9px 16px;${first ? '' : 'border-top:1px solid #e2e8f0;'}${corners(first, false, 'l')}background:#f1f5f9;font-family:Inter,Arial,sans-serif;font-size:13px;font-weight:700;color:#334155">${escapeHtml(g.heading)}</td>
          <td align="right" style="padding:9px 16px;${first ? '' : 'border-top:1px solid #e2e8f0;'}${corners(first, false, 'r')}background:#f1f5f9;font-family:Inter,Arial,sans-serif;font-size:13px;font-weight:700;color:#334155;white-space:nowrap">${escapeHtml(g.amount)}</td>
        </tr>`;
  const hasTotal = Boolean(words.total);
  const body = words.groups?.length
    ? words.groups.map((g, gi, all) => heading(g, gi === 0) + g.rows.map((r, i) => row(r, i === 0, !hasTotal && gi === all.length - 1 && i === g.rows.length - 1)).join('')).join('')
    : words.rows.map((r, i, all) => row(r, i === 0, !hasTotal && i === all.length - 1, i === 0)).join('');
  return `
    <table role="presentation" width="560" align="center" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;margin:0 auto"><tr><td align="left" style="font-family:Inter,Arial,sans-serif;color:#0f172a">
      ${bare ? '' : `      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px"><tr>
        <td width="30" height="30" align="center" valign="middle" bgcolor="#c9a227" style="width:30px;height:30px;border-radius:8px;font-weight:700;font-size:15px;color:#1f1a08">E</td>
        <td style="padding-left:10px;font-size:12px;font-weight:700;letter-spacing:1px;color:#334155">EASY SURFACES</td>
      </tr></table>
      <h2 style="margin:0 0 12px;font-size:22px;line-height:1.25;color:#0f172a">${escapeHtml(words.headline)}</h2>`}
      ${words.greeting ? `<p style="margin:0 0 12px;line-height:1.55;color:#334155">${escapeHtml(words.greeting)}</p>` : ''}
      ${paragraphs.map((t, i, all) => `<p style="margin:0 0 ${i < all.length - 1 ? '12' : words.actions?.length ? '8' : '16'}px;line-height:1.55;color:#334155">${boldMarks(t)}</p>`).join('')}
      ${(words.actions ?? []).map((a, i, all) => `<p style="margin:0 0 ${i === all.length - 1 ? '16' : '6'}px;line-height:1.55;color:#334155"><span style="font-weight:600;color:#0f172a">${escapeHtml(a.who)}:</span> ${escapeHtml(a.what)}</p>`).join('')}
      ${words.message ? `<p style="margin:0 0 16px;padding:12px 16px;border-left:3px solid #c9a227;background:#faf7ea;line-height:1.5;color:#1f2937">“${escapeHtml(words.message)}”</p>` : ''}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px;border:1px solid #e2e8f0;border-radius:10px;border-collapse:separate">
        ${body}
        ${words.total ? `<tr>
          <td style="padding:12px 16px;border-top:1px solid #e2e8f0;${corners(false, true, 'l')}background:#f8fafc;font-family:Inter,Arial,sans-serif;font-size:13px;color:#475569">${words.rows.length} receipts</td>
          <td align="right" style="padding:12px 16px;border-top:1px solid #e2e8f0;${corners(false, true, 'r')}background:#f8fafc;font-family:Inter,Arial,sans-serif;font-size:13px;font-weight:700;color:#0f172a">${escapeHtml(words.total)}</td>
        </tr>` : ''}
      </table>
      ${link ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td align="left" style="padding:0 0 22px">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          <td align="center" valign="middle" bgcolor="#c9a227" style="background-color:#c9a227;border-radius:10px;padding:13px 22px;font-family:Inter,Arial,sans-serif;font-size:15px;font-weight:700;color:#1f1a08"><a href="${escapeHtml(link)}" style="font-family:Inter,Arial,sans-serif;font-size:15px;font-weight:700;color:#1f1a08;text-decoration:none">${escapeHtml(words.button)}</a></td>
        </tr></table>
      </td></tr></table>` : ''}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px solid #e2e8f0;padding:14px 0 0;font-family:Inter,Arial,sans-serif;font-size:13px;line-height:1.5;color:#5a6574">Sales → Credit Card Receipts</td></tr></table>
    </td></tr></table>`;
}

/** Who of these people can't be reached: no email address, no phone with the app (names). */
export async function unreachable(ids: { email: readonly string[]; push: readonly string[] }, staff: StaffIndex, senders: ReminderSenders = {}) {
  const person = (id: string) => staff.byId.get(id) as Person | undefined;
  const noEmail = ids.email.filter((id) => !String(person(id)?.email ?? '').trim()).map((id) => nameOfPerson(person(id)));
  let noPhone: string[] = [];
  if (ids.push.length) {
    try {
      const withPhone = new Set(await (senders.phonesOf ?? defaultPhonesOf)([...ids.push]));
      noPhone = ids.push.filter((id) => !withPhone.has(id)).map((id) => nameOfPerson(person(id)));
    } catch (err) {
      console.error('Receipt reminders: could not read phones:', (err as Error)?.message || err);
    }
  }
  return { noEmail, noPhone };
}

/**
 * Sends the emails (one per cardholder's receipts and the same people: To the people who have to act, Cc the rest and the sender)
 * and each person's push.
 * Every email and push is independent (one failing never stops the rest); resolves to how many emails and pushes were handed
 * over, who was tried and not reached, and whether the sender's copy went out. If a shared email is refused (one bad address
 * can make a mail service refuse the whole message) each person is tried on their own, the sender copied on the first that gets through.
 */
export async function deliverReminders(items: readonly ReminderItem[], staff: StaffIndex, {
  senderName = '', senderEmail = '', message = '', link = '', senders = {}
}: { senderName?: string; /** Copied once on each shared email, so the sender sees what went out (Send reminder only). */ senderEmail?: string; message?: string; link?: string; senders?: SharedEmailSenders } = {}) {
  const sendEmail = senders.sendEmail ?? realSendEmail;
  const sendPush = senders.sendPush ?? sendPushToUsers;
  const url = link || (siteBase() ? `${siteBase()}${RECEIPTS_PATH}` : '');
  const copyTo = senderEmail.trim();
  let emails = 0, pushes = 0, copied = false;
  /** People something was tried for, and the ones it got through to. */
  const tried = new Set<string>(), delivered = new Set<string>();
  const addressOf = (id: string) => String(staff.byId.get(id)?.email ?? '').trim();

  const attempt = async (to: string | string[], subject: string, html: string, cc: string | string[]) => {
    const label = Array.isArray(to) ? to.join(', ') : to;
    try {
      const r = await sendEmail({ to, subject, html, defaultSenderName: SENDER_NAME, kind: 'receipt_reminder', ...((Array.isArray(cc) ? cc.length : cc) ? { cc } : {}) });
      if (r?.success === false) { console.error(`⚠️ Receipt reminder email to ${label} failed: ${r.error ?? ''}`); return false; }
      return true;
    } catch (err) {
      console.error(`⚠️ Receipt reminder email to ${label} threw:`, (err as Error)?.message || err);
      return false;
    }
  };
  const one = <T,>(list: T[]) => (list.length === 1 ? list[0]! : list);

  const emailGroups = groupForEmail(items).map(async (g) => {
    // The people it goes to, with an address, then the people it only copies. One entry per address (a shared mailbox gets it once).
    const withAddress = g.to.filter((id) => addressOf(id));
    if (!withAddress.length) return;
    const words = reminderGroupEmailWords({ holderId: g.holderId, recipientIds: withAddress, items: g.items, senderName, message, staff });
    const seen = new Map<string, { address: string; ids: string[] }>();
    const entries = (ids: string[]) => {
      const out: { address: string; ids: string[] }[] = [];
      for (const id of ids) {
        tried.add(id);
        const address = addressOf(id);
        const known = seen.get(address.toLowerCase());
        if (known) { known.ids.push(id); continue; }
        const entry = { address, ids: [id] };
        seen.set(address.toLowerCase(), entry);
        out.push(entry);
      }
      return out;
    };
    const toEntries = entries(words.toIds), ccEntries = entries(words.ccIds);
    const html = reminderEmailHtml(words, url, { bare: true });
    // The sender is copied once, unless they are already on it.
    const senderOnIt = copyTo && seen.has(copyTo.toLowerCase());
    const ccAll = [...ccEntries.map((c) => c.address), ...(copyTo && !senderOnIt ? [copyTo] : [])];
    const markDone = (entry: { ids: string[] }) => entry.ids.forEach((id) => delivered.add(id));
    if (await attempt(one(toEntries.map((e) => e.address)), words.subject, html, one(ccAll))) {
      emails++; [...toEntries, ...ccEntries].forEach(markDone); if (copyTo && !senderOnIt) copied = true;
      return;
    }
    const everyone = [...toEntries, ...ccEntries];
    if (everyone.length === 1) return;
    // Refused as a whole: each person on their own, so one bad address doesn't cost everyone the reminder.
    let ccPending = copyTo && !senderOnIt ? copyTo : '';
    for (const p of everyone) {
      if (await attempt(p.address, words.subject, html, ccPending)) { emails++; markDone(p); if (ccPending) { copied = true; ccPending = ''; } }
    }
  });

  const pushBatches = groupByRecipient(items).filter((b) => b.push.length).map(async (b) => {
    tried.add(b.userId);
    try {
      const r = await sendPush([b.userId], reminderPushWords({ readerId: b.userId, items: b.push, senderName, staff }));
      // Review 2026-11-30: handing it to the sender isn't delivering it — it counts only when a phone accepted it (`sent`);
      // no registered phone, push not set up, or every phone refusing leaves the person unreached.
      if (r && r.sent > 0) { pushes++; delivered.add(b.userId); }
      else console.error(`⚠️ Receipt reminder push to ${b.userId} reached no phone (sent ${r?.sent ?? 0}, failed ${r?.failed ?? 0}${r?.configured === false ? ', push not set up' : ''})`);
    } catch (err) {
      console.error('⚠️ Receipt reminder push threw:', (err as Error)?.message || err);
    }
  });

  await Promise.all([...emailGroups, ...pushBatches]);
  return { emails, pushes, copied, failed: [...tried].filter((id) => !delivered.has(id)) };
}
