/**
 * Card receipt reminders as one daily digest per person (owner, 2026-12-01; design: claude.ai artifacts **Card Receipt
 * Reminders** https://claude.ai/artifact/D6LQyQLy1Kqdn9xCeyrotr and **Receipt Reminder Messages**
 * https://claude.ai/artifact/D7KqN5xyExfDwCcreQsXiY). Pure rules: nothing here sends, reads a database or looks at a clock.
 * Who approves is `receiptApproval.ts`, who a group means is `receiptReminders.ts`; neither is re-decided here.
 *
 *   - **Quiet rules.** Monday to Friday only, 8:00–12:59 on the person's branch clock, nothing on a day they logged time off.
 *     A reminder that falls on a weekend is not lost: every rule below is "due and not yet sent", so it goes out on Monday.
 *   - **A charge with no receipt (Missing).** Cardholder: day 2, day 3, then every 3rd working day until it is done.
 *     Branch managers (the Admins when the branch has none): day 2 and day 3. Accounting and Admins: day 3. Then a Monday
 *     summary for managers (their branches) and Accounting / Admins (every branch).
 *   - **Sent back.** Cardholder: day 1, day 3, then every 3rd working day. Branch managers: once, from day 5.
 *   - **Waiting for approval.** Whoever still has to approve (`approverIds`): every working morning once it has waited 2 days;
 *     the Admins too from 4 days. The person asked a question: every working morning from 1 day.
 *   - **Month end.** Accounting and Admins get the counts on the last working day of the month (email only).
 *   - One digest per person per day: a person's rows are merged, capped at `MAX_ROWS` with a "more" count.
 *
 * Ages are calendar days on the person's own branch clock. The spacing after day 3 is in working days.
 * Each audience of a Missing / Sent back receipt keeps its own stamp on the receipt (`reminders.digestOn/N`, `mgrOn/N`,
 * `acctOn/N`, with `digestKind`), so a person in another time zone, or a weekend, never makes another audience miss theirs;
 * the stamps a receipt carried before the digest (`missing2At`, `missing3At`) count as already sent, so switching this on
 * does not announce old receipts a second time.
 */
import { branchZone } from '../config/branches.ts';
import { holderKindOf, givesAccountingApproval, givesAnySecondApproval, givesBranchSecondApproval, stillNeeded } from './receiptApproval.ts';
import {
  approvalStateOf, approverIds, idOf, nameOfPerson, resolveGroups, staffIndex,
  type Person, type ReminderExpense, type Reminders, type StaffIndex
} from './receiptReminders.ts';
import { workLocationsOf } from './teamScope.ts';

// ── The numbers the owner set ───────────────────────────────────────────────

export const WINDOW_FROM_HOUR = 8;
export const WINDOW_UNTIL_HOUR = 12;
/** The most receipts one digest lists; the rest are counted ("and 14 more"). */
export const MAX_ROWS = 10;
export const MISSING_STEPS = [2, 3] as const;
export const MISSING_ACCOUNTING_STEPS = [3] as const;
export const SENT_BACK_STEPS = [1, 3] as const;
export const SENT_BACK_MANAGER_STEPS = [5] as const;
/** After the last step the cardholder is reminded again every this many working days. */
export const REPEAT_WORKING_DAYS = 3;
export const APPROVER_FROM_DAYS = 2;
export const ADMIN_FROM_DAYS = 4;
export const QUESTION_PUSH_DAYS = 1;
export const QUESTION_EMAIL_DAYS = 3;
/** A Monday summary counts a Missing receipt from its day 3 and a waiting one from 2 days. */
export const SUMMARY_MISSING_DAYS = 3;
export const SUMMARY_WAITING_DAYS = 2;
export const SUMMARY_WEEKDAY = 1;

// ── Days ────────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;
const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
/** 0 = Sunday … 6 = Saturday, of a 'YYYY-MM-DD' day. */
export const weekdayOf = (day: string) => new Date(ms(day)).getUTCDay();
export const isWorkingDay = (day: string) => { const w = weekdayOf(day); return w >= 1 && w <= 5; };
export const shiftDay = (day: string, by: number) => new Date(ms(day) + by * DAY_MS).toISOString().slice(0, 10);
/** Whole days from `from` to `to` (negative when `to` is earlier). */
export const daysBetween = (from: string, to: string) => Math.round((ms(to) - ms(from)) / DAY_MS);
/** Working days (Monday to Friday) after `from`, up to and including `to`. */
export function workingDaysBetween(from: string, to: string) {
  let n = 0;
  for (let d = shiftDay(from, 1), i = 0; d <= to && i < 4000; d = shiftDay(d, 1), i++) if (isWorkingDay(d)) n++;
  return n;
}
/** The last Monday-to-Friday day of its month. */
export function isLastWorkingDayOfMonth(day: string) {
  if (!isWorkingDay(day)) return false;
  let next = shiftDay(day, 1);
  while (!isWorkingDay(next)) next = shiftDay(next, 1);
  return next.slice(0, 7) !== day.slice(0, 7);
}

/** The day (YYYY-MM-DD) a moment is on a clock; '' for nothing. */
export function dayIn(at: Date | string | null | undefined, zone: string) {
  const t = at ? new Date(at) : null;
  if (!t || Number.isNaN(t.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
}
export const hourIn = (at: Date, zone: string) => Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(at));

export type Clock = { zone: string; today: string; hour: number };
export const clockFor = (branch: string, now: Date): Clock => {
  const zone = branchZone(branch);
  return { zone, today: dayIn(now, zone), hour: hourIn(now, zone) };
};

/** Why a person gets nothing right now, or '' when the digest may go. */
export function quietReason({ clock, onLeave = false, enforceWindow = true }: { clock: Clock; onLeave?: boolean; enforceWindow?: boolean }):
  '' | 'weekend' | 'outside hours' | 'time off' {
  if (!isWorkingDay(clock.today)) return 'weekend';
  if (enforceWindow && (clock.hour < WINDOW_FROM_HOUR || clock.hour > WINDOW_UNTIL_HOUR)) return 'outside hours';
  return onLeave ? 'time off' : '';
}

// ── What a receipt remembers ────────────────────────────────────────────────

export type Audience = 'holder' | 'managers' | 'accounting';
export type DigestKind = 'missing' | 'sent_back';
export type DigestReminders = Reminders & {
  digestKind?: DigestKind; digestOn?: string; digestN?: number; mgrOn?: string; mgrN?: number; acctOn?: string; acctN?: number;
};
export type HistoryLine = { at?: string | Date | null; action?: string | null; changes?: string | null };
/** What the digest reads off a receipt: the reminder fields plus what it needs to date a state. */
export type DigestExpense = Omit<ReminderExpense, 'reminders'> & {
  reminders?: DigestReminders | null;
  sentBack?: { at?: string | Date | null; comment?: string | null } | null;
  history?: readonly HistoryLine[] | null;
};
export type Stamp = { on: string; n: number };

const STAMP_KEYS: Record<Audience, { on: 'digestOn' | 'mgrOn' | 'acctOn'; n: 'digestN' | 'mgrN' | 'acctN' }> = {
  holder: { on: 'digestOn', n: 'digestN' },
  managers: { on: 'mgrOn', n: 'mgrN' },
  accounting: { on: 'acctOn', n: 'acctN' }
};

/**
 * Where an audience stands on a receipt. A stamp from an earlier state (the receipt was Missing, then uploaded, then sent back,
 * or sent back a second time) does not count. A Missing receipt reminded before the digest existed counts as reminded.
 */
export function stampFor(e: DigestExpense, audience: Audience, kind: DigestKind, sinceDay: string, zone: string): Stamp {
  const r = e.reminders ?? {};
  const keys = STAMP_KEYS[audience];
  const on = String(r[keys.on] ?? '');
  const n = Number(r[keys.n]) || 0;
  if (n > 0 && on && r.digestKind === kind && on >= sinceDay) return { on, n };
  if (kind === 'missing') {
    const at3 = dayIn(r.missing3At, zone), at2 = dayIn(r.missing2At, zone);
    if (audience === 'accounting') return at3 ? { on: at3, n: 1 } : { on: '', n: 0 };
    if (at3) return { on: at3, n: 2 };
    if (at2) return { on: at2, n: 1 };
  }
  return { on: '', n: 0 };
}

/**
 * The step an audience is on after today's digest, or null when nothing is due. Steps are the ages (in days) of each
 * reminder; a receipt past several of them gets only the last (an old row is not announced twice), never twice on one day,
 * and after the last step the cardholder repeats every `REPEAT_WORKING_DAYS` working days.
 */
export function stepDue(steps: readonly number[], stamp: Stamp, age: number, today: string, repeat: boolean): number | null {
  if (stamp.n < steps.length) {
    const passed = steps.filter((s) => age >= s).length;
    if (passed <= stamp.n) return null;
    if (stamp.n > 0 && stamp.on && today <= stamp.on) return null;
    return passed;
  }
  if (!repeat || !stamp.on) return null;
  return workingDaysBetween(stamp.on, today) >= REPEAT_WORKING_DAYS ? stamp.n + 1 : null;
}

/** The day a receipt entered Waiting for approval: its last "sent for approval" or reopen, else when it was made. */
export function waitingSinceOf(e: Pick<DigestExpense, 'history' | 'createdAt'>): Date | null {
  let best: number | null = null;
  for (const h of e.history ?? []) {
    const says = String(h.action ?? '') === 'reopened' || /sent for approval/i.test(String(h.changes ?? ''));
    const t = h.at ? new Date(h.at).getTime() : NaN;
    if (says && Number.isFinite(t) && (best == null || t > best)) best = t;
  }
  if (best != null) return new Date(best);
  const made = e.createdAt ? new Date(e.createdAt) : null;
  return made && !Number.isNaN(made.getTime()) ? made : null;
}

// ── The digest ──────────────────────────────────────────────────────────────

export const SECTIONS = ['upload', 'sent_back', 'question', 'approve', 'team'] as const;
export type Section = typeof SECTIONS[number];

export type DigestRow = {
  id: string; section: Section; merchant: string; date: string; cents: number;
  holderId: string; holderName: string; location: string; ageDays: number;
  /** An approval row that still needs the Accounting approval and the second one. */
  both: boolean;
  /** The quick reason a receipt was sent back (what the email shows; a push never does). */
  note: string;
  push: boolean; email: boolean;
};
export type BranchSummary = { branch: string; missing: number; waiting: number; oldest: number; cents: number };
export type Digest = {
  personId: string; name: string; branch: string; day: string;
  /** What the email lists, capped at MAX_ROWS, oldest first inside each section. */
  rows: DigestRow[];
  /** Rows beyond the cap. */
  more: number;
  /** Every row before the cap. */
  count: number;
  counts: Record<Section, number>;
  cents: number;
  oldest: number;
  summary: BranchSummary[];
  monthEnd: { waiting: number; missing: number } | null;
  push: boolean;
  email: boolean;
};
/** What to write on a receipt once a digest holding it has reached someone in `personIds`. */
export type StampPlan = { expenseId: string; audience: Audience; patch: Record<string, string | number>; personIds: string[] };
export type Held = { personId: string; name: string; reason: 'weekend' | 'outside hours' | 'time off' };
export type BuildInput = {
  expenses: readonly DigestExpense[];
  staff: readonly Person[];
  now: Date;
  /** People who logged time off on their own today. */
  onLeave?: ReadonlySet<string>;
  /** False lists what each person would get today whatever the hour (the dry run and the Admin's preview). */
  enforceWindow?: boolean;
};
export type BuildResult = { digests: Digest[]; held: Held[]; stamps: StampPlan[] };

const isActive = (p: Person) => p.isActive !== false;
const branchOf = (p: Person | undefined) => String(workLocationsOf(p as never)[0] ?? '');
const clip = (s: unknown, n: number) => { const t = String(s ?? '').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const emptyCounts = (): Record<Section, number> => ({ upload: 0, sent_back: 0, question: 0, approve: 0, team: 0 });

export function buildDigests({ expenses, staff, now, onLeave = new Set<string>(), enforceWindow = true }: BuildInput): BuildResult {
  const idx: StaffIndex = staffIndex(staff);
  const clocks = new Map<string, Clock>();
  const clockOf = (personId: string) => {
    let c = clocks.get(personId);
    if (!c) { c = clockFor(branchOf(idx.byId.get(personId)), now); clocks.set(personId, c); }
    return c;
  };

  const rowsBy = new Map<string, Map<string, DigestRow>>();
  const plans: (StampPlan & { audienceIds: string[] })[] = [];
  const add = (personId: string, row: DigestRow) => {
    const mine = rowsBy.get(personId) ?? new Map<string, DigestRow>();
    rowsBy.set(personId, mine);
    const key = `${row.id}|${row.section}`;
    if (!mine.has(key)) mine.set(key, row);
  };
  const rowOf = (e: DigestExpense, section: Section, ageDays: number, over: Partial<DigestRow> = {}): DigestRow => ({
    id: idOf(e), section, merchant: clip(e.merchant, 60) || 'A charge', date: String(e.date ?? ''), cents: Number(e.cents) || 0,
    holderId: String(e.userId ?? ''), holderName: clip(e.holderName, 40), location: String(e.location ?? ''), ageDays,
    both: false, note: '', push: true, email: true, ...over
  });

  for (const e of expenses) {
    if (e.voidedAt || !e.userId) continue;
    const holderId = String(e.userId);
    const holder = idx.byId.get(holderId);

    if (e.status === 'missing' || e.status === 'sent_back') {
      const kind: DigestKind = e.status;
      if (kind === 'missing' && holder && holderKindOf(holder) === 'admin') continue; // an Admin's own charge waits for Accounting
      const sinceAt = kind === 'missing' ? (e.createdAt ?? null) : (e.sentBack?.at ?? null);
      const note = kind === 'sent_back' ? clip(e.sentBack?.comment, 120) : '';

      const run = (audience: Audience, ids: string[], steps: readonly number[], repeat: boolean, section: Section) => {
        if (!ids.length) return;
        const clock = clockOf(ids[0]!);
        const since = dayIn(sinceAt, clock.zone);
        if (!since) return;
        const age = Math.max(0, daysBetween(since, clock.today));
        const stamp = stampFor(e, audience, kind, since, clock.zone);
        const n = stepDue(steps, stamp, age, clock.today, repeat);
        if (n == null) return;
        // A sent-back receipt's first reminder (day 1) is a push only; every later one is a push and an email.
        const first = kind === 'sent_back' && audience === 'holder' && n === 1;
        for (const id of ids) add(id, rowOf(e, section, age, { note, push: true, email: !first }));
        const keys = STAMP_KEYS[audience];
        plans.push({ expenseId: idOf(e), audience, personIds: [], audienceIds: ids, patch: { digestKind: kind, [keys.on]: clock.today, [keys.n]: n } });
      };

      if (holder && isActive(holder)) run('holder', [holderId], kind === 'missing' ? MISSING_STEPS : SENT_BACK_STEPS, true, kind === 'missing' ? 'upload' : 'sent_back');
      const managers = resolveGroups(['managers'], e, idx, { managersOrAdmins: true }).filter((id) => id !== holderId);
      run('managers', managers, kind === 'missing' ? MISSING_STEPS : SENT_BACK_MANAGER_STEPS, false, 'team');
      if (kind === 'missing') {
        const accounting = resolveGroups(['accounting', 'admins'], e, idx).filter((id) => id !== holderId);
        run('accounting', accounting, MISSING_ACCOUNTING_STEPS, false, 'team');
      }
    }

    if (e.status === 'waiting') {
      const s = approvalStateOf(e, idx);
      const need = stillNeeded(s);
      if (need.askedId) {
        const asked = idx.byId.get(need.askedId);
        const at = e.ask?.at ?? null;
        if (asked && isActive(asked)) {
          const clock = clockOf(need.askedId);
          const since = dayIn(at, clock.zone);
          const age = since ? Math.max(0, daysBetween(since, clock.today)) : 0;
          if (since && age >= QUESTION_PUSH_DAYS) add(need.askedId, rowOf(e, 'question', age, { push: true, email: age >= QUESTION_EMAIL_DAYS }));
        }
        continue;
      }
      const waitingAt = waitingSinceOf(e);
      const ages = (id: string) => {
        const clock = clockOf(id);
        const since = dayIn(waitingAt, clock.zone);
        return since ? Math.max(0, daysBetween(since, clock.today)) : -1;
      };
      const both = need.accounting && need.second;
      const gave = new Set([String(e.approval?.by ?? ''), String(e.secondApproval?.by ?? '')].filter(Boolean));
      // An Admin may stand in for Accounting, but is only added at 4 days — unless the second approval can only be an Admin's
      // (a manager's, director's or Accounting member's receipt of $150 or more), when they are the approver from day 2.
      const adminIsTheApprover = need.second && s.holderKind !== 'staff';
      for (const id of approverIds(e, idx)) {
        const age = ages(id);
        const admin = givesAnySecondApproval(idx.byId.get(id));
        if (age >= (admin && !adminIsTheApprover ? ADMIN_FROM_DAYS : APPROVER_FROM_DAYS)) add(id, rowOf(e, 'approve', age, { both }));
      }
      for (const a of idx.list) {
        const id = idOf(a);
        if (!isActive(a) || !givesAnySecondApproval(a) || id === holderId || gave.has(id)) continue;
        const age = ages(id);
        if (age >= ADMIN_FROM_DAYS) add(id, rowOf(e, 'approve', age, { both }));
      }
    }
  }

  // Each person's digest: quiet rules first, then the rows, the Monday summary and the month-end counts.
  const digests: Digest[] = [];
  const held: Held[] = [];
  const open = expenses.filter((e) => !e.voidedAt && e.userId);
  const people = new Set<string>(rowsBy.keys());
  for (const p of idx.list) if (isActive(p) && (givesAccountingApproval(p) || givesBranchSecondApproval(p))) people.add(idOf(p));

  for (const personId of people) {
    const person = idx.byId.get(personId);
    if (!person || !isActive(person)) continue;
    const clock = clockOf(personId);
    const mine = [...(rowsBy.get(personId)?.values() ?? [])];

    const summary: BranchSummary[] = [];
    let monthEnd: Digest['monthEnd'] = null;
    const accountingSide = givesAccountingApproval(person);
    if (weekdayOf(clock.today) === SUMMARY_WEEKDAY && (accountingSide || givesBranchSecondApproval(person))) {
      const mineBranches = new Set([person.location, ...(person.assignedLocations || [])].map((l) => String(l ?? '').trim().toLowerCase()).filter((l) => l && l !== '*'));
      const byBranch = new Map<string, BranchSummary>();
      for (const e of open) {
        const holder = idx.byId.get(String(e.userId));
        if (e.status !== 'missing' && e.status !== 'waiting') continue;
        if (e.status === 'missing' && holder && holderKindOf(holder) === 'admin') continue;
        const branch = String(e.location ?? '');
        if (!accountingSide && !mineBranches.has(branch.toLowerCase())) continue;
        if (String(e.userId) === personId) continue;
        const since = dayIn(e.status === 'missing' ? e.createdAt : waitingSinceOf(e), clock.zone);
        const age = since ? Math.max(0, daysBetween(since, clock.today)) : 0;
        if (age < (e.status === 'missing' ? SUMMARY_MISSING_DAYS : SUMMARY_WAITING_DAYS)) continue;
        const row = byBranch.get(branch) ?? { branch, missing: 0, waiting: 0, oldest: 0, cents: 0 };
        if (e.status === 'missing') row.missing++; else row.waiting++;
        row.oldest = Math.max(row.oldest, age);
        row.cents += Number(e.cents) || 0;
        byBranch.set(branch, row);
      }
      summary.push(...[...byBranch.values()].sort((a, b) => b.oldest - a.oldest || a.branch.localeCompare(b.branch)));
    }
    if (accountingSide && isLastWorkingDayOfMonth(clock.today)) {
      const waiting = open.filter((e) => e.status === 'waiting').length;
      const missing = open.filter((e) => e.status === 'missing' && !(idx.byId.get(String(e.userId)) && holderKindOf(idx.byId.get(String(e.userId))) === 'admin')).length;
      if (waiting || missing) monthEnd = { waiting, missing };
    }
    if (!mine.length && !summary.length && !monthEnd) continue;

    const reason = quietReason({ clock, onLeave: onLeave.has(personId), enforceWindow });
    if (reason) { held.push({ personId, name: nameOfPerson(person), reason }); continue; }

    mine.sort((a, b) => SECTIONS.indexOf(a.section) - SECTIONS.indexOf(b.section) || b.ageDays - a.ageDays || a.merchant.localeCompare(b.merchant));
    const counts = emptyCounts();
    for (const r of mine) counts[r.section]++;
    digests.push({
      personId, name: nameOfPerson(person), branch: branchOf(person), day: clock.today,
      rows: mine.slice(0, MAX_ROWS), more: Math.max(0, mine.length - MAX_ROWS), count: mine.length, counts,
      cents: mine.reduce((sum, r) => sum + r.cents, 0), oldest: mine.reduce((m, r) => Math.max(m, r.ageDays), 0),
      summary, monthEnd,
      push: mine.some((r) => r.push) || summary.length > 0,
      email: mine.some((r) => r.email) || summary.length > 0 || monthEnd != null
    });
  }

  // A receipt's stamp is written once the digest holding it reaches someone; here, who that would be.
  const reached = new Set(digests.map((d) => d.personId));
  const stamps: StampPlan[] = [];
  const holdsRow = (personId: string, expenseId: string) => SECTIONS.some((s) => rowsBy.get(personId)?.has(`${expenseId}|${s}`));
  for (const p of plans) {
    const got = p.audienceIds.filter((id) => reached.has(id) && holdsRow(id, p.expenseId));
    if (got.length) stamps.push({ expenseId: p.expenseId, audience: p.audience, patch: p.patch, personIds: got });
  }
  digests.sort((a, b) => a.name.localeCompare(b.name));
  return { digests, held, stamps };
}
