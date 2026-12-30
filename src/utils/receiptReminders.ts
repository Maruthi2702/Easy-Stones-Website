/**
 * Card receipt reminders (owner, 2026-11-23). Pure rules, shared by the hourly job
 * (src/jobs/missingReceiptReminders.ts), the Send reminder route (src/routes/cardReceiptReminders.ts) and the
 * sender (src/services/receiptReminders.ts). Who approves is src/utils/receiptApproval.ts; never re-decided here.
 *
 *   - **Missing receipt, day 2** (48 h after the Missing row was made): email the cardholder and their branch's
 *     managers / directors (the Admins when the branch has none); push the cardholder.
 *   - **Day 3** (72 h): email and push the cardholder, the branch's managers, every Accounting member and every Admin.
 *   - Each sent once per receipt (`reminders.missing2At` / `missing3At`). A row already past 72 h when first seen gets
 *     only the day-3 one, and both stamps are set. One email per person per run, listing all their receipts.
 *   - **Send reminder** (switch `send_receipt_reminders`): one receipt or many, once per receipt per Pacific day
 *     (`reminders.lastDay`). Accounting and Admins about anyone's; managers / directors about their team's
 *     (src/utils/teamScope.ts). Never a voided or approved receipt, never to the sender.
 *   - Only active staff are reminded.
 */
import { CARD_RECEIPTS, can, formatMoney, usDate } from './cardReceipts.ts';
import {
  branchManagersOf, holderKindOf, isAccountingOnly, givesAccountingApproval, givesAnySecondApproval, givesBranchSecondApproval, isBranchManagerOf, stillNeeded,
  type ApprovalState
} from './receiptApproval.ts';
import { displayNameOf } from './salesReps.ts';
import { RECEIPTS_PATH, receiptPath } from './receiptLink.ts';
import { limitLabel } from './secondApprovalLimit.ts';

export const HOUR_MS = 60 * 60 * 1000;
export const DAY2_MS = 48 * HOUR_MS;
export const DAY3_MS = 72 * HOUR_MS;
export const REMINDER_ZONE = 'America/Los_Angeles';
/** The most receipts one Send reminder takes. */
export const MAX_REMIND_IDS = 200;
export const MAX_REMIND_MESSAGE = 300;
/** Where a reminder opens: Sales → Credit Card Receipts. */
export { RECEIPTS_PATH };
/** The name automatic reminders carry in a receipt's history. */
export const AUTOMATIC_BY = 'Easy Surfaces';
export const REMINDER_ACTION = 'sent a reminder';
/** The staff fields the job and the route read (staffData.findUsers). */
export const STAFF_FIELDS = '_id username displayName email role isActive location assignedLocations';

/** Every role that can approve receipts gets Send reminders once (server.ts ACTION_MIGRATIONS). */
export const RECEIPT_REMINDER_MIGRATION = Object.freeze([
  { from: CARD_RECEIPTS.APPROVE, grant: [CARD_RECEIPTS.REMIND] }
]);

export const REMINDER_GROUPS = ['holder', 'managers', 'accounting', 'admins', 'approvers'] as const;
export type ReminderGroup = typeof REMINDER_GROUPS[number];
export type GroupFlags = Partial<Record<ReminderGroup, boolean>>;

export type Person = {
  _id?: unknown; id?: unknown; username?: string | null; displayName?: string | null; email?: string | null;
  role?: string | null; isActive?: boolean | null; location?: string | null; assignedLocations?: string[] | null;
  /** The person's role's switches (src/services/rolePermissions.ts): who approves what is read from these, never from `role`. */
  permissions?: readonly string[] | null;
};
export type Reminders = { missing2At?: string; missing3At?: string; lastDay?: string; lastAt?: string; lastBy?: string; lastByName?: string };
/** What the rules read off an expense (the stored record). */
export type ReminderExpense = {
  _id?: unknown; id?: unknown; userId?: string | null; holderName?: string | null; merchant?: string | null; cents?: number | null;
  date?: string | null; location?: string | null; status: string; voidedAt?: unknown;
  approval?: ApprovalState['approval']; secondApproval?: ApprovalState['secondApproval']; ask?: ApprovalState['ask'];
  reminders?: Reminders | null; createdAt?: string | Date | null; addedById?: string | null;
  /** A refund / fee / refunded-charge row made from a statement line: Accounting alone approves it. */
  statementKind?: string | null;
  /** The second-approval limit saved on it when it was sent (src/utils/secondApprovalLimit.ts); missing = $150.00. */
  secondLimitCents?: number | null;
  /** The bank of the card it was charged to ('amex' | 'encore' | 'other'), when known (`withIssuers`). */
  issuer?: string | null;
};

export const idOf = (x: { _id?: unknown; id?: unknown } | null | undefined) => String(x?._id ?? x?.id ?? '');
export const nameOfPerson = (p: Person | null | undefined) => displayNameOf(p as never);
const isActive = (p: Person) => p.isActive !== false;
/** The shared `admin` login is a role, not a person (owner, 2026-12-04: never shown or reminded until they say). */
export const isSharedAdmin = (p: Person | null | undefined) => String(p?.username ?? '').trim().toLowerCase() === 'admin';
const time = (v: unknown) => (v == null || v === '' ? NaN : new Date(v as string).getTime());

/** The Pacific day of a moment, 'YYYY-MM-DD' (Send reminder's "once a day"). */
export const pacificDay = (now: Date) => now.toLocaleDateString('en-CA', { timeZone: REMINDER_ZONE });

// ── Automatic Missing-receipt reminders ─────────────────────────────────────

export type MissingStage = 'day2' | 'day3';
export type DueReminder = { expense: ReminderExpense; stage: MissingStage; stamps: Reminders };

/**
 * Whether this Missing row is due a reminder at `now`, and the stamps that record it. Day 3 wins when both are
 * due (an old row gets only the day-3 one, with both stamps set).
 */
export function missingStageOf(e: ReminderExpense, now: Date): { stage: MissingStage; stamps: Reminders } | null {
  if (e.status !== 'missing' || e.voidedAt || !e.userId) return null;
  const age = now.getTime() - time(e.createdAt);
  if (!Number.isFinite(age)) return null;
  const r = e.reminders || {};
  const at = now.toISOString();
  if (age >= DAY3_MS && !r.missing3At) return { stage: 'day3', stamps: r.missing2At ? { missing3At: at } : { missing2At: at, missing3At: at } };
  if (age >= DAY2_MS && !r.missing2At && !r.missing3At) return { stage: 'day2', stamps: { missing2At: at } };
  return null;
}

export const dueMissingReminders = (list: readonly ReminderExpense[], now: Date): DueReminder[] =>
  list.flatMap((expense) => {
    const due = missingStageOf(expense, now);
    return due ? [{ expense, ...due }] : [];
  });

/** Who each stage emails and pushes. Day 2's managers fall back to the Admins when the branch has none. */
export const STAGE_GROUPS: Readonly<Record<MissingStage, { email: readonly ReminderGroup[]; push: readonly ReminderGroup[] }>> = Object.freeze({
  day2: { email: ['holder', 'managers'], push: ['holder'] },
  day3: { email: ['holder', 'managers', 'accounting', 'admins'], push: ['holder', 'managers', 'accounting', 'admins'] }
});

// ── Who a group is ──────────────────────────────────────────────────────────

export type StaffIndex = { list: readonly Person[]; byId: Map<string, Person> };
export const staffIndex = (staff: readonly Person[]): StaffIndex => ({ list: staff, byId: new Map(staff.map((p) => [idOf(p), p])) });

/** The rules' view of an expense, with what the cardholder is now (their own role's switches). */
export const approvalStateOf = (e: ReminderExpense, staff: StaffIndex): ApprovalState => ({
  userId: String(e.userId ?? ''), holderKind: staff.byId.has(String(e.userId ?? '')) ? holderKindOf(staff.byId.get(String(e.userId ?? ''))) : null, location: e.location ?? '',
  cents: Number(e.cents) || 0, secondLimitCents: e.secondLimitCents ?? null, status: e.status, voided: e.voidedAt || null,
  approval: e.approval ?? null, secondApproval: e.secondApproval ?? null, ask: e.ask ?? null,
  addedById: e.addedById ? String(e.addedById) : null
});

const activeWhere = (staff: StaffIndex, test: (p: Person) => boolean) => staff.list.filter((p) => isActive(p) && !isSharedAdmin(p) && test(p)).map(idOf);

/** Who still has to approve a waiting receipt (stillNeeded): Accounting (+ Admins), the second approvers, or the person asked. */
export function approverIds(e: ReminderExpense, staff: StaffIndex): string[] {
  const s = approvalStateOf(e, staff);
  const need = stillNeeded(s);
  if (need.askedId) return [need.askedId];
  const holder = s.userId;
  const ids: string[] = [];
  const gaveSecond = String(s.secondApproval?.by ?? '');
  const gaveAccounting = String(s.approval?.by ?? '');
  if (need.accounting) ids.push(...activeWhere(staff, (p) => givesAccountingApproval(p)).filter((id) => id !== gaveSecond));
  if (need.second) {
    const admins = activeWhere(staff, (p) => givesAnySecondApproval(p));
    const managers = s.holderKind === 'staff' ? branchManagersOf(staff.list as never[], s.location, holder).map(idOf) : [];
    ids.push(...[...managers, ...admins].filter((id) => id !== gaveAccounting));
  }
  // Whoever added it for the cardholder is left out unless they're Accounting or an Admin (they may approve it).
  return ids.filter((id) => id !== holder && !(id === (s.addedById ?? '') && !givesAccountingApproval(staff.byId.get(id))));
}

/**
 * The people a set of groups means for one receipt: active staff only, never `senderId`, no repeats.
 * `managersOrAdmins`: a branch with no manager / director has the Admins instead (day 2's email).
 */
export function resolveGroups(groups: readonly ReminderGroup[] | GroupFlags, e: ReminderExpense, staff: StaffIndex,
  { senderId = '', managersOrAdmins = false, exclude = [] }: { senderId?: string; managersOrAdmins?: boolean; exclude?: readonly string[] } = {}): string[] {
  const left = new Set(exclude.map(String));
  const want = new Set<ReminderGroup>(Array.isArray(groups) ? groups : REMINDER_GROUPS.filter((g) => (groups as GroupFlags)[g]));
  const holder = String(e.userId ?? '');
  const ids: string[] = [];
  if (want.has('holder') && holder) ids.push(holder);
  if (want.has('managers')) {
    const managers = branchManagersOf(staff.list as never[], e.location, holder).map(idOf);
    ids.push(...(managers.length || !managersOrAdmins ? managers : activeWhere(staff, (p) => givesAnySecondApproval(p))));
  }
  if (want.has('accounting')) ids.push(...activeWhere(staff, (p) => isAccountingOnly(p)));
  if (want.has('admins')) ids.push(...activeWhere(staff, (p) => givesAnySecondApproval(p)));
  if (want.has('approvers')) ids.push(...approverIds(e, staff));
  const out: string[] = [];
  for (const id of ids) {
    const p = staff.byId.get(id);
    if (!id || id === String(senderId) || left.has(id) || out.includes(id) || !p || !isActive(p) || isSharedAdmin(p)) continue;
    out.push(id);
  }
  return out;
}

/** Why a receipt had nobody to remind: the sender is the only one the ticked groups hold, or nobody is in them. */
export function nobodyReason(groups: readonly ReminderGroup[] | GroupFlags, e: ReminderExpense, staff: StaffIndex, senderId: string, exclude: readonly string[] = []): string {
  const withSender = resolveGroups(groups, e, staff);
  if (exclude.length && resolveGroups(groups, e, staff, { senderId }).length && !resolveGroups(groups, e, staff, { senderId, exclude }).length) {
    return 'Everyone in the groups you picked was taken out.';
  }
  if (withSender.length && withSender.every((id) => id === String(senderId))) {
    return 'You’re the only person in the groups you picked, and a reminder never goes to the person who sends it.';
  }
  return 'Nobody to remind.';
}

/** Names of who each group means, for one or more receipts, never the sender: what the form shows before sending. */
export function previewGroups(expenses: readonly ReminderExpense[], staff: StaffIndex, senderId: string): Record<ReminderGroup, { names: string[]; ids: string[]; self: boolean }> {
  const out = {} as Record<ReminderGroup, { names: string[]; ids: string[]; self: boolean }>;
  for (const g of REMINDER_GROUPS) {
    const ids = new Set<string>();
    for (const e of expenses) for (const id of resolveGroups([g], e, staff)) ids.add(id);
    const others = [...ids].filter((id) => id !== String(senderId));
    out[g] = {
      ids: others,
      names: others.map((id) => nameOfPerson(staff.byId.get(id))),
      self: ids.has(String(senderId))
    };
  }
  return out;
}

/**
 * What the form needs beyond the names: the one branch all these receipts belong to ('' when several), and whether every
 * cardholder is an Admin — a branch manager neither approves nor oversees an Admin's receipt, so the form leaves that group out.
 */
export function previewMeta(expenses: readonly ReminderExpense[], staff: StaffIndex): { branch: string; adminHolder: boolean } {
  const branches = new Set(expenses.map((e) => String(e.location ?? '').trim()));
  const holders = expenses.map((e) => staff.byId.get(String(e.userId ?? '')));
  return {
    branch: branches.size === 1 ? [...branches][0]! : '',
    adminHolder: expenses.length > 0 && holders.every((h) => !!h && holderKindOf(h) === 'admin')
  };
}

/** What to call a person in the answer, from what their switches let them do; Cardholder for one who holds a receipt just reminded about. */
export function reachedLabel(p: Person | undefined, holdsOne: boolean): string {
  if (holdsOne) return 'Cardholder';
  return givesAnySecondApproval(p) ? 'Admin' : givesAccountingApproval(p) ? 'Accounting' : givesBranchSecondApproval(p) ? 'Branch manager' : 'Staff';
}

/** A Missing row's people for its stage: { email, push } ids. A cardholder who is an Admin is never reminded (their charge waits for Accounting). */
export function missingRecipients(due: DueReminder, staff: StaffIndex): { email: string[]; push: string[] } {
  const holder = staff.byId.get(String(due.expense.userId ?? ''));
  if (holder && holderKindOf(holder) === 'admin') return { email: [], push: [] };
  const groups = STAGE_GROUPS[due.stage];
  return {
    email: resolveGroups(groups.email, due.expense, staff, { managersOrAdmins: due.stage === 'day2' }),
    push: resolveGroups(groups.push, due.expense, staff, { managersOrAdmins: due.stage === 'day2' })
  };
}

// ── One batch per person ────────────────────────────────────────────────────

export type ReminderItem = { expense: ReminderExpense; stage: MissingStage | 'manual'; email: readonly string[]; push: readonly string[] };
export type RecipientBatch = { userId: string; email: ReminderItem[]; push: ReminderItem[] };

/** Each person once, with the receipts they get by email and by push (one email and one push per person per run). */
export function groupByRecipient(items: readonly ReminderItem[]): RecipientBatch[] {
  const by = new Map<string, RecipientBatch>();
  const of = (id: string) => by.get(id) ?? (by.set(id, { userId: id, email: [], push: [] }), by.get(id)!);
  for (const item of items) {
    for (const id of item.email) of(id).email.push(item);
    for (const id of item.push) of(id).push.push(item);
  }
  return [...by.values()];
}

/**
 * One email for each cardholder and the same set of people (owner, 2026-12-09: a reminder was going out as a separate email to
 * the holder and to every manager / Accounting person; it is now ONE email to all of them). A cardholder's receipts that go to
 * the same people share an email, so nobody sees another cardholder's receipts; the holder is first in the To line.
 * Receipts that go to nobody by email are left out (push is grouped separately, per person).
 */
export type EmailGroup = { holderId: string; to: string[]; items: ReminderItem[] };
export function groupForEmail(items: readonly ReminderItem[]): EmailGroup[] {
  const by = new Map<string, EmailGroup>();
  for (const item of items) {
    const holderId = String(item.expense.userId ?? '');
    const people = [...new Set(item.email)];
    if (!people.length) continue;
    const key = `${holderId}|${[...people].sort().join(',')}`;
    const to = [...people.filter((id) => id === holderId), ...people.filter((id) => id !== holderId)];
    const group = by.get(key) ?? (by.set(key, { holderId, to, items: [] }), by.get(key)!);
    group.items.push(item);
  }
  return [...by.values()];
}

// ── Send reminder (by hand) ─────────────────────────────────────────────────

export type Sender = Person & { permissions?: readonly string[] | null };
/** The sender's team: '*' (everyone) or the ids on it (src/services/teamDirectory.ts teamOfRequest). */
export type Team = '*' | ReadonlySet<string>;

/**
 * Who a sender may add to a reminder by hand: active staff, never themselves or the shared `admin` login. Accounting and
 * Admins may add anyone; a manager only their team (the same reach as Send Notification).
 */
export const extraCandidates = (staff: StaffIndex, senderId: string, team: Team): Person[] =>
  staff.list.filter((p) => isActive(p) && !isSharedAdmin(p) && idOf(p) !== String(senderId) && (team === '*' || team.has(idOf(p))));

/** Why `sender` may not remind about this receipt now, or ''. */
export function remindProblem(sender: Sender, e: ReminderExpense, team: Team, today: string): string {
  if (!can(sender, CARD_RECEIPTS.REMIND)) return 'You can’t send reminders.';
  if (e.voidedAt) return 'It was voided.';
  if (e.status === 'approved') return 'It’s already approved.';
  if (e.reminders?.lastDay === today) return 'A reminder was already sent today.';
  if (givesAccountingApproval(sender)) return '';
  if (givesBranchSecondApproval(sender) && (team === '*' || team.has(String(e.userId ?? '')))) return '';
  return givesBranchSecondApproval(sender) ? 'Not on your team.' : 'Not yours to remind.';
}

/** The groups the screen ticks first: the cardholder for a receipt they owe, whoever must approve one that's waiting. */
export const defaultGroupsFor = (status: string): GroupFlags => (status === 'waiting' ? { approvers: true } : { holder: true });

/** `exclude`: people (user ids) taken out of the groups ticked — a reminder never goes to them. */
export const MAX_REMIND_EXCLUDE = 200;
/** `extra`: people (user ids) added beyond the groups — each gets every receipt picked (owner, 2026-12-04). */
export const MAX_REMIND_EXTRA = 50;
export type RemindBody = { ids: string[]; to: GroupFlags; email: boolean; push: boolean; message: string; exclude: string[]; extra: string[] };

/** Checks Send reminder's body. */
export function cleanRemindBody(body: unknown): { value: RemindBody | null; problems: Record<string, string> } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const problems: Record<string, string> = {};
  const raw = Array.isArray(b.ids) ? b.ids : null;
  const ids = raw ? [...new Set(raw.map((x) => String(x ?? '').trim().toLowerCase()))] : [];
  if (!raw || !ids.length) problems.ids = 'Pick at least one receipt.';
  else if (ids.length > MAX_REMIND_IDS) problems.ids = `Pick at most ${MAX_REMIND_IDS} receipts.`;
  else if (ids.some((id) => !/^[0-9a-f]{24}$/.test(id))) problems.ids = 'A receipt id isn’t valid.';
  const toRaw = (b.to && typeof b.to === 'object' ? b.to : {}) as Record<string, unknown>;
  const to: GroupFlags = {};
  for (const g of REMINDER_GROUPS) if (toRaw[g] === true) to[g] = true;
  let extra: string[] = [];
  if (b.extra != null) {
    if (!Array.isArray(b.extra) || b.extra.some((x) => typeof x !== 'string' || !x.trim() || x.length > 64)) problems.extra = 'The people added must be a list of ids.';
    else if (b.extra.length > MAX_REMIND_EXTRA) problems.extra = `Add at most ${MAX_REMIND_EXTRA} people.`;
    else extra = [...new Set((b.extra as string[]).map((x) => x.trim()))];
  }
  if (!Object.keys(to).length && !extra.length) problems.to = 'Pick who to remind.';
  let exclude: string[] = [];
  if (b.exclude != null) {
    if (!Array.isArray(b.exclude) || b.exclude.some((x) => typeof x !== 'string' || !x.trim() || x.length > 64)) problems.exclude = 'The people taken out must be a list of ids.';
    else if (b.exclude.length > MAX_REMIND_EXCLUDE) problems.exclude = `Take out at most ${MAX_REMIND_EXCLUDE} people.`;
    else exclude = [...new Set((b.exclude as string[]).map((x) => x.trim()))];
  }
  const email = b.email === true, push = b.push === true;
  if (!email && !push) problems.how = 'Pick email, phone or both.';
  if (b.message != null && typeof b.message !== 'string') problems.message = 'The message must be text.';
  const message = typeof b.message === 'string' ? b.message.trim() : '';
  if (message.length > MAX_REMIND_MESSAGE) problems.message = `Keep the message under ${MAX_REMIND_MESSAGE} characters.`;
  return Object.keys(problems).length ? { value: null, problems } : { value: { ids, to, email, push, message, exclude, extra }, problems };
}

// ── Words ───────────────────────────────────────────────────────────────────

const clip = (s: unknown, n: number) => { const t = String(s ?? '').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
/** The bank's name as staff say it ("Amex", "Encore"); nothing for a kind we don't name. */
export const bankNameOf = (e: ReminderExpense) => (e.issuer === 'amex' ? 'Amex' : e.issuer === 'encore' ? 'Encore' : '');
const merchantOf = (e: ReminderExpense) => clip(e.merchant, 60) || 'A charge';
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Names for a history line: "Maria Lopez, Dana Whitfield +3 more". */
export function namesLine(names: readonly string[], max = 4) {
  const shown = names.slice(0, max).join(', ');
  return names.length > max ? `${shown} +${names.length - max} more` : shown;
}

/** How it went: "email + phone", "email", "phone". */
export const channelsLine = (email: boolean, push: boolean) => [email && 'email', push && 'phone'].filter(Boolean).join(' + ');

/** The history line a reminder leaves on a receipt: `{by} sent a reminder: {changes}`. */
export function reminderHistory({ byName, names, email, push, message = '', stage }: {
  byName: string; names: readonly string[]; email: boolean; push: boolean; message?: string; stage?: MissingStage;
}) {
  const what = stage ? `Missing receipt, day ${stage === 'day2' ? 2 : 3} · ` : '';
  const quote = message ? ` · “${clip(message, MAX_REMIND_MESSAGE)}”` : '';
  return { by: byName, action: REMINDER_ACTION, changes: `${what}to ${namesLine(names)} · ${channelsLine(email, push)}${quote}` };
}

/** Who is reading and who is on the staff list, so a waiting receipt can say which approval it needs. */
export type ReaderContext = { staff: StaffIndex; readerId: string };

/**
 * What a waiting receipt is waiting for, from the approval rules (owner, 2026-12-03): "Needs your Accounting approval",
 * "Needs your 2nd approval ($150+)" (the receipt's own limit), "Waiting for Accounting", "Waiting for a manager or Admin ($150+)", or the open
 * question. '' when nothing is outstanding (the caller then says "waiting for approval").
 */
function waitingLine(e: ReminderExpense, own: boolean, holder: string, ctx: ReaderContext) {
  const s = { ...approvalStateOf(e, ctx.staff), statementKind: e.statementKind ?? null };
  const need = stillNeeded(s);
  const subject = own ? '' : `${holder}’s receipt `;
  if (need.askedId) {
    if (need.askedId === ctx.readerId) return 'Needs your answer';
    return `${subject}${subject ? 'is waiting' : 'Waiting'} for ${clip(s.ask?.toName, 40) || 'an answer'} to answer`.trim();
  }
  if (!need.accounting && !need.second) return '';
  const reader = ctx.staff.byId.get(ctx.readerId);
  const viewer = reader && { id: ctx.readerId, permissions: reader.permissions, location: reader.location, assignedLocations: reader.assignedLocations };
  const youAccounting = need.accounting && !own && Boolean(reader) && givesAccountingApproval(reader);
  const youSecond = need.second && !own && Boolean(viewer) && (givesAnySecondApproval(reader) ||
    (s.holderKind === 'staff' && isBranchManagerOf(viewer as never, s.location)));
  if (youAccounting && youSecond) return 'Needs your approval';
  if (youAccounting) return 'Needs your Accounting approval';
  const limit = limitLabel(s.secondLimitCents);
  if (youSecond) return `Needs your 2nd approval (${limit}+)`;
  const secondWho = s.holderKind === 'staff' ? 'a manager or Admin' : 'an Admin';
  const what = need.accounting && need.second ? `Accounting and ${secondWho}` : need.accounting ? 'Accounting' : `${secondWho} (${limit}+)`;
  return `${subject}${subject ? 'is waiting' : 'Waiting'} for ${what}`;
}

/** What the reader is asked to do about one receipt. */
function needLine(e: ReminderExpense, own: boolean, holder: string, ctx?: ReaderContext) {
  switch (e.status) {
    case 'missing': return own ? 'Upload the receipt' : `${holder} hasn’t uploaded the receipt`;
    case 'draft': return own ? 'Finish it and send it for approval' : `${holder} hasn’t finished it`;
    case 'sent_back': return own ? 'Fix it and send it again' : `Sent back to ${holder}`;
    case 'waiting': return (ctx && waitingLine(e, own, holder, ctx)) || (own ? 'Waiting for approval' : `${holder}’s receipt is waiting for approval`);
    default: return '';
  }
}

/** Oldest receipt first, so the most overdue is on top (a missing date goes last; ties keep their order). */
export function oldestFirst<T extends { date?: string | null }>(list: readonly T[]): T[] {
  return list.map((e, i) => ({ e, i })).sort((a, b) => {
    const da = a.e.date ? String(a.e.date) : '9999', db = b.e.date ? String(b.e.date) : '9999';
    return da < db ? -1 : da > db ? 1 : a.i - b.i;
  }).map((x) => x.e);
}

/** Whole days since the receipt's day (Pacific), 0 for today, a future day or no date. */
export function daysOld(date: string | null | undefined, now: Date): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date ?? ''));
  const t = /^(\d{4})-(\d{2})-(\d{2})$/.exec(pacificDay(now));
  if (!m || !t) return 0;
  const days = Math.round((Date.UTC(+t[1]!, +t[2]! - 1, +t[3]!) - Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)) / 86_400_000);
  return days >= 1 ? days : 0;
}

/** "31 days" / "1 day" since the receipt's day (Pacific), '' for today, a future day or no date. */
export function ageOfDate(date: string | null | undefined, now: Date): string {
  const days = daysOld(date, now);
  return days >= 1 ? `${days} ${days === 1 ? 'day' : 'days'}` : '';
}

/** One receipt on the email: merchant, `sub` (date and days) and, when there is one, `note` (what it still needs). */
export type EmailRow = { title: string; sub: string; amount: string; note?: string };
/** Receipts of one bank, under a heading with their count and total ("Amex · 7 receipts"). */
export type BankGroup = { heading: string; amount: string; rows: EmailRow[] };
export type EmailWords = {
  subject: string; headline: string; intro: string; lines: string[]; rows: EmailRow[]; total: string; message: string; button: string;
  /** "Hi Sravan," and what each person is asked to do (reminders only; the statement notice has neither). */
  greeting?: string; actions?: { who: string; what: string }[];
  /** `intro` as paragraphs, with **bold** marks (reminders only). */
  paras?: string[];
  /** The same rows, grouped by the bank of their card (reminders only, owner 2026-12-10); absent when no receipt's bank is known. */
  groups?: BankGroup[];
};

/** "A, B and C" (up to 6 names, then "A, B, C, D, E, F and 3 others"). */
export function andList(names: readonly string[], max = 6): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length > max) { const rest = names.length - max; return `${names.slice(0, max).join(', ')} and ${rest} other${rest === 1 ? '' : 's'}`; }
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** What is still needed on a receipt, worded for everyone on the email (it is under the cardholder's name, never "your"). */
function sharedNeedLine(e: ReminderExpense, staff?: StaffIndex) {
  switch (e.status) {
    case 'missing': return 'No receipt uploaded yet';
    case 'draft': return 'Not finished yet';
    case 'sent_back': return 'Sent back for changes';
    case 'waiting': return needLine(e, true, clip(e.holderName, 40) || 'The cardholder', staff ? { staff, readerId: '' } : undefined);
    default: return '';
  }
}

/** Oldest and newest receipt day: [] with no dates, one day twice or two different days. */
const daysOf = (list: readonly ReminderExpense[]) => {
  const days = list.map((e) => String(e.date ?? '').slice(0, 10)).filter(Boolean).sort();
  return days.length ? [days[0]!, days[days.length - 1]!] as const : null;
};

/**
 * The subject (owner, 2026-12-10): "Pending CC Receipts from 11-02-2026 to 11-24-2026" ("on" one day when they share it, no range
 * with no dates). When anyone besides the cardholder gets the email the cardholder comes first — "Sravan · Pending CC Receipts …" —
 * so a manager who gets one email per cardholder can tell them apart.
 */
export function pendingSubject(holder: string, list: readonly ReminderExpense[], withName = false): string {
  const d = daysOf(list);
  const range = !d ? '' : d[0] === d[1] ? ` on ${usDate(d[0])}` : ` from ${usDate(d[0])} to ${usDate(d[1])}`;
  return `${withName ? `${holder} · ` : ''}Pending CC Receipts${range}`;
}

/**
 * Who has to DO something about a receipt (owner, 2026-12-10): the cardholder while it is missing, a draft or sent back; the people
 * who still have to approve it (or the one asked a question) while it is waiting. Everyone else on an email is only told.
 */
export function actorsOf(e: ReminderExpense, staff?: StaffIndex): string[] {
  const holder = String(e.userId ?? '');
  if (e.status === 'missing' || e.status === 'draft' || e.status === 'sent_back') return holder ? [holder] : [];
  if (e.status === 'waiting' && staff) return approverIds(e, staff);
  return [];
}

/**
 * The people an email speaks to (To) and the people who are only copied (Cc), out of everyone it goes to. To is whoever has to act on
 * at least one of the receipts; when none of the recipients does (a manager sent a missing receipt with the cardholder left out)
 * everyone is To, since they are the audience. The sender is never here: they are copied separately.
 */
export function audienceOf(recipientIds: readonly string[], items: readonly ReminderItem[], staff?: StaffIndex): { toIds: string[]; ccIds: string[] } {
  const acts = new Set(items.flatMap((i) => actorsOf(i.expense, staff)));
  const to = recipientIds.filter((id) => acts.has(id));
  if (!to.length) return { toIds: [...recipientIds], ccIds: [] };
  return { toIds: to, ccIds: recipientIds.filter((id) => !acts.has(id)) };
}

/** "Maria" for "Maria Lopez"; the whole name when two of the people share a first name. */
function greetingNames(ids: readonly string[], staff?: StaffIndex): string[] {
  const full = ids.map((id) => nameOfPerson(staff?.byId.get(id))).filter(Boolean);
  const first = full.map((n) => n.split(/\s+/)[0]!);
  return new Set(first).size === first.length ? first : full;
}

export type GroupEmail = EmailWords & { toIds: string[]; ccIds: string[] };

/**
 * The ONE email a cardholder's receipts go out in, to everyone in `recipientIds` at once (the holder, managers, Accounting, Admins).
 * It speaks to whoever has to act (`audienceOf`) and only copies the rest: the cardholder is greeted when they have to upload or fix
 * something; approvers are greeted for receipts waiting on them; with both, each gets a line with their own part. (Owner, 2026-12-10.)
 */
export function reminderGroupEmailWords({ holderId, recipientIds, items, senderName = '', message = '', staff, now = new Date() }: {
  holderId: string; recipientIds: readonly string[]; items: readonly ReminderItem[]; senderName?: string; message?: string; staff?: StaffIndex; now?: Date;
}): GroupEmail {
  const list = oldestFirst(items.map((i) => i.expense));
  const n = list.length;
  const one = list[0]!;
  const holder = clip(one.holderName, 40) || nameOfPerson(staff?.byId.get(holderId)) || 'The cardholder';
  const { toIds, ccIds } = audienceOf(recipientIds, items, staff);
  const manual = items.every((i) => i.stage === 'manual');
  const late = items.some((i) => i.stage === 'day3');
  const allMissing = list.every((e) => e.status === 'missing');
  const allWaiting = list.every((e) => e.status === 'waiting');
  const holderActs = toIds.includes(holderId);
  const others = toIds.filter((id) => id !== holderId);
  // Which banks the receipts are on ("Amex", "Amex and Encore"); no bank is claimed for a card we don't know.
  const banks = ['Amex', 'Encore'].filter((b) => list.some((e) => bankNameOf(e) === b));
  const bankWords = banks.length ? `${andList(banks)} ` : '';
  const receipts = n === 1 ? `${bankWords}CC Receipt` : `${n} ${bankWords}CC Receipts`;
  const perBank = andList(banks.map((b) => `${list.filter((e) => bankNameOf(e) === b).length} on ${b}`));
  const d = daysOf(list);
  const range = !d ? '' : d[0] === d[1] ? ` from ${usDate(d[0])}` : ` from ${usDate(d[0])} to ${usDate(d[1])}`;
  const sent = manual && senderName ? `${senderName} sent a reminder.` : '';
  const sentAbout = manual && senderName ? `${senderName} sent a reminder about` : 'This is about';
  const actions: { who: string; what: string }[] = [];
  // The opening words, a paragraph each; **…** is bold (the count, bank and "CC Receipts" — owner, 2026-12-11).
  let paras: string[];
  if (holderActs && !others.length) {
    const verb = !manual && allMissing ? `${n === 1 ? 'has' : 'have'} had no receipt for ${late ? 'three days' : 'two days'}` : `${n === 1 ? 'is' : 'are'} still pending`;
    const ask = allMissing ? `Please upload ${n === 1 ? 'it' : 'them'} in Credit Card Receipts.` : 'The list shows what each one needs.';
    if (manual && allMissing && senderName) {
      // "You have 10 CC Receipts still pending …: 7 on Amex and 3 on Encore." — the split only when both banks are on it.
      const have = banks.length > 1 ? `You have **${n} CC Receipts** still pending${range}: ${perBank}.` : `You have **${receipts}** still pending${range}.`;
      paras = [`${senderName} sent you a reminder.`, have, ask];
    } else {
      paras = [sent, `Your **${receipts}**${range} ${verb}.`, ask].filter(Boolean);
    }
  } else if (!holderActs) {
    const state = allWaiting ? 'waiting for approval' : allMissing ? 'missing a receipt' : 'still pending';
    paras = [sent, `${holder}’s **${receipts}**${range} ${n === 1 ? 'is' : 'are'} ${state}.`].filter(Boolean);
  } else {
    paras = [`${sentAbout} ${holder}’s **${receipts}**${range}.`];
    const count = (id: string) => list.filter((e) => actorsOf(e, staff).includes(id)).length;
    const mine = list.filter((e) => actorsOf(e, staff).includes(holderId));
    const first = greetingNames([holderId], staff)[0] ?? holder;
    actions.push({ who: first, what: mine.every((e) => e.status === 'missing')
      ? (mine.length === 1 ? 'please upload the receipt that is missing.' : `please upload the ${mine.length} with no receipt.`)
      : (mine.length === 1 ? 'please fix the one that needs you.' : `please fix the ${mine.length} that need you.`) });
    // Approvers with the same number of receipts share a line.
    const byCount = new Map<number, string[]>();
    for (const id of others) byCount.set(count(id), [...(byCount.get(count(id)) ?? []), id]);
    for (const [c, ids] of byCount) actions.push({ who: andList(greetingNames(ids, staff)), what: c === 1 ? 'please review the receipt waiting for approval.' : `please review the ${c} waiting for approval.` });
  }
  const intro = paras.join(' ').replace(/\*\*/g, '');
  const greeting = `Hi ${andList(greetingNames(toIds, staff))},`;
  const rowOf = (e: ReminderExpense): EmailRow => ({
    title: merchantOf(e),
    sub: [e.date ? usDate(String(e.date)) : '', ageOfDate(e.date, now)].filter(Boolean).join(' · '),
    note: sharedNeedLine(e, staff),
    amount: formatMoney(Number(e.cents) || 0)
  });
  const rows = list.map(rowOf);
  // Grouped by bank (Amex, Encore, then any other card), each with its count and total; oldest first inside a group.
  const bankOrder = ['Amex', 'Encore', ''];
  const groups: BankGroup[] = list.some((e) => bankNameOf(e))
    ? bankOrder.map((bank) => {
      const inBank = list.filter((e) => bankNameOf(e) === bank);
      const total = formatMoney(inBank.reduce((sum, e) => sum + (Number(e.cents) || 0), 0));
      return { heading: `${bank || 'Other cards'} · ${plural(inBank.length, 'receipt')}`, amount: total, rows: inBank.map(rowOf) };
    }).filter((g) => g.rows.length)
    : [];
  return {
    subject: pendingSubject(holder, list, recipientIds.some((id) => id !== holderId)),
    headline: n === 1 ? `${holder}’s card receipt needs attention` : `${holder}: ${plural(n, 'card receipt')} need attention`,
    greeting, intro, paras, actions, lines: rows.map((r) => `${r.title} · ${r.amount} — ${[r.sub, r.note].filter(Boolean).join(' · ')}`), rows, ...(groups.length ? { groups } : {}),
    total: n > 1 ? formatMoney(list.reduce((sum, e) => sum + (Number(e.cents) || 0), 0)) : '',
    message: clip(message, MAX_REMIND_MESSAGE), button: !holderActs && allWaiting ? 'Review receipts' : 'Open Credit Card Receipts',
    toIds, ccIds
  };
}

/** The push one person gets: title and body (opens Credit Card Receipts). */
export function reminderPushWords({ readerId, items, senderName = '', staff }: { readerId: string; items: readonly ReminderItem[]; senderName?: string; staff?: StaffIndex }) {
  const list = items.map((i) => i.expense);
  const ctx = staff ? { staff, readerId } : undefined;
  const manual = items.every((i) => i.stage === 'manual');
  const late = items.some((i) => i.stage === 'day3');
  const title = manual ? 'Receipt reminder' : late ? 'Receipt still missing' : 'Missing receipt';
  if (list.length === 1) {
    const e = list[0]!;
    const own = String(e.userId ?? '') === readerId;
    const what = `${merchantOf(e)}${bankNameOf(e) ? ` (${bankNameOf(e)})` : ''} · ${formatMoney(Number(e.cents) || 0)}${e.date ? ` on ${usDate(String(e.date))}` : ''}`;
    const need = needLine(e, own, clip(e.holderName, 40) || 'The cardholder', ctx);
    return { title, body: clip(`${what}${need ? ` — ${need}` : ''}${manual && senderName ? ` (from ${senderName})` : ''}`, 220), path: receiptPath(idOf(e)) };
  }
  const own = list.every((e) => String(e.userId ?? '') === readerId);
  const from = manual && senderName ? ` (from ${senderName})` : '';
  const body = own && list.every((e) => e.status === 'missing')
    ? `${plural(list.length, 'charge')} need a receipt${from}`
    : `${plural(list.length, 'card receipt')} need attention${from}`;
  return { title, body, path: RECEIPTS_PATH };
}

/**
 * The notice a cardholder gets when a bank statement upload has just made Missing receipt rows for them (owner, 2026-11-26):
 * one email and one push listing the charges. Sent only while the automatic-reminders switch is on.
 */
export type NoticeCharge = { date: string; merchant: string; cents: number; /** The Missing receipt row, so a push about one charge opens it. */ id?: string };
export function statementNoticeWords(charges: readonly NoticeCharge[]): { email: EmailWords; push: { title: string; body: string; path: string } } {
  const n = charges.length;
  const first = charges[0]!;
  const single = `${clip(first.merchant, 60) || 'A charge'} ${formatMoney(Number(first.cents) || 0)}`;
  const rows = charges.map((c) => ({ title: clip(c.merchant, 60) || 'A charge', sub: [c.date ? usDate(String(c.date)) : '', 'Upload the receipt'].filter(Boolean).join(' · '), amount: formatMoney(Number(c.cents) || 0) }));
  const email: EmailWords = {
    subject: n === 1 ? `Receipt needed: ${single}` : `Receipts needed: ${plural(n, 'card charge')}`,
    headline: n === 1 ? 'A card charge needs your receipt' : `${plural(n, 'card charge')} need your receipts`,
    intro: `${n === 1 ? 'This charge' : 'These charges'} on your company card showed up on the latest statement and ${n === 1 ? 'has' : 'have'} no receipt yet. Upload ${n === 1 ? 'it' : 'them'} in Credit Card Receipts.`,
    lines: charges.map((c) => [c.date ? usDate(String(c.date)) : '', clip(c.merchant, 60) || 'A charge', formatMoney(Number(c.cents) || 0)].filter(Boolean).join(' · ')),
    rows, total: n > 1 ? formatMoney(charges.reduce((sum, c) => sum + (Number(c.cents) || 0), 0)) : '', message: '', button: 'Open Credit Card Receipts'
  };
  const push = {
    title: 'Receipt needed',
    body: n === 1 ? clip(`${single}${first.date ? ` on ${usDate(String(first.date))}` : ''} needs a receipt`, 220) : `${plural(n, 'card charge')} need a receipt`,
    path: n === 1 ? receiptPath(first.id) : RECEIPTS_PATH
  };
  return { email, push };
}

/**
 * A later bank upload changed charges this person's receipts answer (2026-12-17, src/utils/chargeChange.ts): one email and one push
 * asking them to verify. Sent only while the automatic-reminders switch is on (statementNotice.ts).
 */
export type ChangedCharge = { /** The receipt the charge answers, so a push about one change opens it. */ expenseId?: string; merchant: string; receiptDate: string; receiptCents: number; nowDate: string; nowCents: number };
export function changedChargesNoticeWords(changes: readonly ChangedCharge[]): { email: EmailWords; push: { title: string; body: string; path: string } } {
  const n = changes.length;
  const first = changes[0]!;
  const name = (c: ChangedCharge) => clip(c.merchant, 60) || 'A charge';
  const was = (c: ChangedCharge) => `${formatMoney(Number(c.receiptCents) || 0)}${c.receiptDate ? ` on ${usDate(String(c.receiptDate))}` : ''}`;
  const now = (c: ChangedCharge) => `${formatMoney(Number(c.nowCents) || 0)}${c.nowDate ? ` on ${usDate(String(c.nowDate))}` : ''}`;
  const rows = changes.map((c) => ({ title: name(c), sub: `Your receipt: ${was(c)} · The bank now: ${now(c)}`, amount: formatMoney(Number(c.nowCents) || 0) }));
  const email: EmailWords = {
    subject: n === 1 ? `Please verify: ${name(first)} changed on the statement` : `Please verify: ${plural(n, 'card charge')} changed on the statement`,
    headline: n === 1 ? 'A charge on your card changed' : `${plural(n, 'card charge')} on your card changed`,
    intro: `The bank's latest statement shows ${n === 1 ? 'a different amount or day for a charge' : 'a different amount or day for these charges'} you already have a receipt for. Open ${n === 1 ? 'it' : 'each one'} in Credit Card Receipts and accept the bank's figures, or say it isn't that charge.`,
    lines: changes.map((c) => `${name(c)} · your receipt ${was(c)} · bank now ${now(c)}`),
    rows, total: '', message: '', button: 'Open Credit Card Receipts'
  };
  const push = {
    title: 'Please verify a charge',
    body: n === 1 ? clip(`${name(first)} changed on the statement: ${now(first)}`, 220) : `${plural(n, 'card charge')} changed on the statement`,
    path: n === 1 ? receiptPath(first.expenseId) : RECEIPTS_PATH
  };
  return { email, push };
}
