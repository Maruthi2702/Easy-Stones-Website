import mongoose from 'mongoose';
import * as staffData from '../db/staff/index.ts';
import { staffWithPermissions } from '../services/rolePermissions.ts';
import * as reminderData from '../db/cardReceipts/reminders.ts';
import { areaOn } from '../db/appDb.ts';
import { readSetting } from '../db/settings/index.ts';
import { deliverReminders, type SharedEmailSenders } from '../services/receiptReminders.ts';
import {
  AUTOMATIC_BY, STAFF_FIELDS, dueMissingReminders, groupByRecipient, idOf, missingRecipients, nameOfPerson, reminderHistory, staffIndex,
  type Person, type ReminderExpense, type ReminderItem
} from '../utils/receiptReminders.ts';

/**
 * Missing-receipt reminders (owner, 2026-11-23; rules in src/utils/receiptReminders.ts): every hour, each Missing
 * row 48 h old gets the day-2 reminder and 72 h old the day-3 one, once each. The receipt is stamped **before**
 * anything is sent (a guarded write, so two servers or a crash mid-send never send twice), then each person gets
 * each cardholder's receipts go in ONE email to the people the stage names (holder, managers, Accounting…), and each person gets one push.
 */
export type ReminderJobDeps = {
  listMissing?: () => Promise<ReminderExpense[]>;
  findStaff?: () => Promise<Person[]>;
  markReminded?: typeof reminderData.markReminded;
  senders?: SharedEmailSenders;
  /** Whether the databases are up; a run before that does nothing. */
  ready?: () => boolean;
};

/** MongoDB connected when anything the job reads is still on it, and Postgres configured when anything is there. */
const databasesReady = () => {
  const areas = [areaOn('card_receipts'), areaOn('staff')];
  if (areas.includes('mongo') && mongoose.connection.readyState !== 1) return false;
  return !areas.includes('postgres') || Boolean(process.env.DATABASE_URL);
};

export type ReminderRun = { due: number; reminded: number; day2: number; day3: number; people: number; emails: number; pushes: number; skipped?: string };

let running = false;

export async function runMissingReceiptReminders(now: Date = new Date(), deps: ReminderJobDeps = {}): Promise<ReminderRun> {
  const out: ReminderRun = { due: 0, reminded: 0, day2: 0, day3: 0, people: 0, emails: 0, pushes: 0 };
  if (!(deps.ready ?? databasesReady)()) return { ...out, skipped: 'database not ready' };
  if (running) return { ...out, skipped: 'already running' };
  running = true;
  try {
    const list = await (deps.listMissing ?? (reminderData.listMissingForReminders as () => Promise<ReminderExpense[]>))();
    const due = dueMissingReminders(list, now);
    out.due = due.length;
    if (!due.length) return out;
    const staff = staffIndex(await (deps.findStaff ?? (() => staffWithPermissions(STAFF_FIELDS) as Promise<Person[]>))());
    const mark = deps.markReminded ?? reminderData.markReminded;
    const items: ReminderItem[] = [];
    // What each item stamped, so a receipt nobody could be reached about can be freed again.
    const stamped = new Map<ReminderItem, { stamps: Record<string, string>; key: string; at: string }>();
    for (const d of due) {
      const who = missingRecipients(d, staff);
      if (!who.email.length && !who.push.length) continue;
      const names = [...new Set([...who.email, ...who.push])].map((id) => nameOfPerson(staff.byId.get(id)));
      const line = reminderHistory({ byName: AUTOMATIC_BY, names, email: who.email.length > 0, push: who.push.length > 0, stage: d.stage });
      // Stamp first: a guard on the stamp's own key means a second run (or server) finds it done and sends nothing.
      const marked = await mark(idOf(d.expense), d.stamps as Record<string, string>, { at: now, ...line },
        { key: d.stage === 'day3' ? 'missing3At' : 'missing2At' });
      if (!marked) continue;
      const item: ReminderItem = { expense: d.expense, stage: d.stage, email: who.email, push: who.push };
      const key = d.stage === 'day3' ? 'missing3At' : 'missing2At';
      stamped.set(item, { stamps: d.stamps as Record<string, string>, key, at: String((d.stamps as Record<string, string>)[key]) });
      items.push(item);
      out[d.stage]++;
    }
    out.reminded = items.length;
    const batches = groupByRecipient(items);
    out.people = batches.length;
    const sent = await deliverReminders(items, staff, { senders: deps.senders })
      .catch((err) => {
        console.error('Missing-receipt reminders delivery failed:', (err as Error)?.message || err);
        return { emails: 0, pushes: 0, copied: false, failed: items.flatMap((i) => [...i.email, ...i.push]) };
      });
    out.emails = sent.emails;
    out.pushes = sent.pushes;
    // A reminder nobody was reached with isn't "sent" (review 2026-12-12, R6): its stamps are taken back — only if they are still the
    // ones this run wrote — so the next hourly run tries again. One person reached is enough to keep it stamped (at-most-once for them).
    const failed = new Set(sent.failed);
    for (const item of items) {
      const targets = [...new Set([...item.email, ...item.push])];
      if (targets.some((t) => !failed.has(t))) continue;
      const mine = stamped.get(item)!;
      const cleared = Object.fromEntries(Object.keys(mine.stamps).map((k) => [k, '']));
      const freed = await mark(idOf(item.expense), cleared,
        { at: now, by: AUTOMATIC_BY, action: 'reminder not delivered', changes: 'Could not be sent — it will be tried again' },
        { key: mine.key, equals: mine.at }).catch(() => false);
      if (freed) { out.reminded--; if (item.stage === 'day2' || item.stage === 'day3') out[item.stage]--; }
    }
    return out;
  } catch (err) {
    console.error('Missing-receipt reminders failed:', (err as Error)?.message || err);
    return out;
  } finally {
    running = false;
    console.log(`🧾 Missing-receipt reminders: ${out.due} due · ${out.reminded} reminded (day 2: ${out.day2}, day 3: ${out.day3}) · ${out.people} people · ${out.emails} emails · ${out.pushes} pushes`);
  }
}

/**
 * Automatic reminders are OFF until someone with Manage cards turns the switch on (Credit Card Receipts → Cards;
 * owner, 2026-11-23: the first run after the deploy emailed every cardholder with an old Missing row). The setting is
 * read on every tick, so no restart is needed. Send reminder (by hand) is unaffected.
 */
export const AUTO_REMINDERS_KEY = 'cardReceiptAutoReminders';
export const automaticRemindersOn = async () => (await readSetting(AUTO_REMINDERS_KEY)) === true;

/** One hourly check: runs the reminders only while the owner's automatic-reminders switch is on. The Lambda job calls this too. */
export async function tick(): Promise<ReminderRun | null> {
  try {
    if (await automaticRemindersOn()) return await runMissingReceiptReminders();
  } catch (err) { console.error('Missing-receipt reminders check failed:', (err as Error)?.message || err); }
  return null;
}

export function startMissingReceiptReminders() {
  setTimeout(() => { void tick(); }, 5 * 60 * 1000).unref();
  setInterval(() => { void tick(); }, 60 * 60 * 1000).unref();
}
