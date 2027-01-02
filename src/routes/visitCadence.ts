import { Router } from 'express';
import type { Request, RequestHandler } from 'express';
import * as staffData from '../db/staff/index.ts';
import * as data from '../db/visitCadence/index.ts';
import { attachPermissions } from '../services/rolePermissions.ts';
import { scopeOfRequest } from '../services/teamDirectory.ts';
import { personWeeks, todayAt } from '../services/visitWeek.ts';
import { deliverVisitMessage } from '../services/visitReminders.ts';
import type { ReminderSenders } from '../services/receiptReminders.ts';
import { displayNameOf, isSalesRep } from '../utils/salesReps.ts';
import { ALL_PEOPLE, inTeam, viewerLocations } from '../utils/teamScope.ts';
import { canViewGoals, canViewTeamGoals } from '../utils/salesGoals.ts';
import { canSetVisitSchedule, canViewCustomerProfile } from '../utils/customerAccess.ts';
import {
  LEVELS, dueDay, isTrackable, mayChangeScheduleAt, readOverride, readReminderDays, readRules, readSummaryDay, rhythmFor
} from '../utils/visitCadence.ts';
import { repWords, worthSending } from '../utils/visitReminders.ts';
import type { ReminderItem } from '../utils/visitReminders.ts';
import type { Loose } from '../types/records.ts';

/**
 * Visit schedule (src/utils/visitCadence.ts; claude.ai artifact "Weekly Visit Targets"):
 *
 *   GET    /api/visit-cadence/setup?location=Seattle   a branch's rhythms, reminder days and overrides   (Set visit schedule, own branches)
 *   PUT    /api/visit-cadence/setup/:location          { rules: {1..4}, reminderDays: [], summaryDay }  (same)
 *   GET    /api/visit-cadence/customers/:id            one customer's schedule, for its profile Details tab (Full profile)
 *   PUT    /api/visit-cadence/customers/:id/override   { mode, weeks, until, reason }                   (Set visit schedule at that customer's branch)
 *   DELETE /api/visit-cadence/customers/:id/override                                                    (same)
 *   GET    /api/visit-cadence/week?reps=me|team|id,id  the week's list for those reps                   (own: Dashboard or any goals switch; others: Team goals, on your team)
 *   POST   /api/visit-cadence/remind { userId }        a manager's Remind: that rep's list, now         (Team goals, on your team; once per rep per day)
 *
 * The server decides who sees what: a rep gets only their own list; a teammate's needs Team goals and the person
 * on your team (teamScope: by the rep's branch). The screens only show what comes back.
 */
type StaffRequest = Request & { user?: Loose; userId?: string };
// Each person carries their role's switches: who counts as a sales rep is one of them (src/utils/salesReps.ts).
const staffDirectory = async () => attachPermissions(await staffData.findUsers({}, { select: '_id username displayName role location assignedLocations isActive email' }));
const viewerOf = (req: StaffRequest) => ({ id: String(req.userId || ''), permissions: req.user?.permissions, assignedLocations: req.user?.assignedLocations });
const byOf = (req: StaffRequest) => String(req.user?.displayName || req.user?.username || req.user?.name || '');
const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{24}$/i.test(v);
const levelNumber = (level: string) => { const n = parseInt(level.match(/\d+/)?.[0] ?? '', 10); return n >= 1 && n <= 4 ? n : 3; };

/** The branches this person may manage: every one with All locations, else their assigned ones. */
async function manageableBranches(viewer: ReturnType<typeof viewerOf>) {
  if (!canSetVisitSchedule(viewer)) return [];
  const known = await staffData.locationNames();
  const mine = viewerLocations(viewer);
  return mine === ALL_PEOPLE ? known : known.filter((n) => mine.includes(n));
}

const setupView = (setup: Awaited<ReturnType<typeof data.branchSetup>>) => ({
  location: setup.location,
  started: Boolean(setup.trackingSince),
  trackingSince: setup.trackingSince,
  rules: Object.fromEntries(LEVELS.map((l) => [l, setup.rules[l] ?? null])),
  reminderDays: setup.reminderDays,
  summaryDay: setup.summaryDay
});

export default function createVisitCadenceRouter({ authenticate, requireSalesPage, senders, now = () => new Date() }: { authenticate: RequestHandler; requireSalesPage: RequestHandler; senders?: ReminderSenders; now?: () => Date }) {
  const router = Router();

  // ── A branch's settings ────────────────────────────────────────────────

  router.get('/setup', authenticate, requireSalesPage, async (req: StaffRequest, res) => {
    try {
      const viewer = viewerOf(req);
      if (!canSetVisitSchedule(viewer)) return res.status(403).json({ message: 'Your role can’t set the visit schedule.' });
      const branches = await manageableBranches(viewer);
      const asked = String(req.query.location || '');
      const location = asked || String(req.user?.location || '') || branches[0] || '';
      if (!branches.includes(location)) return res.status(403).json({ message: 'You can set the visit schedule only for your own branches.' });
      const [setup, overrides] = await Promise.all([data.branchSetup(location), data.overridesAt(location)]);
      res.json({
        branches, ...setupView(setup),
        overrides: overrides.map((o) => ({ customerId: o.customerId, company: o.company, contactName: o.contactName, mode: o.mode, weeks: o.weeks, until: o.until ?? '', reason: o.reason, setBy: o.setBy, setAt: o.setAt }))
      });
    } catch (error) {
      console.error('Visit schedule setup failed:', error);
      res.status(500).json({ message: 'Could not load the visit schedule.' });
    }
  });

  router.put('/setup/:location', authenticate, requireSalesPage, async (req: StaffRequest, res) => {
    try {
      const viewer = viewerOf(req);
      const location = String(req.params.location || '');
      if (!canSetVisitSchedule(viewer)) return res.status(403).json({ message: 'Your role can’t set the visit schedule.' });
      if (!mayChangeScheduleAt(viewer, location)) return res.status(403).json({ message: 'You can set the visit schedule only for your own branches.' });
      if (!(await staffData.locationNames()).includes(location)) return res.status(404).json({ message: 'Branch not found.' });
      const rules = readRules(req.body?.rules);
      if (!rules.ok) return res.status(400).json({ message: rules.message });
      const days = readReminderDays(req.body?.reminderDays ?? []);
      if (!days.ok) return res.status(400).json({ message: days.message });
      const summary = readSummaryDay(req.body?.summaryDay);
      if (!summary.ok) return res.status(400).json({ message: summary.message });
      const { setup, change } = await data.saveBranch({ location, rules: rules.rules, reminderDays: days.days, summaryDay: summary.day, by: byOf(req), today: todayAt(location, now()) });
      res.json({ ...setupView(setup), change });
    } catch (error) {
      console.error('Saving the visit schedule failed:', error);
      res.status(500).json({ message: 'Could not save the visit schedule. Nothing was changed.' });
    }
  });

  // ── One customer ───────────────────────────────────────────────────────

  async function customerSchedule(id: string, viewer: ReturnType<typeof viewerOf>) {
    const customer = await data.customerRow(id);
    if (!customer) return null;
    const today = todayAt(customer.location, now());
    const [setup, overrides, last, history] = await Promise.all([data.branchSetup(customer.location), data.overridesFor([id]), data.lastInPersonVisit(id), data.historyOf(id, 10)]);
    const override = overrides.get(id) ?? null;
    const rhythm = rhythmFor(customer.level, setup.rules, override, today);
    const level = levelNumber(customer.level);
    return {
      customerId: id, location: customer.location, level, tracked: isTrackable(customer), today,
      weeks: rhythm.weeks, source: rhythm.source, levelWeeks: setup.rules[level as 1] ?? null, branchStarted: Boolean(setup.trackingSince),
      lastVisit: last,
      nextDue: rhythm.weeks != null ? dueDay({ last, weeks: rhythm.weeks, trackingSince: setup.trackingSince || today, id }) : '',
      override: override ? { mode: override.mode, weeks: override.weeks, until: override.until, reason: override.reason, setBy: override.setBy, setAt: override.setAt } : null,
      canChange: mayChangeScheduleAt(viewer, customer.location),
      history: history.map((h) => ({ kind: h.kind, summary: h.summary, by: h.by, at: h.at }))
    };
  }

  router.get('/customers/:id', authenticate, requireSalesPage, async (req: StaffRequest, res) => {
    try {
      const viewer = viewerOf(req);
      if (!canViewCustomerProfile(viewer)) return res.status(403).json({ message: 'Your role can’t open customer profiles.' });
      const id = String(req.params.id || '').toLowerCase();
      if (!isId(id)) return res.status(404).json({ message: 'Customer not found.' });
      const out = await customerSchedule(id, viewer);
      if (!out) return res.status(404).json({ message: 'Customer not found.' });
      res.json(out);
    } catch (error) {
      console.error('Customer visit schedule failed:', error);
      res.status(500).json({ message: 'Could not load the visit schedule.' });
    }
  });

  router.put('/customers/:id/override', authenticate, requireSalesPage, async (req: StaffRequest, res) => {
    try {
      const viewer = viewerOf(req);
      const id = String(req.params.id || '').toLowerCase();
      if (!isId(id)) return res.status(404).json({ message: 'Customer not found.' });
      if (!canSetVisitSchedule(viewer)) return res.status(403).json({ message: 'Your role can’t change a customer’s visit schedule.' });
      const customer = await data.customerRow(id);
      if (!customer) return res.status(404).json({ message: 'Customer not found.' });
      if (!mayChangeScheduleAt(viewer, customer.location)) return res.status(403).json({ message: 'You can change the visit schedule only for your own branches.' });
      const today = todayAt(customer.location, now());
      const read = readOverride(req.body, today);
      if (!read.ok) return res.status(400).json({ message: read.message });
      await data.ensureTracking(customer.location, today, byOf(req));
      await data.setOverride({ customerId: id, location: customer.location, override: read.override, reason: read.reason, by: byOf(req) });
      res.json(await customerSchedule(id, viewer));
    } catch (error) {
      console.error('Setting a visit override failed:', error);
      res.status(500).json({ message: 'Could not save the override. Nothing was changed.' });
    }
  });

  router.delete('/customers/:id/override', authenticate, requireSalesPage, async (req: StaffRequest, res) => {
    try {
      const viewer = viewerOf(req);
      const id = String(req.params.id || '').toLowerCase();
      if (!isId(id)) return res.status(404).json({ message: 'Customer not found.' });
      if (!canSetVisitSchedule(viewer)) return res.status(403).json({ message: 'Your role can’t change a customer’s visit schedule.' });
      const customer = await data.customerRow(id);
      if (!customer) return res.status(404).json({ message: 'Customer not found.' });
      if (!mayChangeScheduleAt(viewer, customer.location)) return res.status(403).json({ message: 'You can change the visit schedule only for your own branches.' });
      await data.clearOverride({ customerId: id, location: customer.location, by: byOf(req) });
      res.json(await customerSchedule(id, viewer));
    } catch (error) {
      console.error('Clearing a visit override failed:', error);
      res.status(500).json({ message: 'Could not clear the override. Nothing was changed.' });
    }
  });

  // ── The week's list ────────────────────────────────────────────────────

  /** Whether this person may see a week's list at all: the Dashboard, or any goals switch. */
  const canSeeOwnWeek = (viewer: ReturnType<typeof viewerOf>) =>
    (Array.isArray(viewer.permissions) && viewer.permissions.includes('view_dashboard')) || canViewGoals(viewer);

  /** The people a request may see: themselves, and with Team goals the reps on their team. */
  async function peopleFor(req: StaffRequest, asked: string) {
    const viewer = viewerOf(req);
    const staff = await staffDirectory();
    const team = canViewTeamGoals(viewer) ? await scopeOfRequest(req, 'sales_goals') : null;
    const wanted = asked === 'team' ? staff.filter((u) => team && inTeam(team, u._id) && isSalesRep(u)).map((u) => String(u._id))
      : (asked ? asked.split(',') : ['me']).map((s) => (s === 'me' ? viewer.id : s.toLowerCase()));
    const allowed = new Set<string>();
    for (const id of wanted) {
      if (!isId(id)) continue;
      if (id === viewer.id || (team && inTeam(team, id))) allowed.add(id);
    }
    return { viewer, staff, team, people: staff.filter((u) => allowed.has(String(u._id)) && (String(u._id) === viewer.id || (u.isActive !== false && isSalesRep(u)))) };
  }

  router.get('/week', authenticate, requireSalesPage, async (req: StaffRequest, res) => {
    try {
      const viewer = viewerOf(req);
      if (!canSeeOwnWeek(viewer)) return res.status(403).json({ message: 'Your role can’t see the visits due.' });
      const { people } = await peopleFor(req, String(req.query.reps || 'me'));
      const weeks = await personWeeks(people, now());
      const out = await Promise.all(weeks.map(async (w) => ({
        ...w,
        you: w.id === viewer.id,
        canRemind: canViewTeamGoals(viewer) && w.id !== viewer.id && !w.onLeave && w.summary.left > 0 && !(await data.reminderSent(w.id, 'manual', w.today))
      })));
      res.json({ today: out.find((w) => w.you)?.today ?? out[0]?.today ?? todayAt(String(req.user?.location || ''), now()), canViewTeam: canViewTeamGoals(viewer), people: out });
    } catch (error) {
      console.error('Visits due failed:', error);
      res.status(500).json({ message: 'Could not load the visits due.' });
    }
  });

  // ── A manager's Remind ─────────────────────────────────────────────────

  router.post('/remind', authenticate, requireSalesPage, async (req: StaffRequest, res) => {
    try {
      const viewer = viewerOf(req);
      if (!canViewTeamGoals(viewer)) return res.status(403).json({ message: 'Your role can’t send reminders.' });
      const userId = String(req.body?.userId || '').toLowerCase();
      if (!isId(userId)) return res.status(404).json({ message: 'Person not found.' });
      if (userId === viewer.id) return res.status(400).json({ message: 'You can’t remind yourself.' });
      const { people, staff } = await peopleFor(req, userId);
      const target = people[0];
      if (!target) return res.status(404).json({ message: 'You can remind only people on your team.' });
      const [week] = await personWeeks([target], now());
      if (!week) return res.status(404).json({ message: 'Person not found.' });
      if (week.onLeave) return res.status(409).json({ message: `${week.name} is on leave this week.` });
      if (!worthSending('manual', week.summary)) return res.status(409).json({ message: `${week.name} has nothing left to visit this week.` });
      if (!(await data.claimReminder(week.id, 'manual', week.today))) return res.status(409).json({ message: `${week.name} was already reminded today.` });
      const items: ReminderItem[] = week.items.map((i) => ({ company: i.company, status: i.status as ReminderItem['status'], daysOverdue: i.daysOverdue, dueOn: i.dueOn, plannedOn: i.plannedOn }));
      const sender = staff.find((u) => String(u._id) === viewer.id);
      const words = repWords({ kind: 'manual', summary: week.summary, items, byName: sender ? displayNameOf(sender) : byOf(req) });
      const sent = await deliverVisitMessage({ id: week.id, email: String(target.email ?? '') }, words, { senders });
      if (!sent.reached) {
        await data.releaseReminder(week.id, 'manual', week.today);
        return res.status(502).json({ message: `${week.name} has no email address or phone with the app, so nothing was sent.` });
      }
      res.json({ ok: true, name: week.name, email: sent.email, push: sent.push, left: week.summary.left });
    } catch (error) {
      console.error('Remind failed:', error);
      res.status(500).json({ message: 'Could not send the reminder.' });
    }
  });

  return router;
}
