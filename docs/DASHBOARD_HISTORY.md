# Dashboard: full history and owner's calls

This is the long form of seven sections of `CLAUDE.md` (Team view, Follow-ups, Dashboard: one header,
Where a visit or resource was logged, Sales goals, Visit schedule, Comments on a visit), moved here
verbatim on 2026-12-17 so `CLAUDE.md` stays short. It keeps every date, owner quote, migration note and
"never tried on a real device" caveat. **The rules to follow are in `docs/DASHBOARD_RULES.md` (one
heading per tab); read that first.** Search this file for a name in backticks when you need the
reasoning behind a rule.

## Team view: whose work a manager sees, by the rep's branch (2026-10-31)

Visits, resources, follow-ups and calendars go by **where the
rep works**, not where the customer is (owner's call): `src/utils/teamScope.ts`
(tested). A person's team is everyone whose location / assigned locations
include one of their assigned locations, deactivated people included, plus
themselves; someone assigned `'*'` is on no branch's team, even with a home
location (`teamLocationsOf`, 2026-11-01 — an admin's work stays out of a branch
manager's view; to put them on a team, assign that branch instead of All). Users & Roles →
Visits: View all → everyone, View branch → their team, neither → their own;
Edit / Delete branch → visits and resources **logged by** their team
(`canModifyVisit(user, visit, team)` — the third argument is the team, not a
customer location). The server reads the staff list per request
(`src/services/teamDirectory.ts`); screens use `useMyTeam` /
`usePeopleOptions` (`src/api/myTeam.ts`). The Sales dashboard's Filters panel
has a **People** field (Me / My team / reps by branch, `PeopleField.tsx` —
a dropdown in the Customer List rep filter's format since 2026-11-01,
value rules in `dashboardPeople.ts`, tested): it opens on **Me** (owner's
call), a pick is remembered for the session, and `?reps=` / `?location=` can
only narrow (`narrowPeople`). The location filter meant people working there **until 2026-11-18**: the dashboard has
**no Location filter any more** (owner's pick, claude.ai artifact **Dashboard People filter — branches inside**,
https://claude.ai/artifact/KThdThRAnAY2xGivwTZ4tM): People and Location both chose whose work you see and could
contradict (Atlanta reps + Seattle = nothing). Branches are **headings inside People**, each with "· 3 of 7" and
All / None (hidden when the viewer sees one branch); the closed field says "Atlanta (all 7)", "Atlanta + Seattle · 11
people", "Cristina + Jeremy" (`peopleSummary` with `branchesOf`, `tickBranch` / `untickBranch`, tested). **Which
headings and people come from the viewer's Visits permission** (`permittedBranches` / `branchHeadingFor` in
`teamScope.ts`: View all → every branch, View branch → their assigned ones; a person working at two branches sits
under the one the viewer may see), the viewer's own branch first; a remembered pick the viewer can no longer see is
dropped (`sanitizePeople`). The dashboard never sends `?location=` (the server still answers it for old links;
`dashboardLocation` is always '' and the panels' location props are inert — a cleanup due). Rows say who logged them once more than you is in view. Sales Visits
has a **List | By rep** switch (`RepBreakdownTable.tsx`, rules in
`repBreakdown.ts`, tested): visits, resources, follow-ups and late per person,
counted from the lists already loaded so the Total row matches the tiles;
every active rep in view gets a row, zeros included; opening it on Me widens
to My team, and a rep's row shows their work in the list. **Team calendar**:
Users & Roles → Visits → Team calendar (`view_team_calendar`; given once to
every role holding View branch or View all, `ACTION_MIGRATIONS`) lets the
Calendar tab, the Calendar tile, the Today panel and By rep's Today column
follow the People filter — `GET /api/schedule?scope=team&reps=…&location=…`
(`calendarPeople`, tested in `schedule.test.js`; each entry carries
`ownerName`; without `scope` the route is unchanged). Others' stops are read
only (PUT / DELETE still match your own id): no pencil, bin or ⋯; Add only
when you're in view; dragging only on your calendar alone (`useMoveStop`'s
`enabled` — a move is placed among the day's stops). The planner's cache keys
each range by whose calendar it holds (`plannerSchedule.ts`'s `rangeKey`), and
the schedule form's clash check reads your own day only. A new screen that
shows or edits visits or calendars uses these, never the customer's branch.

## Follow-ups: one list, ticked done, by due date (2026-10-31, on `feat/followups-redesign`)

Dashboard → Follow-up is design **A · Due list** on the claude.ai artifact
**Follow-ups redesign canvas** (https://claude.ai/artifact/5x7prJdkNJAKcViVbzeTbK).
A follow-up is a visit's `followUp` / `followUpDate`; it's due on its follow-up
date, else the visit's day. **Done** is on the visit: `followUpDoneAt`,
`followUpDoneOn` (the day on the ticker's clock), `followUpDoneBy` / `…ByName`,
`followUpOutcome` ("What happened"); blank = pending, never backfilled. Every
snooze (from → to), tick and reopen is **kept** in `followUpHistory` (owner's
call) — never trimmed; rows say "Snoozed from Oct 24" / "Snoozed 2× · first due
…" and the Excel has First due / Times snoozed. A tick finishes it in one click
(owner's call); Undo or "What happened?" are on the bar after.

**One time range for the whole dashboard** (owner's call): the header's
Today / 7 / 30 / **90 days** / YTD / All / **Custom** (From–To, the shared
DatePicker) drives every tab and tile — `RANGES`, `rangeQuery` in
`dashboardFocus.ts`, `dashboardRangeDates` in `src/utils/dashboardMatch.ts`
(tested) for the server's routes. Follow-ups reads it **by due date only**
(owner, 2026-11-01): **Today** = due today and every day after (upcoming below
today's); **7 / 30 / 90 days, YTD** = due in that period up to today — an older
overdue one drops off, nothing upcoming shows; **Custom** = due in its days;
**All** = every one. Done and pending are listed together (Status opens on
**All**; done ones show ticked), today and upcoming soonest first, then the past
newest first. No totals tiles (removed 2026-11-01). The Follow-up tile and By
rep's Follow-ups column count **what that list holds under its Status / Due**
(owner, 2026-11-01: All = 31 when all 31 are ticked; the tile's footer says
"Pending · …" / "Done · …" when it isn't All). The dashboard holds Status / Due
(`followUpFilters` in `useDashboardData`, kept across tabs for the session),
`/api/dashboard/stats` sends `followUpCounts`, and `countForFilters` picks the
number; By rep's Late is never a ticked one.

Every rule is `src/utils/followUpList.ts` (tested), shared by the server and
the screen. `GET /api/dashboard/followups?timeRange=…&status=…` (server.ts:
`rows`, `counts` for the range, `summary` for the list, `doneThisWeek`) and
`PATCH /api/customers/:customerId/visits/:visitId/follow-up` (`src/routes/visits.ts`,
tested; whoever may edit the visit, `canModifyVisit`). The screen is
`src/features/dashboard/followUps/` (`useFollowUps`): grouped Today / Next 7
days / Later, then Earlier this week / Last week / by month (Pending alone:
Overdue / Today / Next 7 days / Later); Snooze moves the due day; the Filters panel holds
People, **Status** (Pending / Done / All) and **Due**. Done ones are off the
Visits tab's panel (`followUpPanel.ts`) and its count.
Calendar stops are no longer listed here (the Calendar tab shows them).

## Dashboard: one header, one +, one search box (2026-11-01, on `feat/dashboard-one-header`)

Design: claude.ai artifact **Dashboard tabs — Visits, Resources, Follow-ups,
Calendar** (https://claude.ai/artifact/YVvwQh1LL7HC3rPnM2AW1X, section "One
header"; the owner's comments on it set every rule here). Every dashboard tab,
every size:
- **One header** (`DashboardHeader.tsx`): title and date, the time range, then
  **Filters** (round funnel icon) and **⋯** — always there; only what they hold
  changes with the tab. Visits and Calendar render theirs in the header;
  Resources and Follow-ups keep their filters' state and portal their Filters
  and ⋯ into the header's slot (`toolSlot`, `TABS_WITH_OWN_TOOLS`). What's
  filtered shows **only inside Filters** — no chip row on the page; the gold dot
  says one is on. Under 1024px the range is its own row under title / Filters /
  ⋯; on a phone the Calendar tab has no range (it has Day / Week / Month).
  Calendar's ⋯ holds Sync calendar.
- **One +** (`components/DashboardAddButton.tsx`): round gold, bottom right,
  menu Add visit / Add resource / Schedule activity on every tab (Schedule
  activity opens the Calendar and its form: `scheduleRequest` → the planner's
  `openAdd`). No Add buttons in the header or the planner's toolbar. It opens
  as a **speed dial** (owner's pick, 2026-11-01; claude.ai artifact **Dashboard
  + menu opening**, https://claude.ai/artifact/KsDZ3TUpkexMDGgTJaUNZb, option
  B): each action a label + round button popping out nearest first, the page
  dark and blurred behind (a tap there only closes), the + turning into × with
  a gold ring; hover only where there's a mouse.
- **One search box** (`src/components/shared/DashboardSearch.tsx`, shared since
  2026-11-02 — Payments uses it with its own `placeholder`): "Search customer,
  contact, note", 300px (full row on a phone), "/" jumps into it, "2 of 17" and
  ✕ when typed. Each tab's title bar is just its title and this box (no count
  under the title). The Calendar's filters its stops (`search` prop).
- **Find a customer** (2026-11-04, on `feat/dashboard-customer-search`; claude.ai
  artifact **Dashboard customer search**, https://claude.ai/artifact/7JSB6KcbPKb6a1ZPHjcuha,
  owner's pick: **B on a laptop / desktop, A on an iPad / phone**): a round 🔍
  before Filters on every tab (`view_customers`), also Ctrl / ⌘ K (not over
  another pop-up). `components/CustomerFinder.tsx` picks the look by
  `HEADER_FIELD_QUERY` — 1024px+ **and** a mouse / trackpad, so an iPad in
  landscape still gets A: B is `HeaderCustomerSearch.tsx` (the 🔍 grows left
  into a field over the time range, which is hidden via `:has()` so nothing
  moves; the list drops down under it; Esc, a pick, or a click elsewhere with
  the box empty closes it), A is `CustomerSearch.tsx` (pop-up, full-screen sheet
  on a phone). Both share `useCustomerFinder` + `CustomerFinderList`, read the
  shared list (`useCustomerOptions`) — no Customers page load — and open on the
  last 5 customers opened (per person, this device); typing matches name /
  contact / city, names starting with it first, 50 rows max
  (`src/utils/customerQuickSearch.ts`, tested). A pick opens the full profile
  (`onOpenCustomer`; ✕ comes back to the Dashboard), or the basic card without
  Full profile; no match offers Add customer with the name filled in. A pop-up
  near the top on desktop / tablet. On a phone a sheet with Cancel from under
  the Dashboard's title row, which shows dimmed above it (owner's pick
  2026-11-04, option A of the artifact **Dashboard search with a peek**,
  https://claude.ai/artifact/Pei1RCubnrXnthu6S68DWb): a tap there, Cancel or
  dragging the handle down closes it.
- **Follow-up rows** (`followUps/FollowUpRows.tsx`): tick · date block coloured
  by how due · customer + 📍 location · note · rep chip with initials + logged
  day · due pill · ⋯ (Call, Snooze, the visit, the customer). On a phone, cards:
  customer + due pill / location + due day / note / rep, day and ⋯ (Done is in ⋯).
- Tiles are 4 across on a tablet; Visits' Today / Follow-ups go under the list
  below 1024px. Layout CSS is the end of `DashboardFocus.css`.

## Where a visit or resource was logged: required, one reading (2026-11-19, on `feat/visit-location`)

Design: claude.ai artifact **Visit location stamp** (https://claude.ai/artifact/Fiu5mUw8yn7ftVsEbHggRK; the owner's
answers of 2026-11-19 set every rule here). **Every new visit and every new resource carries one reading of where its
logger was** — phone or computer, every visit type including calls, no exceptions (owner). `src/utils/visitLocation.ts`
(tested) is the rule: `parseReading` / `readingProblem` (a reading older than 15 min is refused), `loggedFromFor` works the
distance and mark out **on the server** against the customer's map pin (`visitCustomer` returns `coordinates`), never from
the browser: **On site** ≤ 0.25 mi and accuracy ≤ 400 m, **Nearby** ≤ 1 mi, else **N mi away**; calls, notes and admin
types keep the reading as `recorded` (no verdict); a customer with no pin is `noPin`; accuracy over 150 m sets
`approximate`. `POST /:customerId/visits` and `POST /:customerId/resources` answer 400 `location_required` /
`location_stale` without one. It is stored once as `loggedFrom` on the **visit** (`visits.logged_from` jsonb, migration
`0016`; a resource's reading rides on its placement visit) and an edit can't send or change it. The screens:
`src/features/location/` — `useLocationReading` (starts when Add visit / Add resource / Log call opens, retries, follows the
browser's permission), `LocationLine`, `LocationBlocked` (replaces the form with the steps to turn location on), and
(there is **no** "Allow location" sheet when the app opens — `LocationGate` existed 2026-11-19 to 2026-11-20 and the owner had it
removed, website and iOS app; the browser or iOS asks the first time Add visit / Add resource opens); Save stays locked
until a reading is in, and edits ask for nothing. `geolocationAccess.ts` still owns the Route Planner's quiet follow.
A web app can't tell "allow once" from "always", can't read in the background and can't re-prompt after a block.
**Step 2 (on `feat/visit-location-marks`):** Users & Roles → Visits → **Where logged** (`see_visit_locations`, given once
to every role holding View branch / View all, `ACTION_MIGRATIONS`; manager defaults too). `canSeeVisitLocation`
(`visitAccess.ts`): your own always, your team's with the switch (team rule), nobody else. The **only** way a reading
leaves the server (besides the answer to the add that made it) is `POST /api/visit-locations` (`src/routes/visitLocations.ts`,
tested; `customerData.visitLocations`), which returns only what the caller may see, so the existing readers (profile,
dashboard, lists) still never select `logged_from`. Screens ask through `useVisitLocations` (`src/api/visitLocations.ts`)
and show `LocationChip`: the dashboard's Visits list, the customer's Visits tab and both Resource lists (shared
`ResourceTable` / `ResourceCards`, so Dashboard and profile change together), plus `LocationDetails` ("Where it was
logged": mark, distance, time and accuracy, device, a Google Maps link, "Logged on …" when read on another day) in the Visit
view and View resource. **Dashboard → Sales Visits rows carry no location or Voice chip at any size (owner, 2026-12-03; claude.ai artifact **Dashboard — current state with all changes**, https://claude.ai/artifact/91htHCTU4RJGAEkjNmc6zo):** they crowded the name on a phone, so the mark, Voice and the distance / time / device show only in **View visit** (`VisitViewModal`); the customer profile's Visits tab and both Resource lists still show `LocationChip` on the row. **The opened row is the "Story flow" card (owner, 2026-12-03, built from claude.ai artifact **Dashboard — current state with all changes**, https://claude.ai/artifact/91htHCTU4RJGAEkjNmc6zo; `VisitsFocusList.tsx`, `.dfx-open*` / `.dfx-tl` / `.dfx-step*` in `DashboardFocus.css`):** header tile with the type and "Logged by <rep>" (no date, the row has it), then a timeline Note → Outcome → **Comments** (blue, a thread with each writer's name — see "Comments on a visit") → Next · follow-up (a date pill, only when set) → Next steps, each only when it has text, from `visitDetailRows`. View / Edit / ⋯ are round icons top right on a computer or tablet and a labelled row at the bottom on a phone; Edit only when `canModify`, and ⋯ (Delete, which asks first) only when `canDelete` — no empty ⋯. Rows in a team view already carry the rep pill. Checked in Chromium with a harness (dark, light, 1100 / 390px); never in the real app with real logins. Viewers with the switch also get Filters → **Where logged** (`WhereLoggedField`, `matchesWhere`;
needs every visible visit's mark, fetched in calls of 500), the visit and resource Excel exports' **Where Logged / Distance From Customer / Logged From** columns (`locationExportColumns`; only with the switch, so nobody else's file changes) and By rep's **On site** column ("13 of 16", `onSiteTally`: only
in-person visits with a pin count). Nothing is built beyond this; a mark never changes after the save. `withoutLoggedFrom` stays on every
visit answer apart from the add's. A new place that creates a visit or resource from
the app needs `useLocationReading` and must send `loggedFrom`.

## Sales goals: a rep's own, the team's with a switch (2026-11-25, on `feat/sales-goals`)

Design and the directors' calls: claude.ai artifact **Sales Dash — Rep Sales & Goals**
(https://claude.ai/artifact/KZhMwDU6dzH8pgtGhCs66X; the owner's comments on it set every rule here).
Dashboard → Visits → the card's **Visits | Goals** switch (`VisitsPanel.tsx`; it shows for anyone with a goals
switch — View goals, Team goals or Set goals — and opens on Visits as before). Goals (`src/features/dashboard/goals/`,
`GoalsView.tsx`) replaces the list with a table of **sales against goal for the month and the year** (a bar
with a mark where the rep would be on pace today), a **Weekly visits** column held for the weekly visit goal
("Goal not set" — not built), and an arrow on every row that opens that person's **twelve months**
(`MonthlyGoals.tsx`: the layout of the customer profile's Sales Report tab with the goal beside the sales,
quarters with their totals, "This month", a "To date" row; the month bar's track runs to 120% with a line at
the goal). Goals mode puts Today / Follow-ups under the table (`.dfx-board--goals`, `GoalsView.css`).
**Who sees what is the server's job, not the screen's:** `GET /api/sales-goals?year=` sends a rep **only their
own row** — never a teammate's goals, sales against them or the team total (owner's call) — and only with
**View goals** (`view_goals`, their own and nothing else; 403 without any goals switch); a person with
**Team goals** (`view_team_goals`) or **Set goals** (`set_sales_goals`, Users & Roles → Visits; each includes the one
before) the people on their team (`teamScope.ts`, by the rep's branch). `PUT /api/sales-goals/:userId?year=` needs Set goals and the
person on your team; it replaces that person's year. Admin and director get Team goals and Set goals, and admin, director, manager and sales rep get View goals
(`NEW_PERMISSION_GRANTS`, so nobody lost what they had before the switch existed); any other role is ticked by an admin. Every rule — who may, the twelve-month check, pace, Goal met / On pace /
Behind pace / Under / Upcoming / No goal, quarters, "To date", money text — is `src/utils/salesGoals.ts`
(tested); a month with no goal is `null` and reads "No goal", never a miss; 99.6% reads 99 and Under, never 100.
Data: `sales_goals` (one row per person per month that has a goal, whole cents; **Postgres only**, migration
`0037_sales_goals`, data layer `src/db/salesGoals/`, tested on PGlite). **A rep's sales are NOT worked out
from who owns the customer today** (owner, 2026-11-25: a customer's rep changes often and would carry its
whole history to the new rep). They are the SPS report **"Sales by Primary Sales Rep - Monthly"**
(`src/utils/repSales.ts`, tested; one row per sales person, "Jan 26" … "Dec 26", a nameless first row = sales
credited to no one and a nameless last row = the grand total, left out only when it equals the columns),
uploaded in **Goals → Import sales** (`RepSalesImportModal.tsx`, needs Set goals; three steps: Upload and file
check → Match names → Results; `POST /api/sales-goals/sales/preview` writes nothing, `/sales/import`
replaces its year — upload it every day / week / month, as often as wanted) into `rep_sales_monthly` +
`rep_sales_imports` (migration `0039`). Until a year has such an upload, the Primary Sales Person on each row
of the per-customer report (`customer_sales_monthly.primary_rep`) stands in. The report's names are matched to
staff by `matchReportReps` (Display Name or username, spacing and punctuation aside; a one-word name only when
it starts exactly one person's Display Name — never guessed between two), then by the picks a person made in
Match names, which win and are remembered in `rep_sales_links`. A name that matches nobody counts for nobody
and is listed to people with Set goals under the table. Today is Pacific (`asOfIn`). **Run
`npm run pg:migrate -- --apply` on Render for `0037` and `0039`** before the Goals view can load / import. Set goals is `SetGoalsModal.tsx` (FormModal M: an annual goal spreads evenly over the
months in whole cents, an arrow opens the months to set by hand, the months always add up to the annual goal;
saves each changed person on its own). **Not built:** a history of goal changes, goals
by branch or team, a Goals tile / tab (design option D), and the alternatives B and C. **Never looked at in a
real browser** — check the table, the months, Set goals and the phone layout with the people a director and a
rep would see.

## Visit schedule: a rhythm per Level per branch, a weekly list, reminders (2026-11-30, on `feat/visit-schedule`)

Design and the owner's calls: claude.ai artifact **Weekly Visit Targets** (https://claude.ai/artifact/2x9HNqHf2CSxc4yvZXfUDB).
It replaces the Goals table's empty "Weekly visits" column. **Every rule is `src/utils/visitCadence.ts` (tested); never
re-implement one.** Each **branch** says how often a customer of each **Level** is visited (1, 2, 3, 4, 6, 8 or 12 weeks, or
not tracked); a customer's own **override** (Custom weeks or Not tracked, an optional end day, a reason of 5+ characters)
wins. Which rule: the **customer's branch** (a rep's customers change hands often). Only **in-person** visits count
(`isInPersonType`, the same split Where logged uses) and a visit by **anyone** ticks the customer off. A customer is due
its last in-person visit + the rhythm; the week (Sunday–Saturday, `WEEK_STARTS_ON`) lists everyone due by Saturday,
fixed from the last visit **before** Sunday so ticking customers off never shrinks the target; overdue = due before today
and not visited this week. A branch's `tracking_since` (the day its rules were first saved) is why week one is not one long
backlog: a customer never visited, or whose due day fell before it, gets a first due day **spread** over its first rhythm
(`spreadOffset`, steady per customer). **Planned** (a Visit or Drop-off on the calendar, not cancelled) quiets the later
reminder but is **not** done until a visit is logged. A rep who logged Personal Time Off on all five workdays is **On leave**:
no reminders, never counted missing; a partial week changes only the day a reminder lands (the next working day).
A customer's own number comes from who owns it **today**.

Data (Postgres only, migration `0045_visit_schedule`, data layer `src/db/visitCadence/`, tested on PGlite): `visit_cadence_rules`,
`visit_cadence_settings` (tracking_since, reminder weekdays, summary day), `visit_cadence_overrides` (gone with the customer),
`visit_cadence_log` (append-only, never trimmed), `visit_reminder_stamps`. **Run `npm run pg:migrate -- --apply` on Render for 0045.**
API `src/routes/visitCadence.ts` at `/api/visit-cadence` (tested): `GET/PUT /setup`, `GET /customers/:id`, `PUT/DELETE
/customers/:id/override`, `GET /week?reps=me|team|ids`, `POST /remind`. `src/services/visitWeek.ts` (`personWeeks`) works a week out
for a group of reps and is shared by the API, the job and Remind, so they cannot disagree; each rep's "today" is on their own
branch's clock. **Permission:** `set_visit_schedule` on the Users & Roles **Customers** card (`customerAccess.ts`; Admin holds it,
nobody else until ticked) — the only way to change a branch's rhythms or override a customer, checked on every write, and only for
branches in the person's assigned locations (`mayChangeScheduleAt`; All locations reaches any). A rep sees only their own list;
Team goals (`view_team_goals`) sees the team (teamScope, by the rep's branch) and may press **Remind** (once per rep per day).

Screens: **Dashboard → Visits → "Visits due"** panel beside Follow-ups (`features/dashboard/visitsDue/`), following the People
filter (My team for a manager; **Plan visit** reuses the Calendar's add form through `openAdd(day, customerId)` — don't build a
fourth schedule form); the Goals tab's "Weekly visits" cell (`goals/WeeklyVisitsCell.tsx`); By rep's "Due visits" column;
**Customer profile → Details → Visit schedule** (`profile/VisitScheduleSection.tsx`, override form on FormModal); and **Customers
⋯ → Visit schedule** (`customers/visitSchedule/VisitScheduleModal.tsx`: the four Level rhythms, the weekdays reps are reminded, the
manager summary day, the branch's overrides). Panel and column show nothing until a branch has something tracked.
**Reminders** (`src/jobs/visitDueReminders.ts`, hourly like the receipt reminders; words in `src/utils/visitReminders.ts`, tested):
8:00–12:59 on the branch's clock, on the weekdays the branch picked — the week's list on the first, only what is left and not
planned on a later one, a manager's weekly summary on its own day. Claimed **before** sending (`claimReminder`), given back when
nobody could be reached. Email through `sendEmail`, push through `sendPushToUsers` (**iPhone only until Android push exists**).
**Never looked at in a real browser, and no real mail or phone push has been sent.** Not built: bulk override from the Customer
List, a "Due for a visit" filter in the Customer List / Route Planner, weekly snapshots (a past week is worked out from today's
rules), scaling a target for a partial week of time off, a time picker for reminders.

## Comments on a visit: a named thread instead of Manager / HQ comment (2026-12-16, on `feat/visit-comments`)

Design and the owner's picks: claude.ai artifact **Visit comments — named thread instead of Manager / HQ comment**
(https://claude.ai/artifact/Wxz43p6rjqfYhPZJd6eiMV; blue on the Dashboard card, dark theme drawn, **fold option A**). The two fixed boxes
(Manager comment, Headquarters comment) are gone from every screen; a visit has one **Comments** thread, each comment showing who wrote it,
a role chip ("Seattle · Manager", stamped as it was when written) and the time. **Every rule is `src/utils/visitComments.ts` (tested); never
re-implement one.** Anyone who can see the visit (the Visits view rule, `canSeeVisitComments`) reads its comments; **writing needs the
`comment_on_visits` switch** (Users & Roles → Visits → Comment; given once to every role holding an Edit visits switch, `ACTION_MIGRATIONS`).
The author edits (it then says "edited") and deletes their own; anyone with `delete_all_visits` may delete any. A deleted comment keeps its
row (`removed_at`, who) and is never sent. 2,000 characters. **No notifications** (owner's call for v1).
Data (Postgres only, migration **`0052_visit_comments`**, `src/db/schema/visitComments.ts`, data layer `src/db/visitComments/`, tested on PGlite):
`visit_comments`, gone with its visit. The migration copies each non-empty old `manager_comment` / `headquarters_comment` as the first comments of
its visit, written by "Manager" / "Headquarters" with the chip "Earlier comment · name not recorded", no time (`legacy` = manager / headquarters);
**the old columns stay untouched** and nothing reads them any more. **Run `npm run pg:migrate -- --apply` on Render for `0052` BEFORE this reaches
`main`** (the screens ask for a table that isn't there yet), then redeploy the Lambdas.
Server: `src/routes/visitComments.ts` (tested) — `GET|POST /api/customers/:customerId/visits/:visitId/comments`, `PATCH|DELETE …/:commentId`
(a visit the viewer can't see answers 404, writing without the switch 403, a repeat of the same `_id` answers `alreadySaved`; writes emit the
scoped `customer_update` visit event), and the lists' counts `POST /api/customers/visit-comments/counts` (under `/api/customers` on purpose:
a new top-level `/api` name needs a decision in `src/lambda/modules.ts`, i.e. an infra deploy). **A cached older app** still sends the two
boxes with a visit's save: `saveOldBoxComments` turns a CHANGED box into an ordinary comment by the sender (never anonymous, never lost) and
`visits.ts` no longer writes the old columns on Postgres. **Deleting a customer saves its visits' comments with it and Undo / merge-undo put them
back** (`snapshotCustomer` / `restoreCustomer`, tested in `customerUndo.test.ts`; a saved copy from before comments has none).
Screens: one component, `src/components/shared/visitComments/VisitComments.tsx` (+ `useVisitComments` in `src/api/visitComments.ts`), variants
`form` (Edit visit, edit only — a new visit has no thread yet), `card` (View visit, the customer profile's Visits tab) and `story` (the Dashboard's
opened row, after Outcome). It opens on the **latest two comments and the add box**, the rest behind "Show N earlier comments" (`foldComments`);
comments post at once through their own endpoints, **not with Save changes**; Ctrl / ⌘ + Enter posts; a failed post keeps the words and the draft's
`_id`. A comment's ⋯ (own: Edit comment / Delete comment, with an inline "Delete your comment?") sits inside the bubble, never portaled. The Dashboard's
closed rows carry a blue comment count on a computer or tablet (`useVisitCommentCounts`). **Checked in Chromium in a harness** (dark, light, 900 / 390px,
stubbed API); never in the real app with real logins — check Edit visit, View visit, the opened row and the profile's Visits tab with a login that holds
Comment and one that doesn't, an old-box visit, and Undo after deleting a customer that has comments. Not built: notifications, mentions, replies,
reactions, a "who commented" filter, and an audit view of deleted comments (the rows are kept).
