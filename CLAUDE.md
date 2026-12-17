# Easy Stones Website

Live app with real users (sales/delivery/admin staff). Regressions in shared
components silently break screens far from the one being worked on — this
file exists to stop that class of bug from recurring.

## Known open issues live in `KNOWN_ISSUES.md`

Bugs that have been found but not fixed yet are tracked in
[`KNOWN_ISSUES.md`](KNOWN_ISSUES.md). Check it before working on an area it
lists (currently transfers and the Daily Work Report), don't fix entries in it
unless asked, and when a fix lands move the entry to its **Fixed** table with
the commit.

## Shared components: audit every usage before changing rendering behavior

`src/components/shared/**` (`CustomSelect`, and anything else reused across
tabs/modals) is used inside many different containers: plain pages, scrolling
sidebars, and stacked modals. A change that fixes the screen you're looking
at can silently break the component everywhere else it's mounted, because
those call sites aren't visible from the one diff you're testing.

**Before changing how a shared component renders, positions, or stacks**
(anything touching `createPortal`, `position`, `z-index`, `overflow`, or
event listeners like click-outside):

1. `grep -rn "<ComponentName" src/` to list every place it's used.
2. Check what container each usage sits in — a modal, a scrollable panel, a
   sticky header — not just the one you're editing.
3. If the change affects stacking (`z-index`) or clipping (`overflow`),
   re-check it against `grep -rn "z-index" src/**/*.css` — see the incident
   below for why.

## Pagination: one component, one flow, everywhere

Every paginated list uses `src/components/shared/Pagination.tsx` with its page
state from `usePagination()` in `src/components/shared/paginationConfig.ts`.
Rows per page is always **25 / 50 / 100, default 50** (`ROWS_PER_PAGE_OPTIONS`,
`DEFAULT_ROWS_PER_PAGE`) — the component no longer accepts custom options.
Changing rows per page goes back to page 1; changing a search/filter/sort
calls `resetPage()`. Pass `totalCount` so the bar shows "Showing 1–50 of 312".
The look (numbered pages with "…", Rows select on the right) came from the
Customer List design, which the user preferred over the old "Page n of T" bar.
On phones (<600px) the same pager shows only the page numbers, centred,
after the last card and scrolling with the list — never pinned to the screen,
and with no box of its own. A screen whose list scrolls inside a panel must
let the pager scroll with it on phones (see the end of `src/features/checkin/log/CheckInLogPanel.css`).

When adding a list, don't hand-roll a pager or a different size set (the
Customer List had its own until 2026-10-03). Check the server endpoint's
`limit` cap allows 100 before wiring it up. If the page lives elsewhere (e.g.
the URL, like the Customer List's `?p=`), keep your own state but start at
`DEFAULT_ROWS_PER_PAGE` and reset to page 1 on a size change.

## Customers: one API, one dropdown list

Every customer route is under `/api/customers` (2026-10-06): create `POST`,
edit `PUT /:id`, delete `DELETE /:id`, the Customers page list `GET /list`
(+ `/cities`, `/view-counts`, `PATCH /bulk`, `POST /possible-duplicates`),
password reset `PUT /:id/password`, active/inactive `PATCH /:id/active`,
import and duplicates `/import/*`, `/duplicates/*`. The old addresses
(`/api/sales/customers`, `/api/partners…`, `/api/admin/customers…`) still
answer as aliases until cached apps update — see KNOWN_ISSUES.md's Cleanup
due. Don't add a customer route anywhere else: the cache-busting middleware
in server.ts matches on the path, and a create living at
`/api/sales/customers` is why new customers didn't show in the dropdown for
ten minutes. **Bulk delete** (2026-10-17, the Customer List's selection bar,
Delete switch only) is `POST /bulk-delete` + `/bulk-delete/undo`
(`src/routes/customerBulkDelete.ts`, tested): every customer is saved whole to
`customerdeletebackups` before it's removed, and Undo restores it under the
same id so what points at it by id finds it again. Above 10 the confirmation
asks for the count to be typed (`src/utils/customerBulkDelete.ts`). What a create/edit may write is `src/utils/customerRecord.ts`
(never password, login state, the map point or the rep's name).

Every customer dropdown reads the one shared list,
`useCustomerOptions()` in `src/api/customerOptions.ts` (or SalesPage's
`customerOptions`, which is the same list), shaped by
`src/utils/customerOptions.ts`: the name rule, A–Z sort, the city under the
name, and search by name/city/contact. A new customer dropdown uses those —
don't map `/api/customers/dropdown` by hand again.

## Sales reps: one rule, one list

Who can be picked as a sales rep is decided once, in `src/utils/salesReps.ts`
(2026-10-10): `isSalesRep` (sales_rep, manager, director, admin — never the
shared `admin` login, drivers or CSRs). The customer rep picker and Customer
List filter use `toSalesRepList` (by id; deactivated reps kept, marked, for
filtering — the Add/Edit customer form offers them only when already set).
Every dropdown that saves a rep's **name** — Selection Sheet (every branch, the
visit's branch group first — owner, 2026-11-07; it was the visit's branch only),
Delivery (your branches), Location's sales person (any branch) —
uses `useSalesRepOptions()` in `src/api/salesRepOptions.ts`, built on
`salesRepNameOptions`: active reps only, A–Z, and whoever is already saved
stays at the top. A new rep dropdown uses those; don't filter
`/api/salesreps` by hand again.

Every rep dropdown and filter also **looks** the same (the Customer List
filter's format, the user's call 2026-10-10): a search box, None /
Unassigned first, then reps under a heading for their branch (branches and
names A–Z, "Other" last) with you marked "(you)" — `groupRepOptions`. On a
form that's `src/components/shared/form/RepPicker.tsx` (not FormPicker);
the Customer List filter renders the same groups. A filter that ticks
**several** reps is `src/components/shared/form/RepFilterPicker.tsx`
(2026-11-01): the closed field says who is ticked ("All reps", a name,
"8 of 14 reps"); its list has search, optional All / None, `extras` rows
before the reps (Unassigned, Me, My team), the branch groups with an optional
count per rep, and a `note` line; it floats in its container (never portaled)
and is a bottom sheet on phones unless `phoneSheet={false}`. The Route
Planner's Filter uses it. A new rep dropdown or filter uses these.

Something **new** at a branch starts with a rep by one rule too,
`startingRepFor`: the person creating it if they're a sales rep, else that
branch's **Sales person** (Users & Roles → Locations → Sales defaults; staff
read it as `defaultSalesRep` from `GET /api/admin/locations`), else what
the screen did before. New customers and deliveries get it on the form
(`useStartingRep()`), new check-ins from the server when they're logged
(so the Selection Sheet opens with a rep). It never replaces a rep someone
already set or picked. **Paused for check-ins since 2026-10-12** (owner's
request): `NEW_VISITS_START_WITH_REP = false` in `src/routes/checkIn.ts`, so
new visits and their Selection Sheets start with None until it's set back
to `true`; customers and deliveries still use the rule.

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

## Locations: one dropdown, one order (2026-10-17)

Every single-choice location field and filter is
`src/components/shared/form/LocationPicker.tsx` (the user's call): the
blank choice ("All locations" on a filter, None where a form allows it), the
home location marked "· Home", then every other location A–Z, with a search
box from 8 choices — `orderLocations` / `matchLocations` in
`src/utils/locationFilter.ts`. It's in every Filters panel (LocationFilter's
`LocationField`, the Check-In Log's own panel), the customer, delivery
transfer From/To, freight, cart checkout, Location RDC and lost-sale forms,
the staff check-in page and the QR modal. Checkbox lists (Inventory, Users'
Locations, the Customer List filter, the import's branch mapping) and the
Daily Report's route cells keep their own controls but use `orderLocations`
(the route cells put the report's own branch first). A new location dropdown
uses LocationPicker; don't build a location `<select>` or FormPicker again.
Its list floats inside its field (never portaled), and it scrolls only
itself to keep the highlighted row in view — `scrollIntoView` scrolls `body`
too (it's a scroll box, index.css), which jumped the page when it opened.

**A hidden location: "Demo" (2026-11-26).** The App Store review login `app.review` works in a location called Demo with 8 invented
customers so Apple's reviewer never sees a real one (`scripts/seed-app-review-demo.ts`: dry run, `--apply`, `--remove`). Nobody
else is offered it: `staffData.locationsList()` / `locationNames()` leave out `HIDDEN_LOCATIONS` (`src/utils/hiddenLocations.ts`,
tested) unless `includeHidden`, and `GET /api/admin/locations` sends it only to a login assigned to it by name. So it is never a
branch (a login assigned every real branch is still company-wide in `fuelman/access.ts`), is on no Daily Report or delivery board,
and isn't in any dropdown. `locationBriefs` / `locationByName` still see it (duplicate checks, customer saves). **Its 8 customers
are ordinary customers** — logins that see every customer show them as "Demo – …" while they exist, so seed close to submitting and
`--remove` after approval. A new location read that feeds a dropdown or per-branch screen goes through those two functions.

## Dates: one calendar, one folder (2026-10-17)

Every date, month and year field is `src/components/shared/calendar/` (the
user's call; design in the claude.ai artifact **Calendar picker canvas**,
https://claude.ai/artifact/5kTECs8HvXNyPAnHTMHg3a): `DatePicker`, `MonthPicker`,
`YearPicker` and `DateTimePicker` in `Calendar.tsx`, the look in `Calendar.css`,
every date rule in `calendarDates.ts` (tested). Values are plain strings
(`YYYY-MM-DD`, `YYYY-MM`, `YYYY`, local `YYYY-MM-DDTHH:mm:ss.000`) and
`onChange` gets the string, not an event. **Never use a native
`<input type="date|month">` or build a picker by hand**, and don't do a
picker's date arithmetic (shift a day/month, clamp the 31st, name a month)
elsewhere — add it to `calendarDates.ts`. A calendar bug is in those three
files. The week starts on **Sunday** (`WEEK_STARTS_ON = 0`, owner 2026-11-16, matching
the phone's calendar). Anything that draws or groups a week reads it
(`startOfWeek` / `weekBounds` / `monthGrid` / `weekdayLabels`): the pickers, the
Sales Planner (`weekStartOf`), Resources' week headings, the Route Planner's
Schedule panel grid, Follow-ups. Never hand-roll a "Monday of this week" or a
month grid again. The one exception is the Delivery Schedule board, a
Monday–Friday work week of its own (`utils/deliveryWeek.ts`). The popover floats inside its field (never portaled — the
CustomSelect incident) and falls back to a bottom sheet on phones, or on
desktop when the box around the field (modal body, scrolling panel) has no
room (`choosePlacement`), so check a new use inside a short modal. Don't wrap a
picker in a `<label>` (a click inside the open calendar is forwarded to its
button and closes it) and don't put `overflow: hidden` on an ancestor of a
bare picker (the Daily Report's `.dr-datenav` lost its). A screen on a branch's
clock passes `today` (holds). The Check-In Log's Filters panel uses a
`MonthPicker` (sets month + year) and a `YearPicker` (clearing the year clears
the month). Not done: typing a date straight into the field (it was possible
with the native inputs).

## Scheduling: one form, one rule set (2026-10-29)

Anything that puts an entry on a rep's calendar is
`src/components/shared/schedule/ScheduleActivityForm.tsx` (design: claude.ai
artifact **Schedule activity form canvas**, https://claude.ai/artifact/UZhEot9fsANGStM4yKyAaQ):
the Sales Planner's add / edit activity (`ActivityDialog`), the Route Planner's
Add to calendar / Reschedule (`ScheduleVisitSheet`) and its Schedule panel's
add / edit. Each is a thin adapter that passes a fixed customer or a picker,
`bookedOn(date)` and an `onSave`; don't build a fourth. It's on FormModal (no
Cancel, the ✕ asks about unsaved changes). The rules are `src/utils/visitSlots.ts`
(tested): opens on today until 6 PM, tomorrow after (`defaultVisitDate`); the
start is the first free slot between 9 and 5, or the next quarter hour today
(`earliestStart`); a new visit is **30 minutes** and a booking with no end time
counts as 30 whatever length is chosen (`DEFAULT_VISIT_MINUTES`, in
`scheduleRecord.js`, which the .ics feed uses too). Overlaps, the same customer
twice in a day, a start already past and a full day **warn and never block**
(two reps can visit at once). No Today / Tomorrow chips (owner, 2026-10-29).
Type (Visit / Call / Drop-off / Other) is on every screen. The server checks
every write (`src/utils/scheduleRecord.ts`: real times, end after start, a known
type; PUT can't change userId or source) and a new entry carries its own `_id`
so a repeated POST answers 200 `alreadySaved`. Old entries with no end time are
not backfilled.

## Sales Planner on a phone (2026-10-29)

Under 640px (where the phone tab bar is) the planner is laid out by the last
block of its rules in `src/pages/SalesPage.css` ("Sales Planner on a phone");
tablet and desktop keep the rules above it. Design: claude.ai artifact **Sales
Planner mobile redesign** (https://claude.ai/artifact/GumfdseBzFVABVrq5jAwMn).
One header row ‹ date ›, the Day / Week / Month switch under it, a "Today"
button only when the period on screen doesn't hold today
(`isCurrentPeriod`), the Day view's subtitle ("Today · 9 stops",
`relativeDayLabel`), no column header in the Day view, and **adding is the
dashboard's round +** (`DashboardAddButton`, fixed above `--app-bottom-h`; the
toolbar's Schedule Activity button and `.pl-new` are gone since 2026-11-01). A stop shows its time in its own column and its length when
it saved an end; the pencil and bin become one "⋯" (`.pl-kebab`) that opens
a bottom sheet (`PlannerActionsSheet`: Directions / Open profile / Edit schedule / Delete
activity), built on the form template's sheet (`.fm-sheet`, `--fm-*` tokens, 48px `.fm-opt` rows, Cancel in `.fm-sheet-foot`; 2026-11-17). **Calendar redesign (2026-11-16, on `feat/calendar-redesign`):** a phone has
**Day and Month only** (a left-over Week becomes Day), no ‹ › arrows, no Today button
and no week strip — the date is the button that opens the shared calendar picker, and
Month is a number and a stop count per day where a tap opens that day
(`MonthGrid`'s phone branch, `.pl-pcell`). Above 640px each Week/Day column's header is
the date on the left, a gold route icon (that day's Optimize route, two or more of your
stops) and + on the right, then one line saying how full the day is (`daySummary`, tested)
with a load bar; a stop's menu is **⋯** — Directions, View details, Open profile, then Edit schedule and
Delete under a line (`PlannerStopMenu`; Edit / Delete only when it's your stop).
On a phone the **Day view is a timeline** (design A of the 2026-11-16 canvas): the time left of a
rail, a dot per stop and a card beside it; today's list gets a red **NOW** line (`DayStops`,
`nowLineIndex`) and stops that have ended fade (`isPastStop`, `useNow` ticks each minute).
The Visits tab's **Today panel** (`DashboardAside`) is the same timeline in small (time, rail and dot, customer,
**⋯**, red NOW line, ended stops fade) with the planner's stop menu (`salesPlanner/stopActions.ts`, a separate
entry so the Dashboard doesn't pull in the planner chunk): Directions, View details, Open profile, Edit in Calendar.
**Directions** reads the customer record when tapped (a stop carries only a name) and opens
Google Maps (`directions.ts`). **View details** (2026-11-17) opens the customer's basic card, the
one the dashboard's Find a customer opens without Full profile (`onOpenVisitCard`, threaded as
`onViewDetails` through `CalendarPanel` / `DashboardAside`); Open profile is still the full profile.
Rules in `SalesPlannerMobile.css` / `SalesPlannerWeek.css`, checked by `e2e/planner.mobile.spec.ts`). The extra parts (`.pl-time`, `.pl-kebab`,
`.pl-drawer`, `.pl-sub`) are in the markup on every screen and hidden above
640px. `.pl-more` is the Month view's "+N more", not the ⋯.

## Sales Report tab: monthly sales per customer (2026-11-18, on `feat/customer-sales-report`)

Customer profile → **Sales Report** (`profile/SalesReportTab.tsx`) shows one customer's sales by
month from the SPS report **Sales by Customer - Monthly** (tax not included, all locations). The
owner uploads the Excel in the app: Customers ⋯ → **Import sales** (`import/SalesImportModal.tsx`,
needs Import); the file is read by `src/utils/customerSales.ts` (`readSalesSheet`, tested — one
year, Jan–Dec, names unique, amounts in cents) on the screen for the preview and again by the
server, which refuses a file it can't trust before writing. **Postgres only** (new since the
customer cutover, no MongoDB copy): `customer_sales_monthly` (one row per year / month / report
name) and `customer_sales_imports` (the log, with the names that matched no customer), migration
`drizzle/0014_customer_sales.sql`, data layer `src/db/customerSales/` (tested on PGlite). An
import **replaces its whole year**. Rows are matched to a customer **when read** — its `sps.key`,
else its company name, both through `spsKey` — so connecting or renaming a customer needs no
re-import; names matching nobody are listed after the import (no fuzzy matching, owner's call).
**Import sales is three steps like Import from SPS** (design: claude.ai artifact **Import Sales Flow**,
https://claude.ai/artifact/Nvgh55Mf4aa5C9SwCDx3Pp): Upload and file check → Check names → Results. A report
name that matches no customer is listed with look-alike suggestions (`suggestCustomers`) and a customer
dropdown; the person picks or skips, and a pick is saved in `customer_sales_links` (migration 0015, gone with
the customer) so the next file's same name goes straight there. Routes `src/routes/customerSales.ts`:
`GET /api/customers/:id/sales?year=` (needs the full-profile switch), `POST /sales/preview` (writes nothing)
and `POST /sales/import` (with `links`), mounted before the other customer routers. Not built: per-location
splits, more than the monthly report. New tables reach RDS with `npm run pg:migrate -- --apply` on Render.

## Customer profile header and tabs (2026-10-29)

Design: claude.ai artifact **Customer profile header redesign**
(https://claude.ai/artifact/Ghe3d6UBu5zmFKYDU5pKbN — desktop, tablet, phone,
dark, empty, loading, long lists, delete check, phone ⋯ menu). The header is
`src/features/customers/list/CustomerProfileHeader.tsx` with its styles in
`profile/CustomerProfile.css` (`.cp-*`, on the Customer list's `--cl-*` tokens,
so dark/light follow the app). There is **no Dashboard icon and no Customers
button**: a **✕** goes back to the list, and a **⋯** menu holds Edit customer /
Delete customer… only for logins with `manage_customers` / `delete_customers`
(`canEditCustomers` / `canDeleteCustomers`). What the menu holds and where it
shows is `profile/profileHeaderRules.ts` (tested): up to 700px the status picker
moves into it, on a phone so do Call and Directions. The ✕ and ⋯ copy the forms
template (`.fm-close`, the Selection Sheet's "…"). The sections show as labelled tabs when they fit beside the Add button, else as **one section bar that opens a menu card** (`profile/SectionMenu.tsx`; design: claude.ai artifact **Profile Section Menu**, https://claude.ai/artifact/CgPSBxMgobnNkVuvXU2Vui). The header measures the space (`asMenu`, `.cp-bar--menu`), so a phone, a narrow tablet or a seventh tab need no breakpoint. Add is the round + on a phone (above `--app-bottom-h`). Each
tab has **one** Add button in the header (Add visit / resource / contact, Link
partner); a tab with nothing on it shows `TabEmpty` (which holds the button) and
the header's hides. Visits and Resources use the shared `Pagination`. The
Resources tab is Dashboard → Resources' own rows (`ResourceTable` /
`ResourceCards` from `features/dashboard/resources`, `showCustomer={false}`;
owner 2026-11-06: both look the same) — **a change to those rows changes both
screens; check both**. A row opens View resource (files, notes, status); the
server names who logged each one (`uploadedByName`, `customerHistoryResponse`).

The Customers list owns the Edit customer form and Delete and stays mounted under
the profile, so the profile asks for them through `customerBridge.ts` (window
events: edit / delete request, and "saved" so the profile reloads). Delete asks
its own check first (`DeleteCustomerDialog`), then the list deletes without
its native `confirm`. A row menu in a table is `profile/RowMenu.tsx`: it sits on
the screen beside its button (the list's `anchoredMenuStyle`) because the tables
clip, which is why `.resources-table tr:hover` no longer scales — a transformed
row becomes the reference frame of a fixed menu inside it and sent the menu off
the page. A new menu inside a table must be checked with the mouse over the row.

## Customer profile → Network: a table with a section per type (2026-12-01, on `feat/network-tab-grouped`)

Design: claude.ai artifact **Network Tab Redesign** (https://claude.ai/artifact/TnoQWZsCCY6kDjf8r7mFdK), option **B**
(owner's pick of A–D, both A and B were drawn grouped; B won on density). `profile/NetworkTab.tsx` over **`profile/networkRules.ts`
(tested; never re-implement a rule)**: the sections, in the owner's order, are Fabricators · Builders (every builder in one) ·
Contractors · Designers · Architects · Dealers · K&B · Other; a section with no partners isn't drawn, a type not named lands in Other
(its chip sits beside the status, e.g. "Floor covering"). **Architect and K&B are not customer types yet** (`TYPE_OPTIONS`,
`utils/customerForm.ts`): their sections appear on their own once those types are added — adding them is a separate decision (the
Add/Edit customer form and the list filters read that list). Search (name, contact, phone), **All | Needs a visit** (not visited in
more than `NEEDS_VISIT_DAYS` = 45, or never — my default, owner unanswered; the age turns amber past 30 and red past 45), sortable
Partner / Last visit columns (per section; Last visit starts "longest ago, never first"), a collapsible heading per section with
Collapse / Expand all, and the shared `Pagination` once there are more partners than rows per page (it cuts across sections,
`pageGroups`). The row's ⋯ is the shared `RowMenu`: View profile, Unlink partner…; the whole row opens the profile. **Unlink asks
first** with `UnlinkPartnerDialog` (Keep link is focused; a bottom sheet on a phone) — `handleUnlinkPartner` in
`useCustomerActions.ts` no longer uses the browser's `window.confirm`. **Layout follows the tab's own width, not the screen's**
(container queries in `NetworkTab.css`, like the Details tab, since the sidebar changes how much room it gets): 900px and up the
table; 600–899px two lines per partner (name over status, contact over phone); under 600px a card per partner with a 44px Call
pill and a Sort button. Checked in Chromium at 1440 / 1100 (760px panel) / 820 / 700 / 430 / 390 / 360, dark and light; **never on
a real iPhone or iPad with real logins**. Not built from the canvas: Plan visit in the row menu (the Calendar's add form plans
for the profile's own customer only), a Call item in the menu, a "contacted" date. The old `.network-*` / `.partner-*` rules were
deleted from `SalesPage.css`.

## Customer profile → Details tab: the visit leads (2026-12-01, on `feat/details-tab-redesign`)

Design: claude.ai artifact **Customer Details Tab Redesign** (https://claude.ai/artifact/VR5ddcQiC7HMp2zPK5vhyK), option **C**
(the owner's pick of A–D). `list/CustomerDetailsTab.tsx` lays out: the **Visit schedule** card first (`profile/VisitScheduleSection.tsx`:
next due in large type, a state pill — On track / Due soon / Due today / Overdue by N days — the cycle bar from last visit to due with a
today mark, **Plan visit** and Override), the **Snapshot** beside it, a **worth-a-look row** (only unsubscribed marketing email and no
resources placed — `headsUp` in `list/detailsRules.ts`, nothing before the history has loaded), then Pricing & Moda (the level as a chip
with its margin, `splitLevel`), Marketing (state pill, a mailto link with copy) and Quick note, and Account & security for admins. The
cycle maths is `profile/visitCycle.ts` (tested) and only presents what the server's schedule answer carries (`lastVisit`, `nextDue`,
`today` on the branch's clock); the rhythm and the due day stay `src/utils/visitCadence.ts`'s. **Plan visit** reuses the Dashboard
Calendar's add form: `onPlanVisit` (SalesPage → CustomersView → CustomerProfile → the tab) sets `planRequest`, goes to the Dashboard
and `DashboardPage` opens the Calendar tab with `scheduleRequest = { customerId }` once (`onPlanRequestTaken` clears it); shown only
with `view_dashboard`, and does nothing if the People filter excludes the viewer's own calendar. All new CSS is `.cl-dt-*`, scoped under
`.cl-dt`, and lays out by the tab's own width with container queries (the sidebar changes how much room it gets); `.cl-sec` / `.cl-kv` are the
drawer's (View details) too and were not touched. Checked in Chromium (dark, light, 390 / 820 / 1240px, an overdue customer) with a
stubbed API; **never opened in the real app with real logins** — check a customer with no visits, a Not-tracked one, and Plan visit end to end.

## Visit types and Resource types: in the database, set by managers (2026-10-31, on `feat/admin-types`)

The lists behind the Add visit and Add resource dropdowns are the `VisitType` /
`ResourceType` collections, edited in Admin → **Visit Types** / **Resource
Types** (`src/features/types/`, one `TypeListTab` for both). Nothing in the
code names a type any more: `VISIT_TYPES` and `resourceTypes.ts` are gone, and
`familyOf` became `typeInfoFrom` (family, label and order come from the
record). A new dropdown, filter or rule reads them through `useVisitTypes()` /
`useResourceTypes()` (`src/api/typeLists.ts`); the server checks a visit's type
against the collection (`src/routes/visits.js`). `name` is what records store
and never changes; `label` is what staff read and can be renamed. Managers add,
rename, hide / show and **reorder** (the order is everyone's dropdown order;
saves on drop through `PATCH /reorder`, which takes the whole id list). A hidden
type can't start a new visit but stays valid on the ones that have it; delete is
never for the 10 built-in visit types, and a type records use is deleted only
by **moving them to another shown type** in the same step (the delete check's
"Move them to", 2026-11-01): `src/services/typeReplacement.ts` (tested in
`typeLists.test.ts`) rewrites the visits' purpose / the resources' type, a
title, placement visit and calendar note that still say the old type, links an
older resource to its placement visit, and deletes, in one transaction; an
ambiguous older placement is a 409 that changes nothing. A visit
type carries `fields` (notes, outcome, follow-up none / optional / always) that
the form and `cleanVisitFields` follow — `visitFieldsFor(type)` takes the
record, not a name. Each list has four switches on the Users & Roles card (add,
edit, reorder, delete; `src/utils/usersAccess.js`), plus one **Manage both type
lists** (`manage_type_lists`) that holds all eight; `manage_users` holds them too.
No migration grants them to other roles. `src/services/seedTypeLists.ts` fills
an EMPTY collection once, from the old lists plus any name old records carry
(hidden); after that editing it changes nothing. A resource's type is checked against the list on
add and on a change of type (`resourceTypeRefusal` in server.js): unknown or hidden
is refused, the type it already has can stay.

**Resource families are a list too** (2026-11-01, on `feat/moda-counts`): the
`ResourceFamily` collection, managed in a **Families** section under the
Resource Types list (the same `TypeListTab` / `TypeForm`, `kind: 'family'`,
`/api/resource-families` on the same router; the four Resource Types switches
cover it — no new permission). A type's `family` stores the family's `name`;
the server refuses a family that isn't on the list or is hidden (the one a
type already has can stay). The five the code used to name are built in
(`STARTING_RESOURCE_FAMILIES`, seeded once into an empty collection): renamed,
reordered, hidden, never deleted — `tower` and `binder` are what the Moda
counts read. Deleting a family moves its types to another shown one
(`replaceFamily`, recounting Moda in the same transaction). The family order
is the Family dropdown's and Dashboard → Resources' Filters groups'; a family
a manager added shows in Other's colour with the first three letters as its
phone tag (`familyColour` / `familyTag` in `resourceList.ts`). Read the list
through `useResourceFamilies()`; never name a family in code again.

## Moda Display and Binders: counted from resources (2026-11-01, on `feat/moda-counts`)

Design: claude.ai artifact **Moda counts from resources**
(https://claude.ai/artifact/RwLQGxLHFaVfpf8HiinAEk). The profile's Display and
Binders are the customer's **Active** resources by family — a **Display
towers** resource makes Display Yes (Installed; tabletops don't), a **Sample
binders** one adds its Qty — plus `modaEarlier`, what was typed or imported
before that no resource accounts for (owner's calls: tower only, Inactive /
Archived don't count, Edit customer may still type a total, recount every
time). The rule is `src/utils/modaTotals.ts` (tested); `modaDisplay` /
`modaBinder` stay stored so the list, filters, map and export read them as
before. **Every write that changes a customer's resources recounts** in the
same save (`src/services/modaCount.ts`: `resourcesOf` before, `recountModa`
after): resource add / edit / move / delete (`customerResources.ts`), the Visits
tab's placement delete (server.ts), a type's records moved on delete
(`typeReplacement.ts`), a type's family change (`recountForFamilyChange`) and
a duplicate merge (`customerMerge.ts`). A new one must too. Edit customer's
typed values go through `typedModaFields` (never below what Active resources
hold — 400 with the reason). A customer saved before the rule gets its earlier
count the first time its resources change, so no count goes down;
`scripts/moda-switch.ts` (dry run, then `--apply`) does everyone at once.
Screens: `GET /api/customers/:id/moda` (`useModaSummary`), the drawer's
`ModaTiles.tsx`, and Add / Edit resource's "Binders" / "Towers" Qty label
(Binders starts empty) and its change line ("Binders 6 → 9").

## Resources and Team Files (2026-10-30, on `feat/resources-redesign`)

Design: claude.ai artifact **Resources Redesign Canvas**
(https://claude.ai/artifact/TSMaMjGbsD5o1WDD7CYUiu, Option A). Dashboard →
Resources is one list, the resources placed at customers
(`src/features/dashboard/resources/`): search, the shared `LocationFilter`
panel with resource types (grouped by family — tower, tabletop, binder,
samples, other: `familyOf`) and Logged by inside it, what's ticked shown as
removable tags, and ⋯ (`RowMenu`) with **Export this view** / **Export all
resources**. A table on desktop (Note and Logged by fold away under 1024px),
cards grouped by week on a phone (`useIsPhone`); a row opens the resource.
The rules are `resourceList.ts` (tested). A resource has a **Qty**
(`src/utils/resourceForm.ts`, shared with the server: a whole number 1–999,
missing = 1; never backfilled). Add / Edit / View resource is
`src/features/resources/form/` on FormModal (no Cancel; View is the same
shell read-only with Edit resource); `components/sales/ResourceModal.jsx` is
gone. Who may edit / delete one is the visit rule with its uploader as the
logger (server's `resourceAccessArgs`, the screens' `canModifyVisit`).
`GET /api/dashboard/resources` also sends `qty`, `notes`, `status`,
`customerLocation`, `city`, `company`, `contactName` and `uploadedByName`.

Resource writes now live in `src/routes/customerResources.ts` (2026-10-31).
The actor owns a new resource; clients cannot change ownership or link metadata.
A resource's `visitId` and its placement visit's `resourceId` are durable links.
Resource/history/calendar creation, edits, deletes and moves commit together in
one transaction; notify after commit. Legacy matching must be unique across
exact title/type, day, author and available metadata; ambiguous matches return
409 without changing anything. Never restore first-title-match synchronization.
`src/services/resourcePlacement.ts` also resolves deletion through the Visits tab.
Customer profile/detail reads and customer create/edit responses share
`customerHistoryResponse` in `src/routes/customerHistory.ts`: full-profile
permission does not widen the separate Visits read scope.

Incoming transfers (owner's decision, 2026-10-31; status added 2026-11-03): a
receiving branch may change only **expected delivery date, slab count and
status** — Scheduled / Delayed / Completed / Cancelled (`RECEIVING_STATUSES`),
once the sender has it on a truck; once cancelled only the sender restores it
— through `PATCH /api/deliveries/:id/receiving` and `IncomingTransferForm.tsx`.
On the receiving side **Completed = received**: setting Completed marks it
received, leaving Completed un-marks it, and Mark received completes it
(`receivedFieldsForStatus` / `statusForReceived` in `transferAccess.ts`). The
sender controls driver/ship date, dispatch, Pending and deletion. Read access to both
branches must never be reused as shipping-write access (`transferAccess.ts`).
A transfer the sender never logged is recorded by the receiver with **Log
arrival** (2026-11-03, owner's calls: ship date = arrival day, added to both
Daily Reports even when submitted, anyone with Edit on the Delivery Schedule
at their own branch): `POST /api/deliveries/arrivals`, saved as the sender's
transfer, received — see `src/features/delivery/README.md`. That is the one
place a submitted report gains a line without being reopened.

**Team Files** (2026-11-28, on `feat/team-files-page`; design: claude.ai artifact **Team Files Build**,
https://claude.ai/artifact/Ts8Pm4YaRnRBjYwCiqBL4X, from the older **Team Files Page Canvas**
https://claude.ai/artifact/NRBYg5zf4Ycw8NCuMrpd97) is its own Sales page (`team_files` in `navPins.js`,
`src/features/teamFiles/`): folder tree with counts, Pinned (one list for the team) and Recent, search across every
folder, a details panel, drag files in / drag a row onto a folder to move it, an upload queue (one file at a time,
progress, retry, 200 MB refused before sending), Rename / Move / Replace / Change link, a delete check with the
server's count, Copy link (`?folder=&file=`), phone cards with a bottom sheet and a round +. Rules are
`src/utils/teamFiles.ts` (tested); the page is `TeamFilesPage.tsx` over `useTeamFilesData` (reads, URL, writes) and
`useTeamFileUploads`. **Every read and write goes through `src/db/teamFiles/`** (MongoDB or Postgres by `DB_SMALL`),
never the model: the data is on Postgres and the first draft of the router wrote to Mongoose, i.e. to the stale copy.
`src/routes/teamFiles.ts` serves `/api/team-files`, and the old `/api/sales-dashboard/*` addresses as aliases with the
same rules (Cleanup due in KNOWN_ISSUES.md). Tests run the whole job through the real routes on **both databases and
compare every answer and stored row** (`src/db/teamFiles/*.parity.test.ts`).

**Nation Wide and locations (2026-11-28, owner's calls):** the top of All files has a built-in **Nation Wide** folder
and one folder per location (`src/services/teamFileRoots.ts`, made the first time anyone opens Team Files, then at
most every 10 minutes, matched by place never by name; hidden locations get none). Only a top-level folder carries a
place (`team_files.scope`, migration `0043`: `''` general, `nationwide`, `location:<name>`); everything inside inherits
it. Rules: `src/utils/teamFilesScope.ts` (tested, shared by the server and the page). **Read**: Nation Wide, general
folders and your own location (all-locations logins read every one); another location's folder is absent from the
tree, list, search, Pinned, Recent and by id (404). **Change**: three switches on the Team Files card — View, **Manage
own location** (`manage_local_team_files`: your assigned locations' folders; an all-locations login: every location's,
never Nation Wide) and Manage (every folder, Nation Wide included). Built-in folders can't be renamed, moved or
deleted by anyone. The migration (`TEAM_FILES_MIGRATION`) gives every Dashboard role View + Manage own location and
every `manage_users` role Manage; a director / manager who should change Nation Wide must be ticked for Manage.
**Not hidden:** a stored file's own address (listings are hidden, a link someone already has still opens). A renamed
location leaves its old folder and gets a new one. **In-app viewer**: pictures and PDFs open in `FileViewer` (pdf.js
via `components/shared/viewer/`, shared with the receipt viewer: zoom, pinch, all pages, ‹ › through the folder); the
side panel shows a PDF's first page; a new tab is offered only if a PDF can't be drawn. **Run
`npm run pg:migrate -- --apply` on Render for `0043`** — the deploy does not, and every Team Files read fails without it.
**Never opened in a real browser or with real logins** — check desktop, tablet, phone, light and dark, a View-only
login, a Seattle login, drag-and-drop, a 150 MB upload and a real multi-page PDF on an iPhone.

## iOS app and Team Location (2026-11-19, on `feat/ios-app`)

The iOS app is the live site in a Capacitor shell (`ios/`, `capacitor.config.ts`; it loads the site so the
sign-in cookies stay first-party). The app is named **Easy Surfaces** (bundle ID `app.easysurfaces`); the company is Easy Surfaces, doing business as Easy Stones, and the website keeps the Easy Stones name. **Staff sign-in only** on `/login`: the supplier-portal fallback (`supplierSignInFallback.ts`) was removed
2026-11-22 at the owner's request, who will handle suppliers' sign-in later; suppliers use `/supplier` directly. **Location tracking** is `src/utils/locationTracking.ts` (tested): 7 AM–6 PM on the person's workdays
on their **branch clock** — **workdays** = Monday–Friday, minus a day they logged **Personal Time Off**, plus a
Saturday / Sunday when they have a non-cancelled calendar entry or (a driver) a delivery on their `drv_<username>`
column (`DayFacts`, read per request by `src/db/locationPoints/workDays.ts`; an In-office admin day is a normal workday) — enforced by the server (`POST /api/location-tracking/points` drops anything
outside) as well as the app; kept 90 days (`src/jobs/locationRetention.ts`); table `location_points`
(Postgres only, with `location_consents`: migration `0017_location_tracking`). Switches on
Users & Roles → **Location Tracking**: `track_location` (that role is tracked) and `view_team_locations` (sees the
tracked people on their team, by `teamScope.ts`; others answer 404). Nobody holds either until an admin ticks it.
**Admin → Team Location** (`src/features/teamLocation/`, nav `team_location`) is the manager's screen: people
with last seen, a Google map, and one person's trail for a day. **The phone collector** (`src/features/locationCollector/`, mounted in App.tsx): only in the iOS app, only for a
staff login whose role has `track_location`; consent screen first (`CONSENT_VERSION` — bump it when the wording
changes), then the community background-geolocation plugin collects inside 7–6 (a point per 45 s), unsent points
queue in localStorage per person and go in batches of up to 200, "Location on until 6 PM" pill, Settings prompt
when iOS location is off. Info.plist has the Always / When-in-use text and `UIBackgroundModes` location. **Never
run on a real phone yet** — test a full day on an iPhone. **Consent is recorded on the server** (`location_consents`, one row per person per
`CONSENT_VERSION` — bump it in `utils/locationTracking.ts` when the wording changes): Allow calls
`POST /api/location-tracking/consent`, the server refuses a person's points (403 code `consent`) until the row
exists, `/status` says `consented`, and Team Location shows "Hasn't agreed to share location yet". The record is
never deleted with the points. **Universal links (built since 2026-11-19, fixed 2026-12-10):** `src/utils/appLinks.ts` lists the paths the app owns (served to Apple at `/.well-known/apple-app-site-association`, declared in `mobile/app.json`); `NativeLinks.tsx` goes to a tapped link whether it arrives while the app runs or is the link that launched it (`getLaunchUrl`, once per launch), and asks an open Sales page for its `?tab=` (`requestSalesTab`) — so a receipt reminder's button opens Credit Card Receipts in the app. Gmail / Outlook on iPhone may open it in their own browser instead; Android has no link file or intent filter yet. Never tried on a real iPhone. Not built: push (needs the Apple
developer account).

**Locate now — outside the window, only when an admin asks (2026-11-20, on `feat/locate-on-request`).** The owner
first wanted continuous 24/7 tracking of everyone with the app, including personal phones; I advised against it
(privacy law, App Review, HR's sign-off covers 7–6 only) and they chose **location after 6 PM only when an admin
requests it**. Rules `src/utils/locationRequests.ts` (tested): switch `locate_on_request` (Users & Roles → Location
Tracking → **Locate on request**, nobody holds it until ticked); the person must be tracked, on the asker's team
(404 otherwise) and have agreed to the **current** wording (`CONSENT_VERSION` is now **3**, one short paragraph, `consentBody` in
`collectorRules.ts`: when, why, that your manager sees it, and that a manager may also request it outside work hours — the
owner asked for little detail (2026-11-22); version 2 was the long wording; everyone is asked again); a
**reason of 5–200 characters is required** and kept; one open ask per person (15-minute `REQUEST_TTL_MS`, then it
expires); you can't ask about yourself. Routes `src/routes/locationRequests.ts` (tested): `POST /locate`,
`GET /locate?userId=` (the log), `GET /locate/:id`, and for the phone `GET /locate/pending` (who asked and when —
**never the reason**) and `POST /locate/:id/answer`. The answer is kept **with the ask** in `location_requests`
(migration `0019`, `src/db/locationPoints/requests.ts`, 90-day cleanup with the points) and **never in
`location_points`**, so ordinary points are still dropped outside 7–6. **The person is NOT notified when asked and
nothing is shown on their phone** (owner, 2026-11-22; consent wording bumped to `CONSENT_VERSION` 3, `consentBody` in
`collectorRules.ts`, so everyone re-agrees — the old "you get a notification each time" promise is gone, and the
`askedNotice` push + the "Location sent to …" notice were removed). Phone: `useLocateRequests` (in `LocationCollector`)
answers an open ask silently whenever the app is in front — at start, on resume, every minute — with one
`@capacitor/geolocation` reading (`answerRequests.ts`, tested). Admin: Team Location's **Locate now** button (greyed until the person has agreed to
the current wording), `LocateDialog` (FormModal S, reason required), a status line while it waits (checked every 4 s),
the answer as a blue ring on the map, and the person's log of asks. **Not built / limits:** a *silent* push that
wakes a closed app to answer — iOS doesn't guarantee background wake, so an ask to a force-quit or Low Power phone
stays "Waiting" until the app is next opened (that needs native Swift in `AppDelegate` and a real iPhone with the
APNs key; the next phase). New HR / legal sign-off should cover the changed wording before this goes live.

## Location tracking v2: complete data, live view, why-quiet, access log (2026-11-22, on `feat/location-tracking-v2`)

The owner's calls: **completeness over battery** (all window, Low Power Mode doesn't reduce it; a dead
phone is the only gap and the screen says so). **Battery tuning, 2026-12-01 (owner reported fast drain; `nativeCollector.ts`):** the watch
used `BestForNavigation` and never paused, keeping GPS on all window. It now uses `High` (≈10 m), `distanceInterval` 50 m,
`pausesUpdatesAutomatically: true` and `activityType: OtherNavigation`, and the "still here" fix is `Balanced`. iOS sleeps GPS while the phone
is still, so a still phone sends only the "still here" points. **Needs a new app build; compare a full day's trail and battery on a real iPhone
against build 18 before trusting it.** If still too heavy: `Balanced` and 100 m, **live view by polling, not push** (Lambda can't hold sockets; 150–200
tracked people), **the access log is admin-only and the tracked person never sees it**, **no 24/7 tracking** (the 7–6
window and Locate now stay; I advised against 24/7 — if it is ever built it is an opt-in tier with its own consent
wording, the window then becomes per-person data). Tables (migration `0029`, Postgres only): `location_latest` (one
row per person, written in the same transaction as the points and **only forward in time**, so a late backlog never
moves anyone back), `location_device_health` (the phone's heartbeat: battery, charging, queued, app version; newest
wins) and `location_view_log` (append-only; kept **1 year**, `VIEW_LOG_RETENTION_DAYS`, not deleted with the points).
`GET /team` reads `location_latest` + health + `dayFactsForPeople` (three queries for everyone) — one small snapshot per
poll (the screen polls every 15 s, never two at once, refetches when the tab returns); it returns `quiet` (why a person
who should be reporting isn't: permission, battery ≤15/≤5 %, Low Power, a backlog, plain silence — `quietReason` in
`src/utils/locationHealth.ts`, only on a day tracking is on) and `device`. `POST /heartbeat` needs `track_location`, holds
no position. `cleanPoints` also drops a **bad fix** (a jump over 300 m faster than 90 m/s from the previous / newest
saved point, `dropped.teleport`) and a point may now be **48 h old** (`MAX_POINT_AGE_MS`; the window is still read on the
point's own time). A trail answers with `gaps` (`trailSegments`, 12 min); miles are summed per segment and the map draws
no line across a gap. **The access log** is written only by the server: every trail (fail-closed — no trail is shown if its
line can't be written), every Locate now, and the map once per viewer and person per 12 h (`LIVE_LOG_EVERY_MS`, best
effort). `GET /access-log` needs `view_location_audit` (Users & Roles → Location Tracking → Access log; **404** without
it); Team Location has an **Access log** tab, and that switch alone opens the page. Phone: flush every 30 s / 10 points,
a heartbeat every 5 min and at once when the battery falls to 15 % / 5 %, and a "still here" position after 5 quiet
minutes (the watcher only fires on movement, so a gap really is missing data). **Native plugin (2026-11-22, `plugins/location-health/`, Swift, linked through `ios/App/CapApp-SPM/Package.swift` by
`npx cap update ios`):** the real permission level ("always" / "when-in-use" / "denied"), Low Power Mode, battery and
charging (it replaced `@capacitor/device`), **significant-change monitoring** (iOS may relaunch a force-quit app when the
phone moves; needs "Always"; the plugin restarts it when it loads again) and a **durable on-disk queue** of unsent points
per person (`PointStore`, Application Support, readable after the first unlock; the collector keeps localStorage too and
joins the two by point id, `mergeQueues`). Web side `locationHealthPlugin.ts` + helpers in `backgroundLocation.ts`; every
call is guarded because **the app shows the live site, so this web code also runs in older builds** that have no plugin
(they report "unknown" and behave as before). Swift tests: in `plugins/location-health`, `xcodebuild test -scheme
LocationHealth -destination 'platform=iOS Simulator,id=…'` (not `swift test`: Capacitor is iOS-only); the whole app
builds for the simulator with it. **Needs a new app build (and `cap update ios` already done) before any of it exists on a
phone, and has never run on a real iPhone:** unproven are whether a background relaunch by significant change actually runs
the web layer's collector (the Swift side only restarts monitoring; iOS gives a relaunch ~10 s), and how long
"Always" stays granted. **Not built:** marker clustering, stops (dwell), the access-log Excel, a silent-push wake before
7 AM. **Run `npm run pg:migrate -- --apply` on Render for `0029`.** The retention job is still in-process
(`startLocationRetention`) — it needs an EventBridge schedule when the server moves to Lambda, and Lambda needs RDS
Proxy (or connection reuse) for 200 phones posting every 30 s.

**The "Set location to Always" card can't be closed (2026-11-29, iOS build 18):** a tracked person on While Using / Ask Next Time sees it on every app open with Open Settings as its only button — no ✕, no Later — until Always is on. A role holding **Can skip the Always prompt** (`skip_always_location_prompt`, Users & Roles → Location Tracking, nobody holds it until ticked; `TRACKING.SKIP_ALWAYS`, `canSkipAlwaysPrompt`) keeps the ✕ and Later (hidden until the app next comes to the front); `GET /api/location-tracking/status` sends `canSkipAlways` and `useLocationConsent` follows it. Per role, not per person. Needs build 18; the server side is live with the website. Canvas: **Location Permission Flow** banner boards.

**Android (2026-11-22, on `feat/team-location-redesign`):** the same Capacitor shell, `android/` project and a Java
`LocationHealth` plugin (`plugins/location-health/android/`, same interface as the Swift one; plus `requestAlways` and
`openBatterySettings`). The collector already ran on any native platform; the consent screen is platform-aware
(`platformWords`) and discloses use "when the app is closed or not in use" for Google Play. **Never run on a real Android
phone**; **pushes (Locate now, Send Notification) are Apple-only until FCM is built**; Google Play's background-location
declaration is the slow step. Everything is in `docs/ANDROID_LAUNCH.md`.

**React Native app (2026-11-22, `mobile/`, on `feat/team-location-redesign`):** the owner chose to move the Swift code to React Native
(Expo), so the app is now `mobile/` — the live site in a WebView plus native screens in TypeScript — replacing the Capacitor shell and its
Swift / Java plugins (those stay in the repo until the new app is proven on real phones; nothing is deleted). Sign-in (`mobile/src/auth`,
the Swift `NativeLogin` ported: staff and supplier through `POST /api/customer/login`, Face ID / fingerprint through the secure store) and
a **bridge** (`mobile/src/host`): the website's `@capacitor/core` plugin calls (App, Keyboard, PushNotifications, Geolocation,
BackgroundGeolocation, LocationHealth) are answered by Expo modules through `CapacitorCustomPlatform` + `PluginHeaders` +
`nativePromise/nativeCallback`, so **no website code changed**; `src/features/nativeApp/hostBridge.test.ts` runs the real `@capacitor/core`
against it. **The collector runs in React Native, not the page** (`mobile/src/collector/`, `expo-location` + `expo-task-manager`; the
owner chose `expo-location` over a paid background-geolocation library, 2026-11-22): `core.ts` is its rules as plain TypeScript with
every outside thing passed in (`core.test.ts`, 15 tests, run by the root `npm test` — `vite.config.ts` includes `mobile/src`), driven by
the background task and a 30 s timer, resumed from saved state on a launch with no page. **Consent, the "location is off" banner and
answering Locate now are native too** (`mobile/src/location/`, `mobile/src/locate/`, mounted in `mobile/App.tsx` over the site): the
phone shows the agreement itself and posts it to `/api/location-tracking/consent`, the website draws neither inside the app
(`phoneOwns` in `useLocationCollector`), and an open Locate now ask is answered silently at most once a minute (collector timer and
app foreground). **The page's own `navigator.geolocation` is answered by the phone too** (2026-11-23, `mobile/src/host/geolocationShim.ts`, injected with the bridge shim; tested): without it WKWebView asked for location a second time for the website (Route Planner's dot, Optimize route) although the app already had it. Page calls go to the app's `Geolocation` plugin, which returns the collector's newest point if under 20 s old (`host/lastFix.ts`); a visit's stamp asks for `maximumAge: 0` and still gets a fresh read. App only, needs a new app build; not tried on a real iPhone. **A closed iPhone app is restarted by a geofence (2026-11-23, after a phone showed no data 8:53–11:06 AM; `mobile/src/collector/wake.ts`, tested):**
the collector keeps a 200 m circle around the newest in-window position, `WAKE_TASK` calls `wake()` (→ `resume()` + tick) when iOS fires it, and
Team Location's "No data" line now says the app may not have been running (`PersonPanel.tsx`). Unproven: whether iOS (26 especially) relaunches a
force-quit app, and a phone that never crosses the circle isn't woken. Android is not restarted. Still true: an ask outside 7–6 waits until the app is next opened. **On a real iPhone since 2026-11-26:** the owner runs the TestFlight build (iOS build 13, `app.easysurfaces`) and reports everything works; the individual checks (a full tracked day, a force-quit relaunch by the geofence) weren't itemised, so keep the "Unproven" lines above until someone confirms them. Android is still never run on a real phone. Known
losses and unverified parts are in `mobile/README.md` (Android push needs FCM). The App Store submission steps are `docs/IOS_APP_STORE.md`. The web `/login` page renders nothing in any native app (`CustomerLoginPage`), so a native
sign-in screen is mandatory on every platform (the earlier Capacitor Android app had none: its login was blank).

## Send Notification: an admin's message to people's iPhones (2026-11-21)

Admin → **Send Notification** (`src/features/notifications/`, nav `send_notification`): pick people (search, a
branch heading ticks only those with a phone) and send a message of up to 120 characters under the fixed title
"Easy Surfaces". Rules `src/utils/pushSend.ts` (tested), API `src/routes/pushSend.ts` at `/api/push-send`
(`GET /people`, `POST /`; tested), the sender is `sendPushToUsers` (`src/services/apns.ts`). Switch
`send_notifications` (Users & Roles → **Notifications**; nobody holds it until an admin ticks it). Recipients are
limited to the **sender's team** (`teamScope.ts`; All-location logins reach everyone), deactivated people excluded;
an id outside the team is dropped, never confirmed. Only a person with a **registered phone** (signed in to the iOS
app, notifications allowed) receives it — the screen greys out the rest and the answer names who had none. **Not
built:** a log table (each send is only a server log line), scheduling, templates, sending to a role, and opening a
specific screen on tap (every push opens `/sales`). `POST /api/push-devices/test` also takes an optional `message`.

## Phone tab bar (2026-10-18)

Under 640px SalesPage shows a bottom tab bar instead of the drawer
(`src/components/sales/PhoneTabBar.tsx` + `.css`; owner's design: claude.ai
artifacts **Phone tab bar canvas** https://claude.ai/artifact/Qxs7fJxBs6MGJYiXowkirQ
and **Phone menu search** https://claude.ai/artifact/GZ622Er9juw3MXzr6JjySA).
Dashboard · two modules (Sales, Operations by default) · **More**. What sits
on the bar, which tab is lit and what the page search finds are in
`src/utils/phoneNav.ts` (tested): the bar takes the first two modules the login
can open in the admin's Side Nav Order and More lists the rest, so a new page
or module in `navPins.js` shows up with no phone-specific change (its icon goes
in `src/components/sales/navIcons.ts`, shared with the desktop rail). Customers
lives only inside Sales. More = account row (profile, cart, theme, sign out),
a search box for pages, Pinned, then the other modules; pins are still set on
desktop. Tablets and desktop keep the rail and the drawer. The bar sets
`body.has-phone-bar` (hides every page's drawer menu button —
`.sidebar-toggle-btn` and the Dashboard's `.dashboard-sidebar-toggle`; a new
page's own menu button needs adding there) and `body.phone-bar-up` while it's
on screen (`.sales-container` ends above it); it steps aside while a text box
has the keyboard. Its
z-index (96–98) is below every form, modal and the cart, so those cover it.

## Check In permissions: one card, one file (2026-10-14)

Check In, the Check-In Log and the Selection Sheet share one Users & Roles
card, **Check In**, with three sections: Check In (`create_checkins` — the
Check-In button, the staff `/checkin` page, saving a check-in and its phone
autofill; `view_checkin_qr`), Check-In Log (`view_checkins`,
`manage_checkins` = edit visitor details, `delete_checkins`) and Selection
Sheet (`edit_selection_sheets`, `send_checkin_email`). Every key, its section
and the rules live in `src/utils/checkInAccess.ts`; the routes, the screens,
the side nav and the card all read it, never a hand-typed string. A save to
`PUT /api/checkin/:id` needs the switch for what it changes
(`missingEditPermission`: details vs. sheet fields). **A new permission for
any of these screens goes in that file, under its section** — the card is
built from it, and `checkInAccess.test.js` fails if a key has no switch or
lands on another card. Kept the old key names (stored on every role);
`CHECKIN_MIGRATION` gave both new keys once to every role holding
`manage_checkins` (owner's call: everyone keeps what they had). The
**Kiosk** role (seeded if missing, not a system role) holds only
`create_checkins`: a front-desk tablet's login. Anyone who can check in but
open no Sales page (`isCheckInOnly` in `navPins.js`) is sent from `/sales`
and `/` to `/checkin`, and the header hides its Sales link.

## Selection Sheet: one customer copy, printed and emailed (2026-11-07, on `feat/selection-sheet-print`)

What a customer or fabricator gets is direction A of the claude.ai canvas
**Selection Sheet — customer copy** (https://claude.ai/artifact/F6qJqYpyfiuWiqyvaS8Viz;
the owner's comments on it set every rule here; the staff form keeps its own
canvas). **The email is the printed sheet** (owner's call): logo + "Stone
Selection" with the day and branch; Prepared for / Fabricator / Your sales rep,
each a name over a phone or email; Your selections (#, material, lot, slabs,
size, Price / SF only when asked — **no slab count per row**, "Ask your rep"
for a material with no price); Notes (printed notes only); **Hold Policy** —
the policy word for word plus three steps; footer with the branch address left
and **its phone right** (`letterheadFor(loc).phone`, only with the branch's own
address). What it says is `sheetDoc` in `src/utils/selectionSheet.ts` (tested);
`buildSelectionSheetHtml` (print) and `selectionSheetEmailHtml`
(`src/services/emailService.ts`) only lay it out — change both together. The
print page sets `@page { margin: 0 }` so browsers print no date / about:blank /
page count of their own. The email is fluid with no media queries and survives a **forward** (an
Outlook forward dropped our text-align and text-transform): the three people
are blocks in an `align="left"` cell, written with no space between them,
three across the 600px email's width and on a phone one per line (so an email
address stays on one line; each width is a table's width attribute, which a
forward keeps — 2026-11-09), labels typed in capitals; one row per material. A forward
also ignores `color: inherit` (links went blue) and a `<div>`'s width / height
(the step rings stretched into their words; the people lost their widths):
name colours outright, size with table-cell attributes, space with margins
or padding (2026-11-09). In
**dark mode** it shows the gold mark (`favicon.png`) beside "EASY STONES" as
text, never the full logo image (its dark lettering vanished), and phones /
emails are our own `tel:` / `mailto:` links in the text's colour. Subject
"Selection Sheet: <name>", sent as "Easy Stones" (owner, 2026-11-07), reply-to the rep.
The Email pop-up asks **Home Owner** (their email, without prices first) or
**Fabricator** (typed address — a check-in keeps no fabricator email — with
prices first); both send the same sheet.

## No route answers "any login" (2026-10-14)

`authenticate` also accepts **website customer** logins (permissions `[]`)
and check-in-only ones (Kiosk), so a route with only `authenticate` /
`verifyAnyAuth` / `verifyToken` is open to them. Every Sales route needs a
permission check. A list many screens share (customer dropdown,
`/api/salesreps`, product admin and uploads, the ZIP lookup) uses
`requireSalesPage` — staff with at least one side-nav page (`hasSalesPage`
in `navPins.js`). Lost Sales uses `lostSaleAccess.js` (the screen's own
rules, shared with the server), the Dashboard's team resources need
`view_dashboard`, and a customer's quick note `view_customers`. Left open on
purpose: `/api/admin/locations` (already trimmed for non-managers; the
check-in page needs it), `/api/user/me`, change-password, the pinned-tabs
and route-planner-filter routers (the user's own data).

## Passwords: one hasher, argon2id behind a switch (2026-12-04, on `fix/native-hasher`)

Every password (staff, customers, suppliers) is hashed and checked by `src/services/passwordHash.ts`
(tested, and cross-checked against Python's argon2-cffi both ways) — never call `bcryptjs` for one again.
`hashPassword` / `verifyPassword` / `needsRehash` / `upgradedHash`. It uses Node's own `crypto.argon2`
(Node 24.7+; no native package for Lambda), argon2id with OWASP's minimum settings (19 MiB, 2 passes, 1 lane),
on a worker thread — bcryptjs held the whole server still for ~130 ms per sign-in. `verifyPassword` reads
bcrypt **and** argon2id, so nothing stored is ever invalid. **New hashes are bcrypt until Render has
`PASSWORD_HASH=argon2id`** — set it only after this deploy is live everywhere (an old instance can't read an
argon2 hash, and rolling the code back past this commit would lock out anyone already upgraded). With it on, a
correct sign-in whose stored hash is bcrypt gets a new one right after (`upgradeStoredHash` in server.ts for
staff and customers, compare-and-set so a password changed meanwhile is kept; `checkPassword` for suppliers),
so people migrate by signing in; the rest are hashed fresh whenever a password is set. A password over 1,024
characters, or not text, never matches (and a missing one can't be hashed). Tests that fake `bcryptjs` must
return hashes that start `$2b$10$`. `unknownAccountGuard.ts`'s dummy check is still bcrypt: switch it once most
accounts are argon2.

## Staff sign-in: temporary passwords and invites (2026-10-15)

Staff sign in on `/login` (the one door; `/admin/login` still works). A
**temporary password** (Add / Edit user) gets only a **setup session**: a
30-minute token signed with a key *derived* from `JWT_SECRET` and a cookie
scoped to `/api/auth`, so no other route or token check can accept it — keep
it that way rather than adding "refuse setup tokens" checks elsewhere. The
app opens on "Choose your password" (`ChoosePasswordPage`, shown by
`ProtectedRoute`), and saving it signs them in for real. Temporary passwords
expire after 7 days. An **invite link** (`/set-password?token=…`; old links say
`/admin/set-password`) works once, and saving it signs them straight in. Both
use `ChoosePasswordCard`. Every password change — their own, a first
password, an invite, an admin reset — bumps `sessionVersion`, which every
staff token carries as `sv` and `authenticate` checks, so older sessions end.
`authenticate` also refuses any account still on a temporary password. The
rules live in `src/services/staffSession.ts`, the routes in
`src/routes/userOnboarding.ts`; a new way to sign in or set a password goes
through them. Five wrong passwords lock an account for 15 minutes
(`User.incLoginAttempts`); Users & Roles and `/admin` badge it "Locked"
(`lockedUntil` in `src/utils/userForm.ts`), Edit user → Sign-in has **Unlock
now** (`POST /api/admin/users/:id/unlock`, `manage_users`), and any password
reset or chosen password also lifts it (`clearSignInLock`).

## Users, Roles & Permissions, Locations; team access (2026-10-16)

Users & Roles is three Admin-rail pages (`users`, `roles`, `locations` in
`navPins.js`; one screen, `UsersRolesTab`, with a `section` — the module is
`src/features/users/`, Side Nav Order included). Users also opens
for **team access**: the `manage_team_users` permission (Users & Roles card →
Team) lets a manager/director see the people at their own locations, who is
online, and **deactivate / reactivate / unlock** them — nothing else (no add,
edit, delete, passwords, Roles, Locations; those stay `manage_users`). Which
people: the role's `manageableRoles` (Roles & Permissions → "People … can
manage", chosen per role by an admin), only those whose locations are **all**
the manager's, never themselves or an admin. Rules in `src/utils/teamAccess.ts`
(shared), the guard in `src/services/teamAccess.ts`; the Users list, presence,
active and unlock routes use `usersAccess` / `memberAllowed`. A new Users
action for managers must go through them. Nobody holds the permission until
an admin turns it on.

**One permission per action (2026-10-16).** Every Users & Roles action has its
own switch (`src/utils/usersAccess.ts`: view/add/edit/reset sign-in/
deactivate/unlock/delete users; view/edit/add/delete roles; view/add/edit/
delete locations; side nav order), on the Users & Roles card in sections.
`manage_users` is now **Full access**: it holds every one, so existing roles
lost nothing. Any action in an area opens that area's page and loads its list
(no separate "view" needed). Routes use `requireAction(key)` /
`requireArea(area)` / `usersAccess(key)` (`src/services/teamAccess.ts`), never
a hand-typed `requirePermission('manage_users')`; screens use `can(user, key)`.
A new Users & Roles action goes in that file's `USERS_ROLES_SECTIONS` (the
card is built from it; `usersAccess.test.js` fails if a key has no switch).
Left on `manage_users` on purpose: the Delivery Schedule's column arranging.

## Who is online (2026-10-16)

Users & Roles → Users list has an **Online** column, a live "Online now (N)"
filter and "Last seen …" for people who are away. Every signed-in tab opens a
socket (`PresenceReporter` → `src/api/presence.ts`) that says who it is
(`presence_hello`, a staff token only — customers are refused) and, at most
once a minute while the mouse/keys/touch are used in a visible tab,
`presence_active`. The server keeps the list **in memory**
(`src/services/presence.ts`: one entry per tab, **Active** until 10 minutes
without activity, then **Idle**; device from the browser's User-Agent) and
pushes it (`presence_update`) only to sockets whose user has `manage_users`;
`GET /api/admin/users/presence` is the first load. `lastSeenAt` (written at
most every 5 min while online and on the last tab closing) and `lastLoginAt`
are on the User record. One server instance only — two would each hold half
the list. A phone's background tab disconnects, so it shows "Last seen". The
display rules are `src/utils/userPresence.ts`.

## Permits: sources and the accuracy rules (2026-10-11; King County 2026-10-14)

Sales · Permits (`src/permits/`) pulls building permits each morning from 20
offices in King, Snohomish and Whatcom counties. **One file per source** in
`src/permits/rules/` (who it is, its county, its exact lead type names, how a
record copies) plus a reader in `src/permits/sources/`, listed in `RULES`
(`permitRules.js`) and `readers.js` under the same id. `sync.js`, the API and
the screen are generic over them — adding an office is a rules file, a
reader and tests (`rules.test.js` checks every source keeps the contract).
The county filter lists all 39 WA counties (`places.js`); a county is
"covered" once a source names it.

- **Whatcom**: the county (Tyler EnerGov, contacts with phone/email) and
  Bellingham (ArcGIS layer, names only). The EnerGov search **ignores its
  date/type filters**, so the reader walks newest-issued-first.
  Bellingham's month check also looks up a saved permit by number if it drops
  out of the issued-date query (2026-10-24): the city can move or clear its
  issue date. Only a source-confirmed correction updates it. A cleared date is
  saved as null, retaining the record while excluding it from issued leads,
  exports and contractor counts; an unexplained disappearance stays a warning.
- **King**: the county outside cities and Auburn, Bellevue, Burien, Issaquah,
  Kenmore, Kirkland, Mercer Island, Sammamish, Snoqualmie through
  **MyBuildingPermit**'s public search (no published API — the calls its page
  makes; it refuses big searches, so a week at a time, split down to a day,
  then by status; a row outside the asked days stops the run; its "to" date
  is midnight, so only offices that stamp a time of issue — Kirkland,
  `stampsTime` — are asked a day further, and a timed row from a midnight
  office stops the run); Seattle (open
  data + each permit's portal page for the contractor's license); Renton
  (EnerGov, same reader as Whatcom); Shoreline (eTRAKiT's CSV export, a day
  at a time, 100-row cap → fails loudly). Bellevue's own ArcGIS layer lags
  on status (new homes "Pending" for days after issue), so its list comes
  from MyBuildingPermit and the layer only adds value/owner/units per permit.
- **Snohomish** (2026-10-20, on `feat/snohomish-permits`): the county outside
  cities, read from its own monthly **Issued Residential / Commercial Permits**
  spreadsheets (`snohomishcountywa.gov/Archive.aspx?AMID=132` / `133`, no
  login; rules `rules/snohomishCounty.js`, reader `sources/snohomishCounty.js`).
  The PDS Permit Portal (Amanda) was checked: its public search only finds one
  permit by number or address (it's for scheduling inspections), so it's the
  "Look it up" link, not a source. Each file holds only its own month (a row
  from another month, a missing column or a non-spreadsheet stops the run), is
  posted some days into the next month, so permits are up to a month
  behind. Months are read **whole**, and while the window's month isn't posted
  the newest posted one is re-read (`monthlyReadFrom` in `common.ts`, Monroe
  too, 2026-11-02) — the 30-day window used to fail as empty from the 1st and
  then skip the first days of a month posted late; a month still missing a
  month after it ended fails the run. The applicant (name, company, mailing address) is the only contact —
  no phone or email; the report's `PDS_Contact_*` columns are the county's own
  staff and are never copied. Trade, land-disturbing and sign reports aren't
  read. My defaults on categories: duplex/townhouse → Multifamily, guesthouse
  → Other building, repairs/outbuildings/decks/foundation-only skipped. **The
  county's page says the data may not be used commercially** (RCW
  42.56.070(8)); the owner chose to use it for leads anyway (2026-10-20). Its
  cities sit under the same county filter (`county: 'snohomish'`): **Edmonds**
  through MyBuildingPermit (`rules/snohomishCities.js`, stamps a time of issue),
  and **Marysville** through its open eTRAKiT search
  (`rules/marysville.js`) — Shoreline's reader with Marysville's export columns
  (`createShorelineSource({ label, columns })`); contractor/applicant names,
  job value and description, no phone. **Monroe** reads the city's monthly "Issued Permits Report"
  spreadsheets (`rules/monroe.js`; the page lists only the last few months; a
  permit's valuation lines are added up; contractor phone is in the report) and
  the **City of Snohomish** (`snohomish_city`) reads its Tyler EnerGov site
  through the same reader as Renton in `modern` mode (newer EnerGov: the
  permit and its contacts are separate calls, names only, no phone).
  **Not covered yet** (checked 2026-10-21): Everett (eTRAKiT, login needed —
  my one scripted sign-in with the owner's account was refused, cause unknown),
  Lynnwood and Mukilteo (SmartGov Community portals; Lynnwood's public
  "Issued Permits By Department" report is at `/Public/ReportsView` but I
  couldn't get its form to open by script), Arlington and Stanwood (iWorQ,
  blocks scripts), Lake Stevens (Bitco PermitTrax, script-driven app), Mill
  Creek (OpenGov), Bothell (MyBuildingPermit has only inspections), Sultan
  (MyGov), and Mountlake Terrace, Brier, Granite Falls, Gold Bar, Darrington,
  Woodway (nothing public found). The month-so-far check is a re-read of the
  same report (no second source exists) and finds nothing until the month's file is out.
- **Skagit** (2026-10-21, on `main`): the county outside cities,
  Tyler EnerGov (`rules/skagitCounty.js`, the Whatcom/Renton reader, tenant
  `skagitcountywa`; contractor/owner/applicant with phone and email — an all-zero
  phone is dropped as a placeholder). Leads: Single Family Residence and Modular
  Building → New home, ADU, Residential Addition/Alteration, Duplex/Townhouse →
  Multifamily, Commercial New/Alteration/Addition. **Skipped by the owner's call:**
  accessory buildings/structures (shops, garages), manufactured homes, and trades.
  No monthly report exists to check against, so the month-so-far check is a second
  read of the same search. The county's data has one flood permit dated 2028.
  **Anacortes** (2026-10-22, `rules/anacortes.js`, `sources/anacortes.js`): the
  city's SmartGov portal publishes an **"Issued Permits with Valuation"** report
  (Reports page, no login) — an Exago report that asks for a Date Issued range. The
  reader runs it the way the page's own scripts do, **with no browser**: post the
  portal's form for the report (redirects into `reports-new.smartgovcommunity.com`),
  read the start-up settings from its page, then `wrajax/*.ashx` calls
  (`BaseExecuteCtrl.LoadCallback` → `StartExecute` with the filter string
  `Permits.Date Issued|^|bt|^|from|~|to|…` and export type `csv` → `GetStatus` until
  done → `TransmitExecution` → `ExecuteExport.aspx?eid=…`, a CSV). The range's end is
  midnight and leaves out its own day, so it asks to tomorrow; a row outside the
  window, a missing column or a non-CSV stops the run. If the city or Granicus
  changes that page, the run fails loudly and this is the first place to look. The
  report has the type and address in one cell (types are matched by the city's exact
  names), the applicant's name and the contractor's *name* — no phone or email (the
  WA L&I lookup supplies phones by contractor name), a value, no status. Leads:
  Single Family Building → New home, Cottage Unit and ADU → ADU (my default for
  cottages), Remodel with new sq ft → Addition, without → Remodel, Commercial Tenant
  Improvement → Commercial remodel, the broad "Commercial" → Other building; trades,
  re-roofs, siding, fences, decks, garages/accessory structures, solar, signs,
  right-of-way and land-use applications are skipped. About 100 permits and 10 leads
  a month. The month-so-far check is a second read of the same report.
  **Not covered** (checked 2026-10-21): Mount Vernon (SmartGov, no public reports —
  the city could publish one like Anacortes has), Burlington (email applications),
  Sedro-Woolley (paper), the small towns.
- **Pierce** (2026-10-22, on `feat/pierce-permits`): the county outside cities, from
  the county's public ArcGIS layer `Permits_Pierce_County` (fed from PALS+;
  `rules/pierceCounty.js`, reader `sources/pierceCounty.js` on the shared ArcGIS
  reader). Type, status, valuation, units, sq ft, address, description and a link
  to the permit — **no contractor, owner or applicant**, so no contacts and no
  registry phones. No city or ZIP (the layer is the county's own permits; its
  cities — Tacoma, Lakewood, Puyallup… — aren't in it and aren't checked yet).
  Same skips as Skagit (garages, decks/sheds, farm buildings, pools, walls, cell
  towers, demolitions); a blank work type or "Replacement Permit" is **Other
  building** (2026-10-24), following the broad-type rule, never inferred from its
  description. About 25 new homes a week. **The county's GIS data terms of use were
  not read** (the PDF wouldn't open) — read them before merging. The
  month-so-far check is a second read of the same layer.
  **Tacoma** (same branch): the city's open-data Accela layer
  (`rules/tacoma.js`, `sources/tacoma.js`), updated daily, one row per permit, with
  an **applicant name** (homeowner, contractor or solar company — it doesn't say)
  and no phone. Its types are broad, so Residential/Commercial **Alteration** is
  filed as Other building (never guessed from the description) and **New
  Building** as New home / Commercial new (a backyard cottage or a 6-unit
  houseplex is a "New Building" too — `units` says). Mechanical, plumbing, fire
  protection, demolitions and every non-Building permit are skipped. The layer's
  dates are midnight UTC, read as UTC (Pierce County's are real times, read as
  Pacific). About 7 new homes a week. No terms of use found on the layer beyond the
  city's open-data disclaimer.
  **Lakewood** (2026-11-01, on `feat/lakewood-permits`): the city's public permit
  portal is a Clariti / OnCamino Public Portal (`lakewood_wa.claritilaunch.com`)
  whose pages call a **public GraphQL API with no login**
  (`api.app.oncamino.com/api/v1/graphql`, organization id 450; `rules/lakewood.ts`,
  `sources/lakewood.ts`). The reader asks for the ids of every type under
  "Building Applications", reads the list **newest change first** (checked as it's
  read — out of order stops the run), and takes each issued/finaled/closed lead's
  **issue day from its status history** (the list has none); a permit issued before
  the window is dropped. A permit's page adds description, applicant, owner and
  contractor names (no phone or email), units, parcel and expiry; **no project
  value** is published (the "Building Valuation Fee" is a fee). Leads: Single
  Family New Construction → New home, ADU → ADU, Major/Minor Remodel → Remodel,
  Major/Minor Tenant Improvement → Commercial remodel, "Commercial Building" →
  Other building (broad). Skipped by exact name: trades, re-roofs, windows, water
  heaters, signs, gates, accessory structures, manufactured homes, adult family
  homes, demolitions, solar, walls, pools, change of use. ~30 leads a month; a
  month-so-far check is a second read of the same portal. This is an undocumented
  API behind the portal's own pages: if the city or Clariti changes it, the run
  fails loudly and the query strings in `sources/lakewood.ts` are the first place to
  look. **Puyallup not built** (checked 2026-11-01): its portal
  (`permits.puyallupwa.gov`, CityView) answers scripts with a Cloudflare 403, and
  the city's ArcGIS `PermitToParcelJoin` layer stops at an issue date of 2023-10-12.
  Ask the permit center (253-864-4165) for a feed or recheck.
- **Benton and Franklin (the Tri-Cities)** (2026-11-01, on `feat/benton-franklin-permits`):
  **Richland** (`rules/richland.ts`, tenant `RichlandWAProd`) and **Kennewick**
  (`rules/kennewick.ts`, tenant `EnerGov_Prod`) are Tyler EnerGov, the Renton /
  Skagit reader, with valuation, square feet and contacts with phone and email
  (about 30 and 50 leads a month). Kennewick's "Alteration/Addition" types don't
  say which, so they're Other building; adult family homes, foundation-only,
  decks and outbuildings are skipped. **Pasco** (`rules/pasco.ts`) is eTRAKiT
  hosted by CentralSquare (`pas.csqrcloud.com/community-etrakit`, the old
  `egov-pasco.com` redirects there): Shoreline's reader with Pasco's export
  columns, names only, a day at a time (about 20 leads a fortnight, ~25 s). The
  form's "OWNER BUILDER" / "NONE" / "INFORMATION PROVIDED AT A LATER DATE" are
  not companies. **Not covered:** Benton County outside cities (the only layer,
  `BuildingPermitsAll`, is the assessor's table — issue dates run to the year
  2107 and it was last changed 2022), West Richland, Franklin County outside
  Pasco, and **Yakima County** (Accela, `aca-prod.accela.com/YAKIMACO`, plus
  weekly "Building Permits Issued" PDFs — not read yet).
- **Yakima** (the city; 2026-11-01, on `feat/yakima-permits`): the city's SmartGov
  Community portal (`ci-yakima-wa.smartgovcommunity.com`) publishes the public
  Exago report **Issued Permits for New Buildings** (`rules/yakima.ts`,
  `sources/yakima.ts`). Its runner was lifted out of the Anacortes reader into
  `sources/smartgovReport.ts` (`createExagoRunner`, same browserless steps; both
  cities use it, Anacortes' tests unchanged). **New buildings only** — new homes
  (single family, master plan), duplexes and multifamily, new commercial — with
  the applicant's name and the description; no remodels, no value, no contractor,
  no phone or email. About 17 a month. The city's other report, "Building
  Permits Issued - Previous Month", refuses CSV and is one fixed month, so it
  isn't read; the city could publish a wider report like Anacortes' "with
  Valuation". If the city changes a column the run fails loudly.
- **Kitsap** (2026-10-22, on `main` 2026-11-01): the county's
  Department of Community Development layer behind its Permit Explorer map
  (`rules/kitsapCounty.ts`, the shared ArcGIS reader). Unincorporated land and its
  UGAs only — Bremerton, Port Orchard, Poulsbo and Bainbridge have their own
  offices and aren't read. Value, units, square feet and address, a SmartGov
  link, **no contacts**, no city/ZIP. Same skips as Skagit; ADUs and guest houses
  are ADU / detached; `R-SFR/REPLACE` and `C-DAMAGE` are reported as unsorted.
  The county refreshes the layer in batches (last edit 12 days old when checked).
  About 25 new homes a month. Its GIS terms weren't read.
- **Clark** (same branch): the county's one "Permits - Building" layer for every
  office in Clark County (`rules/clarkCounty.ts`, `sources/clarkCounty.ts`).
  Clark County and Vancouver refresh weekly, **the other cities (Camas, Battle
  Ground, Ridgefield…) only quarterly**. The layer has no address, so the reader
  looks each lead's address/city/ZIP up by parcel serial number in the county's
  address layer (a failed lookup fails the run). Contact is the applicant's name
  (person, builder or architect — not said); no value, size or units. Case types
  RES / NHC / SFR / CMI; re-roofs, solar, signs, racks, cell and inspection-only
  skipped. About 90 new homes a month, ~150 of them Vancouver. Not read: its GIS terms.
- **Thurston** (checked 2026-10-22, **not built**): the only public data is
  Thurston Regional Planning Council's annual residential-permit layer (last
  edited 2024-11, 2019–2023 — useless for leads). The county's Accela portal is
  being replaced by a new Permit Customer Portal (launch announced 14 Oct 2026);
  recheck once it has a public search. Olympia, Lacey and Tumwater not checked.
- **Not covered** (no public data, checked 2026-10-14): Kent (login-only
  portal), Redmond (no public search), Federal Way and Bothell (nothing on
  MyBuildingPermit), the smaller cities, and every other WA county.
- **Lead types** are decided by each source's exact type names, never a
  source-side filter. An office that only publishes a broad type
  ("BUILDING", "Building - Residential", Bellevue's BT) files it as **Other
  building** (`building_other`) — never guessed from the description. A
  building type nobody has sorted is reported on the page.
- **Accuracy checks**: Whatcom against the county's monthly PDF; King County
  against its monthly "Issued Permits" spreadsheet (`kingCountyReport.js`,
  which also fills value/city/units, never over the pull's values); every
  source's month so far found a second way (`recheck`, or a second read).
- **Contractor phones**: the WA L&I registry (data.wa.gov `m8qx-ubtq`,
  `contractors.js`) — by license number (MyBuildingPermit, Seattle) or by
  exact business name with exactly one active license. Kept in its own
  collections and shown beside the source's contact, never written into it.
- **Contractor pop-up**: a license number + Enter in the Permits search box
  (or a contractor's name on a permit) opens `ContractorDialog` — the
  registry's license, insurance, bonds and principals read live
  (`GET /api/permits/contractor/:license`), their permits here (the
  `license` list filter, which also covers names the registry matched), and
  "Open customer profile" if they're a customer, else "Create customer",
  which opens the Add customer form pre-filled (`customerPrefillFor`,
  CustomerForm's `prefill`; the registry has no email — one from a permit is
  used when there is one). A save without details never overwrites a
  details-derived field (Bellevue's BB/BM category: `categoryIfNew`).
  The pop-up's design lives in the claude.ai artifact **Contractor pop-up
  canvas** (https://claude.ai/artifact/4PJbcGViAbRqCCb6iqKUkC — desktop,
  tablet, phone, and the customer / expired / saved-copy / not-found /
  loading / error states). It's built on `FormModal`; **any change to
  `ContractorDialog.jsx` or its `.pm-ct-*` CSS also updates that artifact**
  (owner's rule, 2026-10-14).
- First pull per source reads 6 months; then 5:00 AM Pacific daily, re-reading
  30 days (details re-read once a week where `detailsFreshDays` is set).
  Admin-only permissions to start (`view_permits`, `export_permits`,
  `refresh_permits`).

## SPS customer import: one identity, one plan (2026-10-17, on `feat/sps-connect`)

The plan is the claude.ai artifact **SPS Import Redesign**
(https://claude.ai/artifact/BcFNBYMJE9fQz6bxjmMCte); what's built and what
isn't is in KNOWN_ISSUES.md. A customer is an SPS customer by `sps.key` (its SPS
Name, trimmed and lowercased, inner spaces kept — `spsKey` in
`src/utils/spsSheet.ts`), and the partial unique index refuses a name held
twice; never write it from a request body (`PROTECTED_CUSTOMER_FIELDS`).
**Connect existing customers** (Customers ⋯ → Connect customers to SPS,
`src/utils/spsConnect.ts`, `src/routes/customerSpsConnect.ts`) gives today's
customers their key: exact names unasked, the rest by a person. The **new
import** (Customers ⋯ → Import from SPS, `src/features/customers/import/SpsImportModal.tsx`,
its state `useSpsImport.ts`, each step in `import/sps/`) is five steps
over saved runs (`SpsImportRun` / `SpsImportItem`): the planner
`src/utils/spsImportPlan.ts` gives every SPS name exactly one outcome (held
key → update; exact name → connect; deleted before → asked, never silent;
look-alike → "Need a decision" with Add as new pre-set; else new), the plan is
**frozen into items** at Start and written in batches by
`src/services/spsImportRunner.ts` (an upsert on the key, so a retry or a
restart never doubles; resumed at server start), then the checker looks every
name up and the run is green only with none missing. Undo needs Delete; an
undo's deletions are saved with source `sps-undo` so the next import doesn't
ask about them. What an import may change: SPS sets the rep (a blank one keeps
ours) and the branch, everything else only fills blanks. The old "Import from
Excel" stays until the new one has had a green real import.

## No site header on the staff screens (2026-10-18)

The site header (`Header.jsx`: Products, Live Inventory, Warranty, Contact,
Login) is the public website's. `/sales` and the staff `/checkin` page don't
show it (`hideHeader` in App.jsx, which puts `no-site-header` on `body`); the
side nav's account menu and the phone tab bar sign out, and `/checkin` has its
own Sales / Sign out row. Live Inventory moved into the side nav (Products,
`live_inventory` in `navPins.js`: a link that opens StoneProfits, never
pinned, never a Sales page). The old standalone `/checkin-log` keeps the
header. **Offsets for the header use `var(--app-header-h)`** (App.css: 82px,
0 without the header) — never a hard-coded 82px, which leaves an empty strip
at the top of every staff screen.

## Route Planner: scoped reps, loaded per rep (2026-10-18)

Who the Route Planner offers is decided once, in `src/utils/routePlannerScope.ts`,
by the **locations assigned in Users & Roles** (not role name): admins and
all-location ('*') logins see every rep; anyone else sees the reps working at
their locations (a sales rep gets the same as a manager for now — the owner's
call; narrowing it later is a change to `repsInScope`/`inScopePins` only), their
customers, and the unowned ones at those locations ("Unassigned"). The server
routes live in `src/routes/customerMap.ts` (tested, in-memory MongoDB):
`GET /api/customers/map?reps=<ids>,unassigned` sends only the named reps' pins
(reps outside the scope return nothing), `/map/rep-counts` feeds the Filter's
counts, and `/map/:id` returns one customer's contact details (404 outside the
scope). A **pin is slim** — phone, email, address, notes arrive only when a
customer is opened: the panel is the Customers tab's own `CustomerDrawer` (`src/features/customers/list/`)
(**shared — a change to it changes both screens; check both**), which fetches
the full record itself; `/map/:id` is only for a login without Full profile.
What the map adds is `MapActions` in the drawer's `mapSection` slot (last-visit
age, the stop or booking, Add to calendar / Remove / Reschedule, Add visit, Add
resource). The drawer's ↑↓ steps through the day's route stops when the customer
is on a planned day, and is absent otherwise. **Add to calendar** opens
`ScheduleVisitSheet` (a FormModal with the shared DatePicker: Tomorrow / Next
week / In 2 weeks, the first free start that day, what's already booked —
`src/utils/visitSlots.ts`, tested); it books that day, or moves the existing
entry (`PUT /api/schedule/:id`). On a phone the panel leaves a strip of map at
the top (`.cl-drawer.rpv2-host`). Only **checked reps' customers are loaded** (ticking
one fetches just theirs). The Filter reads Sales reps → **Level** (2026-11-18: a multi-select dropdown under the reps, Level 1–4 with counts, `LevelFilterPicker`; pins carry `level`, none counts as Level 3; saved as `activeLevels`) → Customer type → Days since
last visit; pins are map pins coloured by type (set A, `TYPE_COLORS` in
`features/routePlanner/helpers.ts`) or by last-visit age (the "Type colours | Visit
colours" switch, saved as `routePlannerFilters.pinColors`). Saved filters load
once and save only on a real change (`saveFilter`) — saving the empty starting
value before the real one loaded is what used to reset the rep ticks on every
open. **Location** (`src/utils/geolocationAccess.ts`): since 2026-11-27 (owner: "show
them where they are when they open the map") the map opens on the last known spot
and **asks for the position as it opens** — the browser's / app's own prompt the
first time — then follows it quietly (only while the screen and tab are showing).
A refusal is remembered (`locationWasRefused`) so it doesn't ask on every visit;
only a tap on Locate asks again. The permission itself is the browser's, not ours
to keep (Safari's "Ask each time" will still prompt on each open).
The phone bar is icons plus a three-line More menu (`rail/MoreMenu.tsx`: Find new
leads, Live traffic — a new map option is another row there). The design lives in
the claude.ai artifact **Route Planner pin colours**
(https://claude.ai/artifact/BQ5XYqB2SjbnbgjLYSbnyh). The screen is
`src/features/routePlanner/` (2026-10-24): the page `RoutePlannerV2.tsx`, one
hook per job (`useSavedFilters`, `useMapPins`, `usePanels`, `useDayPlan`,
`useScheduleData` / `useScheduleActions`…), and `map/`, `rail/`, `panels/`,
`customer/` for its parts.

## Route Planner on a phone: Find new leads (2026-11-27, on `feat/leads-phone`)

Design: claude.ai artifact **Find new leads on a phone** (https://claude.ai/artifact/4cQPkTME848RD4sULAAdQC;
8 screens, the owner approved it 2026-11-27). The phone bar's ⋯ → **Find new leads** no longer opens an input inside the
menu (the keyboard covered it): it opens `src/features/routePlanner/leadsPhone/` — `LeadsPhone.tsx` is a search bar fixed to
the **top** of the screen (16px, Enter says Search), recent searches while it has focus, and a bottom sheet (peek → pull up
for the list) of results; `useLeadsPhone.ts` holds its state over the page's one lead search (`useLeadSearch`, which now
answers with what it found and can keep a saved lead on the list), rules in `leadsPhoneRules.ts` (tested). Results are
numbered nearest the map's centre first, and the pins wear the same numbers (`numberedLeadIcon`, `MapCanvas`'s `leadPins`).
A lead's row: Call, **+** (saves it as a New Lead, same as the Tools panel's list) — a saved lead stays on the list as
**Saved** and its pin goes (the new customer pin replaces it). Tapping a row or pin opens the lead's card (Call, Directions in
Google Maps, Save as lead). **The rep is never asked to zoom** (owner, 2026-11-27: "why should the user zoom in?"; centre of the map, not their position):
Places returns at most 20 places, so a map no wider than 10 miles searches what is on screen, and a wider one searches a
**10-mile box around the map's centre** (`searchAreaFor`, `SEARCH_STEPS = [10, 25, 50]`, `boxAround`; `useLeadSearch.searchLeads`'s
third argument is that box). The search bar's panel and the list's heading say which ("10 mi around the map centre" / "this map
area"). **Search wider** (empty-result sheet, and the list's last row) fits the map to the next step (25, then 50 mi), searches
there and stops being offered at 50. After a pan or zoom a **Search this area** pill re-runs the search. A failed search has its own sheet.
Desktop and tablet keep `LeadSearchControl` and the Tools panel's Leads tab. **Never tried on a real iPhone** — check the
keyboard with the bar, the sheet's handle drag and the pill; Directions here is plain Google Maps, not the planner's
"Open in" choice.

## Cart ticks are instant (2026-10-18)

An inventory checkbox shows the slab in the cart the moment it is clicked
(`pendingAdd`/`pendingRemove` in `src/features/holds/cartStore.ts`; `cartKeysOf` is what the
checkboxes read) and the server's answer replaces it — a refusal takes it back with
the reason. Your own change's socket echo is ignored and other people's events are
joined into one refresh of just the slabs that changed (`useSlabLocks`). The cart's
customer also shows at once, and Create hold follows the cart's customer rather than
copying it when it opens. Server: `findSlabs` reads the serial # through a
case-insensitive index (`InventoryItem.ts`), and `addToCart` / bundle removal are one
write each. **Every Cart & Holds model is in `INDEXED_MODELS`** — autoIndex is off,
and until 2026-10-18 they weren't, so the unique indexes that stop two holds on one
slab were never created in production (a startup log line names any that fail, e.g.
on duplicates already there).

## Saving a visit: the server decides, the form doesn't wait (2026-10-23, on `feat/visit-save-server`)

Add / edit visit is `src/routes/visits.ts` (tested in `visits.test.js`, in-memory
MongoDB; mounted in server.ts where the old routes were). The rules are the
server's, from `src/utils/visitForm.ts`: the type must be one of `VISIT_TYPES`
(a legacy type already on the visit may be kept on edit), a type with no
follow-up stores none (`cleanVisitFields`), dates are real days. A new visit
carries its own `_id` (`newVisitId()`); a repeat of the same POST answers 200
`alreadySaved` with the visit it has, so the client's retry can't double it. PUT
answers with the stored visit. Photos/PDFs go to `POST /api/customers/visit-attachments`
the moment they're picked (SalesPage `uploadVisitAttachment`) and Save sends
links; a photo whose early upload failed is still sent as data with Save. On Save
the form closes and the visit shows on the customer at once (`handleSaveVisit`);
the request goes behind it, a failure takes the visit back off and reopens the
form with what was typed, and closing the tab mid-send asks first
(`beforeunload`). A photo uploaded and then never saved stays in Cloudinary.
A visit save refreshes through `refreshVisitData`
(`src/features/visits/refreshVisitData.ts`, tested), for this browser's save and
another's `customer_update {kind:'visit'}`: the dashboard's visit data, the
open profile and the Customers list cache (Last visit) — not the customer
dropdown or resources. A new visit-changing route should emit the scoped event.

## Code layout: one folder per module, props between them (2026-10-23)

The design and its order are `MIGRATION_NOTES.md` §4 (owner's ask: no more
5,000-line files). New and moved screen code lives in `src/features/<module>/`
(page, `components/`, a `use<Module>Data` hook, `<module>Api.ts`, pure rules +
tests, and an `index.ts` that is the only thing other code imports). Data goes
down as props and changes come back as `on…` callbacks; when one module's save
must show in another, `SalesPage` wires the callbacks — modules never import
each other's internals or reach into the shell's state. Context only for
auth, theme and the toast. Files are split by what they do, not by a line count
(owner, 2026-10-24: no 500-line limit) — one clear job per file, so none is
overwhelming to read; a long file that does one thing can stay whole. A move
changes no DOM, class names or CSS. Each extracted module gets a render smoke
test (`*.test.tsx`, React Testing Library). `server.ts` is being split the same
way into `src/routes/<area>.js` routers, checked against a route-table
snapshot so no path, middleware or order changes.

## Deploying server code: Render AND the Lambdas (2026-12-06)

Since 2026-12-06 every API module is served from prod Lambda: Render forwards the prefixes in its `LAMBDA_ROUTES`
(everything except `/api/permits/refresh` and routes not on the list; `forwardSpec(4)` in `src/lambda/modules.ts`)
to API Gateway `https://qqfepwjewe.execute-api.us-east-2.amazonaws.com`. Render keeps the site, Socket.IO, presence
and the timers. **A push to `main` only deploys Render. The Lambdas keep running the code last uploaded**, so after any
change to server code (`server.ts`, `src/routes`, `src/services`, `src/db`, `src/utils` the server reads, `src/jobs`,
`src/lambda`) deploy both, or the two run different versions of the same API:

0. `npm run lambda:verify` first (types, routing, a real build of all three bundles, the secret's key list). `/api/health` `commit` on a
   Lambda is the commit stamped into its bundle (`<sha>+dirty` = deployed from uncommitted changes), so Render and a Lambda can be compared.
1. Push to `main`; wait for Render to say **Live** (`/api/health` `commit` = the pushed sha).
2. `LAMBDA_ENV=prod node scripts/lambda-deploy.ts --all` (builds all three bundles first, uploads only if every build is good; or `--module <name>` / `--function jobs|realtime` when only
   one is touched; `--canary 10` first for a risky change, then `--canary-check` (read-only: CLEAN / WAIT / PROBLEM from the logs) before `--promote`; `--rollback` to undo). It needs AWS credentials and
   `node_modules`; the order it uses is safe (realtime, jobs, then each module). Each zip goes to the CDK assets bucket first
   (`lambda-deploy/<function>/`, 8 MB parts retried, deleted after; `LAMBDA_DEPLOY_BUCKET` overrides) and Lambda takes it from
   there (2026-12-09: the one ~40 MB upload kept dying with `write EPIPE`), so the deployer also needs S3 write / delete there.
3. Check the AWS side: CloudWatch `AWS/Lambda` errors / throttles per `easy-surfaces-prod-api-<module>` and API
   Gateway 5xx (ApiId `qqfepwjewe`), as after any cutover.

Frontend-only changes (`src/features/**` screens, CSS) don't need step 2. A change to `config/lambda-app.yaml`'s source
(`src/lambda/modules.ts`, `src/jobs/registry.ts`) also needs `node scripts/lambda-infra-config.ts --write <aws-infra>`
and a CDK deploy in aws-infra (`npx cdk deploy easy-surfaces-prod-api -c env=prod`; us-east-1 stacks are blocked by the
organisation's policy). Job schedules stay paused (`api.workers.schedulesEnabled`) while Render's timers run the jobs.
**After ANY aws-infra `cdk deploy` of the api stack — including one that fails and rolls back — check every module's `live`
alias and redeploy** (2026-12-08: a rollback put the modules back on version 1, CloudFormation's placeholder, and every
API call answered 503 "No code uploaded to easy-surfaces-prod-api-<module> yet", i.e. staff saw "Connection interrupted").
Run `LAMBDA_ENV=prod node scripts/lambda-deploy.ts --all` from a clean checkout of the commit Render runs, never at the same
time as the `cdk deploy`, then curl `/api/user/me` through Render (401 = real code, 503 = placeholder). Right after a deploy,
auth and sales (warm instances) keep serving the old version for ~3 minutes (alias `AdditionalVersionWeights` on the old
version until provisioned concurrency is READY) — wait, don't edit the alias. A `write EPIPE` from the script: rerun that module.
The secret `easy-surfaces/prod/app` is rewritten whole by `scripts/lambda-secrets.ts` (export Render's env first; it
reuses FORWARD_SECRET / RELAY_SECRET from the file), and a Lambda reads it only at a cold start.

## TypeScript and Node 24 (2026-10-23, on `feat/typescript`)

The plan is `MIGRATION_NOTES.md` §1. Render runs `node server.ts` on **Node
24** (owner's go-ahead 2026-10-23; `render.yaml`, `engines`, `.node-version`
pin 24.22.1), which strips TypeScript types itself, so any file may be `.ts`.
What the server loads must be **plain, erasable TypeScript** (no `enum`,
`namespace` or parameter properties — `erasableSyntaxOnly`), type-only imports
written `import type` (`verbatimModuleSyntax`), never `.tsx`, and every import
naming the file exactly, `.ts` included (`import x from './rules.ts'`) — Node
has no extension guessing. `scripts/check-server-ts.ts` walks what the server
loads and fails on a `.tsx` or an import Node can't find as written (the
missing-`.js` crash of 2026-10-23); `npm run build` runs it first, so on Render
a bad import fails the deploy instead of the live server. `npm run typecheck`
= `tsc` + that check. `.ts`/`.tsx` are strict; JavaScript is read for its
exports but not checked. Shared shapes are in `src/types/` (`Loose` marks a
record not typed yet — a spot to tighten). A shared `.js` file a typed one
imports gets JSDoc types when TypeScript misreads a parameter (`= []` reads as
an always-empty list). A conversion is types only: `git mv`, annotations,
importers updated, no behaviour change; check with typecheck, `npm test`,
`vite build`, and the screen by hand — for a server file also boot `server.ts`
(an in-memory MongoDB is enough).

## Daily Report: More menu and View Log (2026-11-04, on `feat/daily-report-log`)

The day sheet's top bar has one **More** menu (`components/MoreMenu.tsx`, was
Export): the PDF / email / CSV items, then **View Log** under a line (a
branch's day only). The log is `DailyReport.log`, written **only by `$push`**:
Submit, the 11:59 PM job (`claimSubmission(report, log)` — build `log` with
`submitLogFor` *before* setting the submit fields), Reopen with its reason,
both emails (branch list from `notifyDailyReportSubmission`, the Email button
with sender and addresses) and a transfer added after submit (Log arrival). A
new way to submit, reopen or change a submitted day writes its line too.
Rules and wording: `src/utils/dailyReportLog.ts` (tested); route `GET
/:date/log` (`src/routes/dailyReportLog.test.ts`, in-memory MongoDB). Days from
before the log show the one submit / reopen their fields kept (`earlier`),
copied into the log on the next write so nothing overwrites them. Why: Seattle
Nov 3 2026 emailed twice — Jeremy reopened it ("update payments") five minutes
after Scott submitted, nobody re-submitted, and the job signed it off.

## Payments: one entry per payment (2026-11-02, on `feat/payments-page`)

Operations → **Payments** (`src/features/payments/`, nav `payments`): every
payment a branch takes, one entry each, by branch and day — instead of typing
totals into the Daily Report (owner's ask). Design and the owner's calls: the
claude.ai artifact **Payments page prototype**
(https://claude.ai/artifact/4zkVgFWTfDFdtLdfVJjjQh). Rules are
`src/utils/paymentsReceived.ts` (tested), shared by the server and the screen:
Company (the shared customer list), date, method and amount required; methods
are the report's four plus **Return**, saved **negative whatever is typed**
(1000 or -1000 → −$1,000.00); a minus on any other method is refused; a card
reference keeps its last 4 digits only; amounts are cents. A payment is
**voided with a reason, never deleted**, and every add / edit / void is kept in
its `history`. **A day whose Daily Report is submitted is locked** — every
write to it, or moving a payment into or out of it, answers 409; reopening
the report unlocks it (owner's call, so the 11:59 PM auto-submit locks it too).
API `src/routes/paymentsReceived.ts` (tested): `/api/payments-received`
(list by branch + day with the day's status and the branch's own today,
`/summary`, add with the screen's own `_id` so a repeat answers
`alreadySaved`, edit, void). Branch access is the Daily Report's
(assignedLocations). Users & Roles → **Payments** card: View / Add / Edit /
Void, given once to roles holding `edit_daily_report` (all four) or
`view_daily_report` (View) — `PAYMENTS_MIGRATION`. The screen: title with
branch · day; DashboardSearch and the shared Filters (Day, Location — one
branch, no "All" — Method, Show voided) together at the right; a tile per
method that also filters; the list's total line for what's shown (to check
against a deposit slip / card batch / cash count); the round gold + (no Add
in the header); phones put the tiles behind a stats button. The form's
dropdowns use **`keepInForm`** (FormPicker / FormSearchPicker, opt-in, owner
2026-11-02: never the bottom sheet on desktop — below if it fits, above if it
all fits, else the roomier side sized to it, scrolling inside — the form never moves); other forms are unchanged
until the owner decides app-wide. **The Daily Report reads it** (switch-over,
owner's go-ahead 2026-11-02): from `PAYMENTS_FROM_PAGE_SINCE` (2026-11-02, in
`src/utils/dailyReportPayments.ts`) `deriveFromSystem` reads the day's live
entries and `applyDerived` sets the report's Payments from them (every method,
**Return** a fifth method with a negative amount, the total the net) — read
only on the sheet; "Nothing taken today" (every method 0) stands while there
are none; a stored grid with no entries left goes back to not recorded.
Submit / auto-submit freeze it like every derived figure; a day with only
payments counts as activity for the 11:59 auto-submit. The PDF, month view
and CSV (Return count / amount columns) follow. Days before the start keep
their typed grid (no Return row) and show "Payments page: $X" under it
(`usePaymentsSummary`). Tests: `src/routes/dailyReportPaymentsFromPage.test.ts`.

## Credit Card Receipts: the upload is the expense (2026-11-05, on `feat/card-receipts`)

**Moved to the Sales module 2026-11-19** (owner's ask): nav `card_receipts` is under Sales, not Accounting; permissions and routes unchanged.

Sales → **Credit Card Receipts** (`src/features/cardReceipts/`, nav
`card_receipts`) and Admin → **Receipt Categories** (`receipt_categories`).
Design and the owner's calls: the claude.ai artifacts **Credit Card Receipts
Architecture** (https://claude.ai/artifact/64fQdQpmprHrsVuMbnBYDh) and **Credit
Card Receipts UX** (https://claude.ai/artifact/CjnEH4QoPTtBwKt7hWYEvC). Rules are
`src/utils/cardReceipts.ts` (tested), shared by the server and the screens; API
`src/routes/cardReceipts.ts` (tested, in-memory MongoDB) at `/api/card-receipts`;
models `src/models/CardReceipts.ts` (`CompanyCard`, `ReceiptCategory`, `CardExpense`).
- **One card per person** (`CompanyCard`, unique active per user and per card
  ID like `MARU92069`: first 4 letters of the name + the last 5 digits).
- **The cardholder uploads the receipt right after paying, and that upload is
  the expense.** It belongs to the uploader and their card — never to a name or
  digits printed on the receipt (Apple Pay prints other digits). The branch is
  their home location, saved on the expense. The photo / PDF uploads when picked
  (`POST /attachments`); the screen makes the `_id`, so a repeat answers
  `alreadySaved`; the same day + total already saved answers 409 `repeat` until
  "Save anyway" (`confirmRepeat`).
- **No drafts since 2026-11-26** (owner: "the user needs to fill everything to submit"; on `feat/receipt-fees`, uncommitted): `POST` / `PUT /expenses`
  answer 400 `incomplete` with `problems` = what is missing (`INCOMPLETE_MESSAGE`, `mayStayIncomplete` in `src/utils/cardReceipts.ts`); the form's button is
  always **Send for approval** and shows what's missing. The one exception is a receipt already waiting / approved with no receipt on it (a statement refund
  or fee row, an Admin's own charge: "admins don't need receipts"). Add several saves only the complete rows; an incomplete one stays open with its
  missing fields marked (`asked`, `saveAll` answers how many were held back). Old `draft` rows stay readable and **Finish it** (To do, Statements,
  reminders still know the status); nothing makes a new one. Not done: sending old drafts back (owner chose to keep them, finish-only).
- **Waiting for approval → Approved**, or **Sent back** with a comment.
  Complete = a receipt or a **lost-receipt reason**, a category, and the
  category's own fields (customer, and a **note** when the category requires one — 2026-11-23: a category's
  "Required on every receipt" ticks are Customer and Note; Who attended and Business purpose were removed, old receipts keep
  theirs and nothing asks for them; Postgres `receipt_categories.needs_note`, migration `0031`); until then it saves
  as a draft. **The cardholder edits only until anyone has approved it** (owner, 2026-11-26: Accounting's, the second one's or an answer to a question — `holderMayEdit` in `cardReceipts.ts`; after that they ask for Send back); someone with **Edit any receipt** (Accounting, Admin) still edits after approval and keeps the approvals. Voided with a reason, never deleted.
- **Approval: Accounting always, a second person from $150** (owner, 2026-11-23, on `feat/receipt-approvals`; replaces the
  old "each role lists the roles whose receipts it approves" — `Role.approvesCardReceiptsOf` and its Roles screen picker are
  gone, nothing reads it). **Every rule is `src/utils/receiptApproval.ts` (tested); never re-implement one, never check a
  role name elsewhere.** Every receipt needs the **Accounting approval** (an Accounting member, or an Admin standing in —
  two Admins cover it when Accounting is away); **$150.00 and above** (`needsSecondApproval`; `isBigReceipt` is the same
  line now) also needs a **second approval, in parallel, by a different person**: for a staff member's receipt their branch's
  manager / director (`isBranchManagerOf`: home or assigned location, an all-locations '*' login is on no branch) **or** an
  Admin; for a manager's, director's or Accounting member's, an Admin; an **Admin's own** receipt needs Accounting only, at any
  amount. Nobody approves their own; a lost receipt needs the approver's comment. **An Admin's own receipts are seen only by Accounting, Admins and that Admin** (owner, 2026-11-25; `mayViewHolderReceipts`): View all / View branch / a branch manager's Approve never show them to a director or manager — the list, Export, the Cardholder filter, the receipt file and the Cards tab (for View all without Manage cards) all check it. The Statements tab is not filtered. Stored on the expense as `approval` (the
  Accounting one, with `as`), `secondApproval`, `ask` and `reminders` (`card_expenses`, migration `0032`, which also moves a
  waiting receipt's old step 1 to the matching approval and turns an Admin's Missing rows into Waiting). The screens read
  the server's per-viewer `actions` / `chips` / `waitingReason`, not the rules. **Ask** (Accounting or an Admin; the target
  must be an active person whose role holds Approve — branch manager / Admin for staff receipts, an Admin otherwise): they
  comment, which **approves** (fills the second approval when theirs); asking takes back an Accounting approval, so
  Accounting gives the final one; while a question is open nobody else approves, and it can be withdrawn. **The person
  asked may instead Return to Accounting** (2026-11-26, owner's ask; `POST /expenses/:id/answer` with `decision: 'return'`,
  a comment required): no approval is given, the ask is kept answered with `declined: true`, the receipt waits for Accounting
  again, who may approve, ask again or send back; the asker gets a push + email ("Receipt returned to you"). Open asks show
  how long they've waited (`askAgeText` in `receiptApproval.ts`: "3 days", nothing under a day) on the list tag, phone row,
  status band and the opened receipt. **Send back** takes a **quick reason** (`SEND_BACK_REASONS`: Wrong category, Missing
  note, Missing customer, Unreadable photo, Wrong card, Other) and/or a comment — a pick alone is enough, Other or no pick
  needs the comment (`sendBackText`); it is stored as the send-back's comment ("Wrong category: …", no new column), and the
  drawer's Send back now opens the same `SendBackForm` as a phone row. Send back clears both approvals and the question; **Reopen** (reason) puts an approved receipt back to Waiting; **a holder
  can't edit once anyone has approved it** (2026-11-26), so only Send back or Reopen clears approvals. An **Admin's charge with no upload** is Waiting, never Missing (Statements shows "Waiting for
  Accounting"); Accounting fills category / type / customer / note (`PUT /expenses/:id/details`) and approves it with no
  receipt. Accounting, Manager and Director roles are given Approve once (`NEW_PERMISSION_GRANTS` in server.ts), which
  chains to **Send receipt reminders** (`send_receipt_reminders`, `ACTION_MIGRATIONS`). **Reminders**
  (`src/utils/receiptReminders.ts`, tested; job `src/jobs/missingReceiptReminders.ts`, hourly): a Missing receipt gets one email
  to the holder and their branch managers (Admins if none) + a phone push to the holder 48 h after its row was made, and one to
  the holder, branch managers, every Accounting member and Admin at 72 h (an older row gets the 72 h one only; stamps in
  `reminders`, set before sending so a crash can't double-send). A person sends more with **Send reminder** on one or several
  receipts (`POST /api/card-receipts/expenses/remind`, `src/routes/cardReceiptReminders.ts`): Accounting / Admins for anyone,
  managers for their team, **once per receipt per Pacific day**, **one shared email per cardholder's receipts to everyone picked at once, the sender copied once** (owner, 2026-12-09: it was a separate email per person; `groupForEmail` / `reminderGroupEmailWords` in `receiptReminders.ts`; receipts of different cardholders never share an email, and the automatic job's day-2 / day-3 receipts, which go to different people, don't either. **Owner's design of 2026-12-10, claude.ai artifact Card receipt reminder email (https://claude.ai/artifact/BBBJnztQahcHPswJNn3Zh8):** subject `Pending CC Receipts from <oldest> to <newest>` (`on <day>` for one day), with `<Cardholder> · ` in front whenever anyone besides the cardholder gets it; **To = the people who have to act** (`actorsOf`: the cardholder while a receipt is missing / draft / sent back, the approvers or the person asked while it is waiting), **Cc = everyone else it goes to, plus the sender**, and when no recipient has to act everyone is To (`audienceOf`); "Hi Sravan," (not bold) greets To by first name, then the opening words as short paragraphs with the count, bank and "CC Receipts" in bold (owner's Draft 2, 2026-12-11: "Karunakar sent you a reminder. / You have **10 CC Receipts** still pending from … to …: 7 on Amex and 3 on Encore. / Please upload them in Credit Card Receipts."; one bank names it once, "**3 Amex CC Receipts**"; `paras` on `EmailWords`, `**…**` marks), the cardholder asked to upload, approvers asked to review (button "Review receipts" when only approvers), and with both a line each; no logo row or headline in the body; **the list is grouped by the bank of each receipt's card** (owner's pick, 2026-12-10, accounting's ask: a heading per bank, "Amex · 7 receipts" with that bank's total, Amex then Encore then "Other cards" for a card of another kind or none; each receipt is merchant and amount, then date and days, then what it still needs; `groups` on `EmailWords`, `issuer` is added by `withIssuers` in `src/db/cardReceipts/reminders.ts`, `bankNameOf` words it; no group at all when no receipt's bank is known; a single-receipt push says "Costco (Encore)"); if the shared send is refused each person is tried alone; push is still one per person), written in the
  receipt's history without moving `updatedAt`. Push is iPhone only (no FCM yet) and a tap opens the Credit Card Receipts page (2026-11-23: an app already open on Sales used to stay where it was — the URL's `?tab=` is only read at load, so `PushRegistrar` also fires `requestSalesTab`, `src/utils/salesTabEvent.ts`, which `useSalesNavigation` answers if they may see the page); it still doesn't open the one receipt.
  **Not tried on a real phone or with real mail**; the owner has not answered whether an Admin's own Missing row should get a
  reminder (it doesn't) or how a receipt with no branch is handled (Admins get the 48 h email).
  **Send reminder redesign (2026-11-23, on `feat/reminder-design`; claude.ai artifact **Receipt Reminder Canvas**,
  https://claude.ai/artifact/X8An8cCBgbQVXuHYWqwGsZ):** the form names who each group means
  (`POST /expenses/remind/preview` → `previewGroups`, never the sender) and the Send button says "Send to N people"; the answer
  lists who was reached, each skipped receipt with its reason and who got only one way (`RemindOutcome`); a receipt whose only
  possible people is the sender is skipped with that reason (`nobodyReason`), not stamped; the email lists each receipt as a row
  with its amount and a total for several (`EmailWords.rows` / `total`, table layout so a forward keeps it). Not built from the
  canvas: the "no phone" warning before sending (it's in the answer after). **What the answer says is true (same day):** the
  server sends *before* answering; someone with neither an email nor a phone is never counted as reminded (the receipt is
  skipped, unstamped, and they're listed in `noContact`); if nothing got through, the day's stamp is cleared (`lastDay: ''`)
  with a "reminder not delivered" history line and the receipt is skipped with "Try again"; the preview leaves out receipts
  the send would skip (`remindProblem`) and returns them with their reasons.
- **Adding a receipt for someone** (2026-11-23, on `feat/receipt-on-behalf`; owner's ask): switch `add_receipts_for_others`
  (Users & Roles → Credit Card Receipts → **Add receipts for others**; Admins hold it, nobody else until ticked). `POST /expenses`
  takes `onBehalfOf` (a cardholder's id): the receipt is **theirs** — their card (their other card by `cardId`), name and home
  location, they edit it, the Amex check matches it as theirs — and only the history says who typed it ("added · on behalf of
  Maria"; `createdBy` is the adder). The photo must be one the adder uploaded. Refused: without the switch (403), an inactive
  person (400), a person with no card (409). The form's "Receipt for" picker (search) comes from `GET /add-for-holders`
  (active people with an active card); the round + shows for someone with the switch even with no card of their own. Editing,
  voiding and the rest stay the cardholder's / Approve's.
  **The person who added it can't approve it** (owner, 2026-11-23): `addedById` on the expense (`card_expenses.added_by_id`,
  migration `0033`; Mongo `addedById`) counts like the cardholder in `receiptApproval.ts`'s `isHolder` — no Approve, Ask, Send back,
  Reopen or Answer, never asked, not a reminder recipient — so someone else does the Accounting approval and the second one. The
  drawer says "Added by". Receipts added before this have no `addedById`. **Run `npm run pg:migrate -- --apply` on Render for 0033.**
- **Categories** are a list in the database, seeded once
  (`STARTING_CATEGORIES`); `name` is stored and never changes, `label` is shown.
  A hidden one can't start an expense but stays valid on old ones; one in use is
  deleted only by moving its expenses to a shown one.
- **Excel** starts with the six columns of the card log accounting keeps today
  (Transaction Date MM-DD-YYYY · Location · C C Holder Name · Credit Card Number ·
  Description · Spent Amount; owner's sample), new fields after (`exportRows`; a **Bank** column right after
  Spent Amount since 2026-11-23). **Download by bank (2026-11-23, on `feat/receipt-categories-list`):** every expense the list
  sends carries its card's `issuer` (`issuersByCard` / `viewOf` in `src/routes/cardReceipts.ts`; a row with none is Amex,
  `onBank`), the Filters panel has a **Card** field (Amex and Encore / Amex / Encore) and "Export this view" follows it
  (switch `export_card_receipts`). **Export all months** is a second switch, `export_all_card_receipts` ("Export all",
  Users & Roles → Credit Card Receipts; nobody holds it until an admin ticks it — admin through
  `ALL_CARD_RECEIPT_PERMISSIONS`): `GET /api/card-receipts/expenses/export?bank=` answers every month for one bank or both,
  only the people the caller may see (View all → everyone, View branch → their team, else their own), capped at
  `EXPENSE_LIST_CAP` with `truncated`. The server checks the switch; the menu item is only its mirror.
- Switches (Users & Roles → Accounting · Credit Card Receipts and Admin ·
  Receipt Categories, `CARD_RECEIPTS`): My receipts, View all, Approve, Export,
  Manage cards; categories add / edit / reorder / delete. Admin gets them through
  `ALL_ACCOUNTING_PERMISSIONS`; nobody else until an admin turns them on — except **View all**, given once to
  the Director role (owner, 2026-11-25: View branch hid managers at branches the director isn't assigned).
- **Reading the receipt** (2026-11-20, on `feat/receipt-scan`): after an upload the
  form asks `POST /api/card-receipts/scan` (`src/routes/cardReceiptScan.ts`, its own
  router; tested with a fake scanner) and Claude reads the photo / PDF
  (`src/services/receiptScan.ts`, `@anthropic-ai/sdk`, structured output, low effort).
  Rules in `src/utils/receiptScan.ts` (tested): the schema and prompt, `cleanScan`
  (a date that isn't real / is in the future / over 400 days back, non-money amounts and
  hidden or unknown categories become blank — never guessed), `fillFromScan` (fills
  **only empty fields**, and a new form's untouched starting date; never what was typed).
  The line under the photo says what was filled ("Check them"). Only files the app stored
  are read (`isFilesCdnUrl` / Cloudinary). Off without `ANTHROPIC_API_KEY` (503, the form
  says nothing); `RECEIPT_SCAN_MODEL` picks the model (default `claude-opus-5-5`, server-side
  fallbacks on). The card and person never come from the receipt. Compare models on real
  receipts with `scripts/receipt-scan-test.ts <folder>` before choosing (Oct 2026 volume:
  ~1,050 charges a month). Not done: a real-receipt test.
- **Add / Edit receipt looks like Splitwise's bill screen** (owner, 2026-11-20, on
  `feat/receipt-bill-screen`; a deliberate step away from FORM_TEMPLATE's field-by-field
  layout for this one form): a **Bill details** card (`components/BillCard.tsx`), then Category (with what that
  category asks for: customer, attendees, purpose) and a Note. **Since 2026-12-09 the card is option D of the
  claude.ai artifact "Bill details redesign"** (https://claude.ai/artifact/4f4b621e-28b4-49c8-a44e-ad75602e0fca; the
  interactive prototype is https://claude.ai/artifact/HGPhDhmTRTHqd2mfozdGdR): a tall photo on the left with
  "View receipt", and on the right the merchant (a name with a pencil; an empty box when blank), the **Date** (the
  shared `DatePicker`, never after today), and a **Total** row that opens (it starts open) to the Total with
  Subtotal / Fees / Tax / Tip. Everything is edited **in place** — there is no separate Edit bill details screen
  any more (`BillDetailsEdit.tsx` is gone, so are "+ Add tip" and ✕-puts-it-back). The receipt's actions — Replace
  photo, Add another file, I lost it, and a chip per extra file — are the card's `children`, a row under the
  details. While a photo uploads or is read the fields are a pulsing skeleton ("Reading your receipt…"). A save
  missing merchant / date / total, or a server answer about them, shows the error on that field and opens it
  (`focusRequest` → `goToField`); after a photo, if the reading left merchant or total blank (or reading
  is off) the merchant box shows and the photo opens large. On a Missing receipt row the date and total are
  read-only ("come from the bank's statement"). Never opened in a real app with real logins; checked in Chromium
  with a harness (desktop 900px, phone 390px, dark only). Total is what was charged to the card;
  subtotal / tax / tip are information only and never change it — but since 2026-11-24 (owner's ask) a **warning** says
  when subtotal + tax + tip (a missing tax / tip is 0; nothing is checked without a subtotal) isn't the total, on the bill
  card (short note on the Total row, the full line when it is open) and the opened receipt (`billMismatch` / `typedBillMismatch` in `cardReceipts.ts`,
  tested). It never blocks a save or an approval (a receipt can carry a discount or fee).
  **Fees (2026-11-26, on `feat/receipt-fees`):** a delivery-app receipt (delivery charge + service fee) used to warn every time, so the
  bill has an optional **Fees** amount beside subtotal / tax / tip (`fees_cents`, migration `0040`; MongoDB `feesCents`) and the check is
  subtotal + fees + tax + tip. Fees is typed as one sum (2.99 + 6.18 → 9.17); the receipt reader fills it the same way
  (`fees` in `receiptScan.ts`'s schema and prompt). Information only, like tax and tip: the total is still what the card was charged,
  and the Excel / PDF exports don't carry it. **Run `npm run pg:migrate -- --apply` on Render for `0040`** before this ships.
- **The same photo twice** (2026-11-24, owner's ask): each upload carries a **fingerprint**, the SHA-256 of the file as
  picked (`receiptFingerprint.ts`; the server hashes the bytes it got when the browser sends none). `POST /attachments`
  keeps it in the stored file's metadata (`sha256`) and answers `duplicate` when a live (not voided) receipt already has it
  (`except` = the receipt being edited): its merchant, total, day and status only if the uploader may see that receipt
  (`mayViewReceipt`), else just "another person's receipt" (`PhotoDuplicate` / `duplicatePhotoLine` in
  `src/utils/receiptFile.ts`, tested). A save copies the fingerprint onto the expense (`receipt_hash`, migration **0036**;
  MongoDB `receiptHash`), a lost reason clears it. A warning only, on the bill card / Edit bill details and on each Add
  several row (which also names a row with the same file earlier in the batch). Only S3 keeps metadata, so locally (no
  `FILE_STORE=s3`) and for receipts saved before this nothing is found. **Run `npm run pg:migrate -- --apply` on Render for 0036.**
- **Two or three invoices for one payment** (2026-11-30, owner's ask: a payment could have only one file): a receipt holds its
  first file in `receiptUrl` / `receiptHash` **as before** (so every "has a receipt?" check, the Amex check, reminders and
  approvals are untouched) plus up to four more in `moreReceipts` (`[{ url, hash }]`, `card_expenses.more_receipts` jsonb,
  migration **0044**; MongoDB `moreReceipts`), five in all (`MAX_RECEIPT_FILES`; `receiptFilesOf`, `storedReceiptFiles` in
  `src/utils/cardReceipts.ts`). The form's **Add another invoice or receipt for this payment** (a multi-select picker; each
  file uploads when picked and is warned about if another receipt has it) and a ✕ on each extra; the opened receipt says
  "View all N files" and `ReceiptPreview` steps ‹ 1 of 3 ›. **Reading them (same day):** the first file is read alone as
  before; once extras are added, `POST /scan { urls }` (up to 5, each the caller's own upload; `sourceOf` in
  `cardReceiptScan.ts`) sends every file to Claude **in one call** (`scan(sources[])`, each labelled "File n of N") with a
  prompt that says they are ONE payment, that total = the grand total or the payment slip's amount, never page totals added
  up, and asks `onePayment`. The form (`readReceipt(urls, …, { replace: true })`) lets that reading **replace only values an
  earlier reading filled** (`readerFilled`, dropped the moment a person changes the field; `replaceable` in `fillFromScan`)
  — typed values and a confirmed category stay — and a `onePayment: false` answer shows "These files look like different
  payments" (a warning, never a block). It writes only the fields it filled (never the whole snapshot). A guess, not a
  calculation: the total is still "Check them", and one 40-per-10-minutes / 200-a-day scan is used per reading.
  **The Upload / Add receipt window takes several files too** (same day; picker, drop and paste, up to 5, `onFiles` in
  `AddReceiptChoice`): several chosen together are read as **one payment** — the first is the receipt, the rest go with it
  (`initialMore` on `ExpenseForm`: uploaded after the first, then one reading of all). Anything wrong (a file type, a size,
  more than 5) stops the whole pick and names the file. The reader's "different payments" warning is the only guard against
  picking files that belong to different charges.
  The server checks each extra like a first file (`moreFilesOf`: the person's own upload, or a public link nobody else
  holds), keeps one the expense already has as stored (so Accounting's Edit any doesn't need to be the uploader), and the
  list a save sends is the whole list. `GET /files/:name`, the same-photo check and "this link is taken" all find an
  expense by **any** of its files (`findExpenseByReceipt`, `expensesWithReceiptHash`), so an extra opens for exactly the
  people the first does. A lost receipt clears the extras; "Update the saved one" keeps the saved receipt's. The Excel gets a
  last **More receipt links** column (one per line); the PDF is unchanged. **Not built:** a "same payment or different
  payments" question when several files are picked in the Upload dialog, Add several for every cardholder (owner, 2026-11-30:
  not yet), deleting a file from storage when it is taken off. **Not tried with the real reader / real multi-page receipts.** **Run `npm run pg:migrate -- --apply` on Render for 0044** before this reaches `main` — every
  expense read fails without the column.
- **Waiting for me and To do read again** when the page comes back into view (tab or app; `visibilitychange` / `focus`),
  at most every 30 s (`REFRESH_GAP_MS` in `useCardReceipts.ts`). The month's list does not.
- **An opened receipt: View full size stays in the window** (2026-11-24, on `feat/receipt-view-fullsize`; claude.ai artifact **Receipt full-size viewer**,
  https://claude.ai/artifact/VFEf8Ffa4RZqTeMNr3b1a1 — boards 1–7 light, 8–11 light and dark; the owner's comments set every rule). The photo
  thumbnail is a button with a "View full size" chip; it swaps `ExpenseDrawer`'s body for `ReceiptPreview variant="viewer"` (Back to receipt, − / + / fit,
  double-tap and pinch; ✕ and Esc go back, not close) — never a new tab. A **PDF** opens the same way, drawn by pdf.js (`receiptPdf.ts`, a copy of the Hold
  letter preview's loader: the receipt file route answers with `sandbox`, which blocks the browser's own PDF viewer in a frame, and iOS frames show page 1 only);
  a file it can't fetch (an old Cloudinary / CDN address with no CORS) says so and links "Open it in a new tab". The Add / Edit form's thumbnail does the same.
  The header carries no amount (the Total row does, gold from $150); the status band and the reminder pill sit directly above Activity (`.ccr-state`).
  Every colour is a token, so light and dark follow the app. Phone: the viewer is the full-screen sheet. Not tried on a real iPhone.
- **Add receipt asks how first** (2026-11-21, on `feat/receipt-capture`; claude.ai artifact **Receipt capture flow**,
  https://claude.ai/artifact/XZPwWL45sLa6o2EbQZPKDU): the round camera opens `AddReceiptChoice` (a size-S form, ✕, no
  footer — `FormModal`'s `hideFooter`): **Open Camera** (`CameraCapture`: `getUserMedia` back camera, corner guides, flash
  where the camera has one, Retake / Use photo; blocked or unavailable → it says so and offers the phone's own camera),
  one **Upload** (a photo or PDF; Upload Photo and Upload File were merged 2026-11-26, owner: one picker already took both), **Lost Receipt** (opens the form on the lost reason), and a drop box with a mouse. A
  chosen file reaches the form as `initialFile`, uploads and is read as it opens. `receiptFileProblem`
  (`src/utils/receiptFile.ts`, tested) turns away anything but a photo / PDF ≤10 MB in the window and in the form. On a phone
  the choice is the form template's full-screen sheet, not the canvas's bottom sheet, now a **bottom drawer** (2026-11-25, owner's pick; claude.ai artifact **Add receipt on a phone**,
  https://claude.ai/artifact/1H3ocgSPHYgeCzKaNBycDK, "A as a drawer", dark and light): `BottomDrawer.tsx` over the dimmed page — a tap there, Esc, ✕ or dragging the
  handle down closes it; one gold **Take a photo** card, one **Upload** row (a photo or PDF), **Lost receipt** under "No receipt?" and **Add several** under
  "For accounting" (`useIsPhone` branch in `AddReceiptChoice.tsx`; the form template's `--fm-*` tokens via `.fm-tokens`, so both themes follow; desktop keeps its
  list). It follows the phone rules below (pinned, page locked, scrim covers the screen). A **phone's camera fills the whole screen** (`object-fit: cover`) and the
  shot is cut to what showed (`src/utils/cameraCrop.ts`, tested); a desktop's stays letterboxed and whole. Not seen on a real iPhone. Not built: the canvas's step list while
  reading. **Never tried on a real iPhone** (camera permission text is in Info.plist; test the shutter there).
- **Review of 2026-11-20 (on `main`, owner's calls):** the **$150 second step stays a fixed limit** (no per-role
  dollar limit yet; since 2026-11-23 it is `needsSecondApproval` in `receiptApproval.ts`, and the old
  `BIG_RECEIPT_APPROVER_ROLES` / `canApprove` / `approvalStep` in `cardReceipts.ts` are left unused — delete them). **View branch** (`view_branch_card_receipts`, Users & Roles →
  Credit Card Receipts) shows the expenses of the caller's **team by where the person works** — the Visits rule, `teamOfRequest`
  (`GET /expenses?scope=all`); View all still wins; the Cards tab stays View all / Manage cards only. An expense that
  answers an Amex charge keeps Amex's **date and total** (`matchedChangeProblem`; the rest is still editable). The
  receipt link must be a file this app stored in the `CardReceipts/` folder (`isReceiptFolderUrl`, both on save and in
  `/scan`, which no longer reads any other CDN file); new file keys are random (`randomBytes`, not `Math.random`);
  `/attachments` has a 10 MB cap and 40 per 10 minutes per person, `/scan` 20 per 10 minutes and 100 a day (in memory,
  per instance); Approve / Send back send `expectedUpdatedAt` and answer 409 `changed` if the cardholder edited it since.
  **Private receipts (2026-11-20):** a new receipt is stored in S3 under `private/CardReceipts/` (uploader kept in the
  object's metadata) and the expense saves the app's own address `/api/card-receipts/files/<name>`, never a CDN link.
  `GET /files/:name` (`src/routes/cardReceipts.ts`) streams it only to who may see the expense — the holder, View all,
  View branch over the holder, or an approver of that holder (or the over-$150 second step) — and before it is on an
  expense only to its uploader; everyone else gets 404. A save only takes a private file the person uploaded.
  `/scan` reads a private file itself (bytes, uploader only). The aws-infra files stack answers 403 for everything
  under `private/` (`PRIVATE_BLOCK_FUNCTION`; **needs `cdk deploy` of the files stack**, order doesn't matter). The
  Excel's Receipt link is the site address (opens only when signed in). Only S3 can keep a private file (Cloudinary /
  disk stay public); receipts saved before 2026-11-20 are still public links until
  `scripts/card-receipts-private.ts` moves them (2026-12-09, Render shell: dry run → `--copy` → check → `--delete-public <run>`
  → `--apply`; `--undo <run>` until then; rules `src/db/cardReceipts/privateFiles.ts` + `src/services/receiptPrivateCopy.ts`, tested;
  backups in `cloudinary_to_s3_backups`, collection `card_expenses`; no history line, `updatedAt` kept; disk / foreign links are
  listed, never fetched). **Run on live 2026-12-09** (run `private-202612091727-a7bf`: 3 old public files moved and their public copies deleted). **Not done:** the Cardholder filter, not the dashboard's People field, narrows the list.
- **Hardening of 2026-11-24 (review S5–S8, on `fix/card-receipts-hardening`):** a PDF sent to `/attachments` must start
  with `%PDF-` (`src/utils/receiptPdf.ts`); **setting up a card from the Statements tab** (`POST /statements/cards`, or card
  picks in a preview / import) needs **Manage cards**, not just the Amex check; `/api/card-receipts` parses JSON up to
  **15 MB** (server.ts, before the global 200 MB parser); the upload and AI-scan limits count in **Postgres**
  (`rate_limit_hits`, migration `0035`, `PostgresRateLimitStore`) so every Lambda instance shares them — if the database
  can't be reached the request passes (`passOnStoreError`). **Run `npm run pg:migrate -- --apply` on Render for `0035`.**
  A new limit that guards money uses that store, never the default in-memory one.
  **Limits raised 2026-11-24 (owner):** uploads 100 per 10 min, AI scan 40 per 10 min and 200 a day; files — a **photo** up to
  25 MB on the phone (`MAX_RECEIPT_PHOTO_BYTES`; the browser shrinks it to 2000px JPEG before sending, so the wire is small), a
  **PDF** up to 20 MB (`MAX_RECEIPT_PDF_BYTES`; sent as it is, never recompressed — a bigger scan should be a photo), JSON for
  `/api/card-receipts` up to 30 MB. **Receipt photos are saved as JPEG** (quality 85, mozjpeg, white behind any transparency —
  `format: 'jpeg'` on `processBase64Image`); visits and resources still save WebP; receipts stored earlier as WebP still open.
  Not built: HEIC conversion for Chrome / Firefox on a desktop (those can't open a HEIC photo; iPhones / Safari can) — add
  `heic2any` if staff hit it. On Lambda a request body is capped at about 6 MB, so uploads will need to go straight to S3.
- **Edit any, Void any, Delete** (2026-11-24, on `feat/receipt-edit-any`; owner's ask — Accounting fixes any receipt, admins delete):
  three switches on the Credit Card Receipts card, nobody holds them until an admin ticks them (Admins hold every key):
  `edit_any_card_receipt` — `PUT /expenses/:id` for anyone's receipt, approved ones too, never a voided one; a waiting or approved
  receipt **keeps its status and approvals** (`statusAfterAnyEdit`: a typo fix isn't approved again), a missing / draft / sent-back one
  follows the usual rule, the card choice is the holder's, history says "edited for <first name>"; an Amex-matched receipt still keeps
  Amex's date and total. `void_any_card_receipt` — `POST /expenses/:id/void` for anyone's, approved ones too, reason required; a charge
  on a bank statement still can't be voided. `delete_card_receipts` — `DELETE /expenses/:id` with a reason of 5+ characters
  (`deleteReasonProblem`): the whole record is saved first to `card_expense_deletions` (Postgres, migration `0034`; MongoDB's
  `cardexpensedeletions`) with who and why, then removed with its history; a bank-statement charge's row can't be deleted. The
  drawer's ⋯ shows Void receipt / Delete receipt… by these switches. **Run `npm run pg:migrate -- --apply` on Render for `0034`.**
  **Edit receipt is in the opened receipt's ⋯ too** (2026-11-26) when Approve / Answer is the main button, so an approver with Edit any can fix a category or fee before approving; with nothing to approve Edit stays the main button.
  Void and Delete are also in each desktop row's ⋯ (a last column in `ExpenseList`, the shared `RowMenu`) and, for **ticked**
  receipts, in the header ⋯ under Export… ("Void 3 selected…" / "Delete 3 selected…", `BulkReasonForm`: one reason, each goes through
  the single route, a refused one is listed and the rest still go). Phone cards have no row ⋯ — a tap opens the receipt, whose ⋯ has them.
  Not built: reading a deleted receipt back in the app (an admin reads the table), restoring one.
- **No receipt needed** (2026-12-11, on `feat/lambda-api-hardening`, owner's ask: Accounting marks recurring / automatic charges and **nobody else sees
  the option**). Rules `src/utils/noReceipt.ts` (tested), who may `canMarkNoReceipt` in `receiptApproval.ts`. Switch `mark_no_receipt`
  (Users & Roles → Credit Card Receipts → Receipts; Admins hold it, nobody else until ticked); the server checks it on every route and
  sends `actions.markNoReceipt` / `unmarkNoReceipt` per viewer, which is all the screens read. **It is Accounting's decision, not the
  cardholder's excuse** (that is a lost receipt, which makes the approver comment). `POST /expenses/:id/no-receipt` takes a **reason** from
  the list, its **detail** when the reason asks, and the **category** fields the receipt would have asked for (the same pickers as the details
  form; a category that asks for a customer is one receipt at a time). It works on Missing / Draft / Sent back, and on Waiting with nothing
  attached; never on an approved or voided one, one with a file or lost reason, a bank-statement row or the cardholder's own (nor the person
  who added it, unless Accounting / Admin). It sets status **Waiting**, stores `card_expenses.no_receipt` (`{ reason, label, detail, by, byName,
  at }`), clears earlier approvals and writes a history line. **Approval is the ordinary one: the person who marked it may give the Accounting
  approval too** (owner's answer; the $150+ second approval still applies). `POST /expenses/:id/no-receipt/undo` ("Require a receipt again")
  works until anyone approves; a charge the statement made goes back to Missing, anything else to a draft. A file or lost reason added later
  by an edit clears the mark. A marked row is **not a charge placeholder** (`isChargePlaceholder`, `placeholderSql` in `db/cardStatements`), so an upload
  or a statement re-check never replaces it. **No automatic rules** ("always for this merchant" was declined: nobody knows how cardholders
  use these charges yet). **The reasons are an editable list** — `no_receipt_reasons` (Postgres only, `src/db/noReceiptReasons/`, seeded once with
  Recurring subscription / Auto-pay / bank draft / Bank or card fee / Other), managed in Admin → Receipt Categories → **No-receipt reasons**
  with the categories' add / edit / reorder switches; never deleted, only hidden, because a mark keeps the reason's name and label with it.
  Screens: a fourth row in the **Upload receipt** window (`AddReceiptChoice` `onNoReceipt`), ⋯ items in the opened receipt and on each row,
  **Mark N as no receipt needed…** for ticked rows (`NoReceiptForm`, one reason and category for all), a "No receipt · reason" tag on the list and
  phone rows, and a card in the opened receipt saying who marked it and why. The Excel gets **No receipt reason** and **Marked no receipt by**
  as its last columns and Receipt says "Not needed". **Not browser-checked.** **Run `npm run pg:migrate -- --apply` on Render for the new
  migration** (`drizzle/0050_no_receipt.sql`; main's `0049_receipt_audits` comes first, and this branch's snapshot `0050_snapshot.json` still chains from `0048`, so regenerate it with `npx drizzle-kit generate` if drizzle-kit complains after the merge) — every expense
  read fails without the `no_receipt` column.
- **Add several receipts** (2026-11-24, owner's ask — to clear a pile of pending receipts at once; design: claude.ai artifact
  **Add several receipts**, https://claude.ai/artifact/S2vxNjAb6abdokf1qRtDqJ — made after the build, so change one with the other): Add receipt →
  **Add several**, only with the switch `add_several_card_receipts` **and** `add_receipts_for_others` (Users & Roles →
  Credit Card Receipts → Receipts; admins hold it, Accounting is ticked by an admin). One **cardholder and one card per
  batch** (locked once files are in; people with two cards pick one), up to 25 files (`src/utils/receiptBatch.ts`, tested).
  Each file uploads and is read as it's picked; each row has its own category / customer / note; **Save all** sends one
  ordinary `POST /expenses` per row with the row's own id (a retry can't double it, the Amex check still matches each to
  its charge and clears its Missing row), complete rows go to approval, incomplete ones are kept as **drafts** (owner's
  call), a row that looks like a repeat waits for its own Save anyway. A save carries `batch: {n, of}`: the server
  needs both switches for it and the history says "added in a batch (3 of 5)". The one-person rule is the screen's (the
  server can't see across requests). Screen `src/features/cardReceipts/bulk/` (`useReceiptBatch`, `BulkReceiptsForm`).
  **"Looks already saved" → Update the saved one** (2026-11-25, owner; also in the single Add receipt form): the 409 `repeat` now carries
  the saved receipt's `id`, `status`, `canMerge` and `clearsApprovals` (`repeatInfoOf`), and `POST /expenses/:id/merge` (same body as an add)
  gives the saved receipt the new **photo, total and category** (`mergeIntoSaved`, tested) while it **keeps the merchant** the bank's report gave it,
  its day, note and card; a subtotal / tax / tip read from the new photo come with it, a note only fills a blank one, and the old photo is replaced.
  It is an ordinary edit (`editExpense`, history "updated from a new upload"): the holder can no longer update one anyone has approved (2026-11-26), Edit any
  keeps them. **An approved or voided receipt is refused for everyone** (`mergeableRepeat`, owner: no updating approved ones), and the button shows
  only to someone who may edit that receipt (so Accounting adding for others needs Edit any to update a waiting one). Save anyway still adds a second one.
- **Custom date range** (2026-11-24; moved 2026-11-25): the Expenses period is one **Period** field at the top of the Filters panel
  (`components/PeriodField.tsx`, owner: "move this to filter icon, match it with the dashboard custom filter", then "show custom button
  inside the dropdown so that we don't consume a lot of space" — no Month | Custom toggle). The field is the shared month calendar (the
  picked month checked, nothing after this month) with a **Custom range…** button in its footer (`extra` on `MonthPicker` /
  `CalendarPanel`, a shared-component addition used only here); that **replaces the field** with From / To (shared `DatePicker`, at most a
  year, both ends included; the month field is not shown beside them, owner 2026-11-25) which change nothing until **Apply**, like the
  dashboard's. "Pick a month" in the label row goes back to months. A month other than this one, or a range, counts as a filter (gold dot, the count) and Clear all
  goes back to this month. The tab row keeps no period on Expenses; Statements still has its ‹ month › there.
  A shared month calendar's `min` / `max` are **days**, never `YYYY-MM` (a month string crashes the panel). The server
  answers `GET /expenses?scope=…&from=&to=` (rules `rangeProblem` / `inRange` / `rangeLabel` in `src/utils/cardReceipts.ts`;
  filter kind `range` in `src/db/cardReceipts`, Mongo and Postgres, parity-tested) with the same people rules as a month.
  Waiting for me, To do, Statements and Export… are unchanged (Export still asks for a month or all months).
- **Not built yet** (owner's plan, in this order): the weekly **Amex
  PDF** check (a line with no upload → `missing` "Missing receipt"; needs a
  sample statement), the daily reminder email, closing a month.
  The `missing` status and `approvesCardReceiptsOf` already exist for them.
- **Export… (2026-11-23, claude.ai artifact **Card Receipts Export Pop-up**, https://claude.ai/artifact/Kwi3UnW7tYAb7j56F6295p):**
  the ⋯ menu has one item that opens `components/ExportDialog.tsx` — **Card** (Amex and Encore / Amex / Encore, starts on the
  Filters panel's Card), **Months** (This month / All months; hidden without Export all) and **Format** (Excel / PDF). Rules in
  `src/utils/cardReceiptsExport.ts` (tested): This month needs Export, All months needs Export all, and **a PDF is one month
  only** (PDF and All months grey each other out). "This month" is the month's receipts for the bank, ignoring the other
  filters (the old "Export this view" is gone, my call — owner unanswered). The PDF (`src/utils/cardReceiptsPdf.ts`, pdf-lib in
  the browser, same rows as the Excel minus the link / approver / notes columns, 2,000-line cap, total of the whole month) is
  written by `exportFiles.ts`. Never opened in a real PDF reader yet.

**The phone's receipt list (2026-11-26, on `feat/receipts-phone-design`; claude.ai artifact **Card Receipts — Expenses, Waiting,
Statements**, https://claude.ai/artifact/6Kt9iNsjhiqfCGiWnf4ihe — boards "Phone 390 · proposed" and **variant B**; the owner's comments on it
set every rule here).** Under 640px (`useIsPhone`) only; desktop and tablet are unchanged. The header is the Customers phone look: title +
gold count + a square ⋯ (`.ccr-more-sq`), the search on its own row (`.ccr-psearch`), underlined tabs that scroll sideways, then a labelled
**Filters** button with the period beside it (`.ccr-fbar`; the shared `LocationFilter` is restyled by CSS scoped to `.ccr`, its markup is
untouched — the "Filters" word is a `::after`). The Statements month is its own row under the tabs and its Upload sits beside the title.
Receipts are **under a heading per day with that day's total** (`groupByDay` / `dayHeading` in `phoneList.ts`, tested; "Today ·" and
"Yesterday ·" on the branch's clock), each row (`components/PhoneRows.tsx`, Statements' lines too) **cardholder + card ID, merchant, category
on the left; amount, the status as coloured words and what's still owed on the right**, no avatar and **no Select button**: **press and hold a
row (450 ms) starts selecting** with that row ticked (`ListSelection.onStart`), then a tap ticks. The missing-receipt banner and To do grid
are one **Needs you** card with Upload receipt / Finish it per row (`components/NeedsYou.tsx`); there is no month summary. **In Waiting for
me a row has Send back / Approve buttons:** Approve approves in one tap only when nothing more is asked for — `approveButton` in
`phoneList.ts` runs the drawer's own `approveProblem` with an empty comment, so a lost receipt ("Approve with comment"), an Admin's own
receipt with no category ("Review") and a question to answer ("Answer") open the receipt instead; $150+ says "Approve · 1 of 2" or "Final
approval". Send back opens a short comment form (`SendBackForm`), a question the viewer asked has Withdraw question. Statements, phone: the
last upload is a card with "N receipts missing · Show them" (sets Status to Missing) and the uploads are behind one row (`<details>`).
**Not changed:** the Filters panel itself (the canvas drew a chip sheet; the existing panel is kept), the round camera button (the canvas drew
a rounded square), Cards tab on a phone. Checked in Chromium at 390px in dark and light with a stubbed API; **never on a real iPhone** —
check press-and-hold (it also blocks the iOS callout and text selection on rows), the sideways tabs and the Approve buttons there.

**Phone Filters (2026-12-09, on `feat/ccr-phone-filters`; claude.ai artifact **Credit Card Receipts — Final Designs**, the phone Filters boards; the owner's canvas comments set every rule).**
Under 640px the title reads **CC Receipts** and Filters is a **round 44px icon beside the round ⋯** in the header on Expenses, Waiting for me and
Statements (beside Upload there) — no Filters row under the tabs; the period / "$ waiting" stays as a quiet line (`.ccr-fbar`). It opens as a **bottom
sheet** over a dimmed, locked page (`LocationFilter`'s opt-in `phoneSheet` prop: `.lf-pop--sheet`, `lf-scrim`, `lockPage`; every other screen's
filter is unchanged and still a floating panel): handle, Filters + count badge, red ✕, the fields scrolling, a pinned **Clear all** / **Show N receipts**.
Statements' sheet holds Bank (segmented, Clear all leaves it), Status and Cardholder; the old dropdown row is desktop only. Status / Statement / Category /
Cardholder open their own list as a second sheet (`keepInForm`'s fallback). Checked in Chromium at Pixel 7 (light, stubbed API); **not in dark, not on a
real iPhone, and the sheet's handle doesn't drag** (✕, the dimmed page and Show N close it). Desktop and tablet are unchanged.

**Cards tab, in the Customers look** (2026-11-25, owner; claude.ai artifact **Cards tab redesign canvas**,
https://claude.ai/artifact/T24JF9juv4RC2q4pwXELPZ): one entry per person with their Amex / Encore cards listed inside it, **sorted by
location A–Z, then name A–Z, people with no holder last** (`src/features/cardReceipts/cardsView.ts`, tested). The page header holds
"Company cards · N active", the "N not assigned yet" shortcut, search, the round **Filters** button (Bank, Status — opens on Active —
and Location) and Add card (`CardsPanel` portals them into the header's `ccr-tools` slot on a computer); shared `Pagination` pages by
person. **The automatic-reminders switch moved off this tab into Users & Roles → Roles → Credit Card Receipts → Reminders**
(`AutoRemindersSwitch`, exported from the module's index; one setting for everyone). **Only the Accounting and Admin roles show it and only an Accounting or Admin login can read or change it** (owner, 2026-11-25: `isAccountingSide` on the role, in the Roles card's `PagePermissionDialog` and in `GET / PUT /auto-reminders`; it used to be any login with Manage cards).
**Not built from the canvas:** swipe actions and the tap-a-row details sheet on a phone, "Replace card…" and "Change cardholder"
(the cards API has no such operations; a replaced card still goes through Statements' set-up), and a dark-mode check.

**The Amex check** (2026-11-20, on `feat/amex-check`; owner's answers that day — it replaces the
weekly PDF plan): Credit Card Receipts → **Statements** tab (switch `check_amex_statements`,
"Amex check" on the Users & Roles card; admin gets it with the other Accounting keys). Accounting
uploads Amex's activity export (.xlsx, sheet "Transaction Details"); rules
`src/utils/amexStatement.ts` (tested), read in the parse worker (`amex-activity`), API
`src/routes/cardReceiptStatements.ts` at `/api/card-receipts/statements` (tested on PGlite, with
the receipts router), data `src/db/cardStatements/`, tables `card_statement_lines` (id = Amex's
**Reference**, so a re-upload or overlapping week adds nothing) and `card_statement_imports`,
migration `0023_card_statements` — **Postgres only** (the area was cut over and locked 2026-11-14).
A charge's card is its **last 5 digits** (Amex's Account #), never the name; a match is the **same
card, exact amount, at most 3 days apart** (`MATCH_DAYS`; was 2 until 2026-12-16, owner's call), automatic (the cardholder enters the total with the
tip — no hand-linking). **Credits / payments / refunds and interest / fees need no receipt**
(`kindOf`); freight and subscriptions do. A charge with no upload becomes a real `missing`
expense for its holder (Amex's day, merchant, amount), which they finish like a draft; only charges
from the bank's start (`MISSING_FROM_BY_BANK` / `missingFromFor`: **Amex 2026-10-26, Encore 2026-10-14**, owner, 2026-11-25; Amex was 2026-11-01) do — earlier ones are listed and matched only. A receipt saved
later claims its charge and voids that Missing row (`afterReceiptSaved` in `POST /expenses`, which
no longer calls a Missing row a repeat); a **receipt** that answers a charge can't be voided or deleted. **A Missing receipt row can be (2026-11-25, owner)**:
Void any receipt voids it and Delete receipts deletes it (never the holder's own void rule), from the row's ⋯, the opened receipt's ⋯ or the ticked rows.
The charge then reads **Removed** on Statements (`dismissed`, `isDismissed` in `amexStatement.ts`, tested) and the check makes **no new row**: a voided
row stays linked, a deleted one is recognised by its copy in `card_expense_deletions`; the check's own voids (`SYSTEM_VOID_REASONS`) are not removals.
An exact receipt uploaded later still answers the charge. Cards
Amex names that nobody set up are listed (only cards with a charge), picked in the upload or the
tab, and set up as `FIRS12345` in the same transaction as the check. Amex's "Receipt" `*` is
ignored (merchant e-receipts; staff don't use the Amex app). **A card may have no holder yet**
(2026-11-20, migration `0024`: `company_cards.user_id` nullable; owner's call so every card from the
card-holder sheet exists before each holder has a login): `scripts/card-holders-setup.ts <sheet>
[--unassigned] [--leave=ID,ID] [--apply]` (dry run by default; matches by email, never a mailbox shared
by several holders, then name) — the sheet itself stays out of the repo, it's public. Charges on such a
card link to it and show **Missing receipt** (owner, 2026-11-20: the card is enough to identify the charge; counted in the still-missing total); the openable Missing row is made only once Cards →
**Assign to a person** gives it a holder, which re-runs the check (`afterCardSaved`). **A replaced card** (lost / reissued: new digits, same Card Member name; owner 2026-11-20): Set up card / the upload's picks accept a person who already has a card; the old card is deactivated (history kept) only when the screen confirmed it (`replace: true`), the login manages company cards (`manage_company_cards`: accounting / admin) and Amex's name on the new digits is that person's — else the usual "deactivate it under Cards first" refusal. Not built: the daily reminder email.
**Told when a statement makes them a Missing receipt** (2026-11-26, owner): a real upload (never a preview) returns the Missing rows its check just made (`newlyMissing`, kept out of the answer), and after answering the route calls `notifyNewMissingReceipts` (`src/services/statementNotice.ts`, tested): one email and one push per active holder listing their charges (`statementNoticeWords`). **Only while the automatic-reminders switch (`cardReceiptAutoReminders`) is on** — the same one as the 48 / 72 h reminders, off by default, so nothing goes out until it's turned on. Never throws; an upload never fails because of it. Not tried with real mail or a real phone.

**To do and near matches** (2026-11-24, on `fix/card-receipts-todo-match`; review B1–B3): a cardholder's **To do** is
every month's own Missing receipt / Draft / Sent back (`GET /expenses?scope=todo`, `TODO_STATUSES`), shown above the list on every
screen size — a charge from last month found by this month's statement used to sit only in last month. The automatic match stays
**exact** (owner's rule), but a Missing receipt row offers its holder their own receipts **close** to the charge (`isNearMatch` in
`amexStatement.ts`: a week either side, within $5 or 10%; `GET /expenses/:id/near-receipts`) and **"This is my receipt"**
(`POST /expenses/:id/use-receipt`, `matchReceiptToCharge` in `db/cardStatements`, under the check's lock) links the charge to it: the
receipt takes the bank's day, total and card (what a matched receipt keeps), a changed total takes back its approvals, and the
Missing row is voided. Holder only; never automatic. A PUT that corrects the day or total looks for the charge again (3fdf09b9), and
the screen drops the Missing row it replaced.

**Refunds, previews and replacements** (2026-11-24; review B7–B9): a refund pairs with its charge (`pairRefunds`: same bank and card,
the exact amount back, up to 30 days after, never a card payment) and that charge reads **Refunded** — no receipt is asked for. Since
2026-11-25 it is no longer voided: see "Statement rows" below. Nothing is stored: the pairing is worked out each check and each view. A **preview**
takes no global lock (it rolls back anyway) and gives up after 2 s on a row a real upload is writing (409 "try again"); only a real
upload takes `card_statement_check`. An upload sends `replace` only for the cards the person confirmed in the dialog.
Not done: a refunded charge on a card nobody holds yet still counts in "still missing".

**Statement rows: refunds, fees and refunded charges are expenses too** (2026-11-25, owner: the bank report is final, so what accounting
downloads at month end must have the same rows and totals as it, for both Amex and Encore). Besides a charge's receipt or Missing row, the
check (`src/db/cardStatements/index.ts`, rules `src/utils/statementRows.ts`, tested) makes a row for the card's holder for: a **refund**
(a credit that isn't a card payment — saved **negative**), a **fee** (interest, annual, card delivery, foreign transaction — positive) and a
**refunded charge** (a charge a later credit returned; it used to lose its Missing row, now its row becomes this one, so the charge and
its refund net to zero as in the report). **Card payments** (`isPaymentLine`: "AUTO PAYMENT DEDUCTION", "ONLINE PAYMENT - THANK YOU") get
no row. Each is **Waiting for Accounting** (owner's pick), no receipt asked, no reminder, no second approval at any amount
(`secondNeeded` ignores a `statementKind`). **Every receipt needs a category to be approved, these rows too** (owner, 2026-12-11: `approveProblem` → `CATEGORY_BEFORE_APPROVING`, also on the Answer & approve route; a statement row needs nothing else); Accounting / an Admin picks it in the opened receipt's details form (`canFillDetails` now covers any statement row, not only an Admin's own). They sit in `card_expenses.statement_kind`
(`'' | refund | fee | refunded_charge`, migration 0038; cardDocs / cardsSuppliersRows carry it, expenseView sends it), show a Refund / Fee /
Refunded charge tag in the Expenses list, and the Excel has an **Entry type** column. A statement row never answers a charge as a receipt
(the check's candidates require `statement_kind = ''`). A row a person voided or deleted isn't made again (`isDismissed`); a card with no
holder waits; days before the bank's start day get none. `check` returns `statementRows` beside `created`. **The Missing-row start day is
per bank**: Amex 2026-10-26, Encore **2026-10-13** (`MISSING_FROM_BY_BANK`; Encore was 2026-10-14 for a few hours the same day).
`scripts/card-statement-rows.ts` (dry run, then `--apply`) runs the same check for both banks to make the rows for lines already loaded;
read-only helpers: `card-statement-reconcile.ts` (lines vs expenses per day / card), `card-receipt-counts.ts`, `card-expense-duplicates.ts`,
and `amex-before-remove.ts` (removed the Amex report before 2026-10-26 and the Oct'26 backfill, 2026-11-25). A refund row's category and note are filled
in through the same details form (2026-11-30: `PUT /expenses/:id/details` checks the total's size, since the validator only takes a
positive amount and the route never writes it; tested). Not built: a statement-row figure in the upload preview. **Run `npm run pg:migrate -- --apply` on Render
for 0038.**

**Review fixes of 2026-11-30 (on `fix/card-receipts-review`, from an outside review of this module; tests beside each):**
the holder's void follows the edit rule (`holderMayEdit`: once anyone has approved it, even Accounting's first approval, only Void any
can); **edit and void send the version the screen opened** (`expectedUpdatedAt` — the edit form sends `open.expense.updatedAt`, and the
server answers 409 `changed` if it moved; a call without one, the merge route's own body, keeps the server's own read); the edit's
write passes `keepsMatch`, so under the row lock a day or total change is refused once a statement line answers the receipt (Postgres);
`claimUpload` reads the receipt again under its row lock and matches on what it is now; approving checks the category's customer / note
again (`incompleteNow`, never the type, which a category change clears on purpose) and deleting a category into one that asks for more
hides it if a **waiting** receipt would fail (`finishedInCategory`: waiting + approved, was approved only); a private receipt file can't
go onto a second cardholder's receipt and opens for whoever may see **any** receipt holding it (`expensesByReceipt`); Add for others
alone may upload and scan; the exports read up to `EXPENSE_EXPORT_CAP` and **refuse to write a file that was cut short** rather than
saying so after; a reminder push counts only when `sendPushToUsers` answers `sent > 0`; Statements ignores a late answer for another month.

**Export and public links** (2026-11-24; review S2 / S3): both exports read `GET /expenses/export` — `?month=` needs Export (or
Export all), no month needs Export all; the same people rules as the list apply and each export is logged (who, scope, count). The
screen no longer builds a month's file from the list it already holds. A **public** receipt link (an old one, or a store that can't
keep it private) is refused when another person's expense already holds it (`receiptLinkProblem`).

**The Encore check** (2026-11-21, on `feat/encore-statements`; owner's answers that day: Encore cards are **additional**
to Amex, a person may hold one of each, and some holders are new): Statements → **Upload statement** has a **Bank** choice
(Amex | Encore). Encore's export is one sheet, one row per transaction (`src/utils/encoreStatement.ts`, tested; worker kind
`encore-activity`): the card is only **…last 4** (`448462******3992`), the holder's name is a column, the day is **Occurred**
(same `MATCH_DAYS` / exact-amount match), Debit/Credit `C` rows are credits, and its **Reference Number is not unique** (a fee
shares its charge's, the annual fee and the auto payment have none), so a line's key is `ENC-<reference>-<last4>-<cents>`,
or `ENC-h-<hash of day, merchant, card, amount>` with no reference. The auto payment has no card and is stored with no
digits. Everything else is shared with Amex through `issuer` (`amex` | `encore`) on `card_statement_lines` /
`card_statement_imports` / `company_cards` (migration `0028`): `cardForDigits(cards, digits, issuer)` (an Encore line only
fits an Encore card; an Amex line never does), `unknownCards` per bank, card IDs like `PATH3992` (4 letters + 4 digits).
**One active card per person per bank** (`company_cards_active_user_issuer_key`; `activeCardClash` takes the issuer).
**Until 2026-11-24 a charge matched a receipt of the same holder on either bank** (and moved the receipt to that card); that is
**gone — see "One bank at a time" below.** A new receipt is saved on the card the person picks (the first card, Amex, by default).
New tables/columns reach RDS with `npm run pg:migrate -- --apply` on Render.

**One bank at a time** (2026-11-24, owner: "if the transactions are with Encore don't run that check — match with that report
only"): `check(tx, by, missingFrom, bank)` in `src/db/cardStatements/index.ts` looks only at the **uploaded bank's** charges
(`importStatement` passes its issuer; `recheck` after a card is set up or changed passes that card's bank; `afterCardSaved(by,
issuer)`), and a charge matches a receipt of the same holder **at the same bank** (`holderOf` is `userId:issuer`, so a card
replaced at that bank still matches and its receipts move to the new card). `claimUpload` (a receipt saved) looks at the holder's
cards at the receipt's own bank only. So an Encore upload never reads, matches or makes anything at Amex, and an Amex receipt is
never matched to an Encore charge by the check. The one way across is a **person's click**: a Missing receipt row's near
receipts (`openReceiptsNear`, any of the holder's cards) and "This is my receipt" move it to the charge's card. Tests:
`cardReceiptStatementsBanks.test.ts` (fails on the old check).

**Statements are kept apart by bank** (2026-11-23, on `feat/receipt-categories-list`; claude.ai artifact **Statements by bank**,
https://claude.ai/artifact/XVMYJJRpHrrxSfTQ2Ey2pD; the owner's calls on it): the Statements tab has an **Amex | Encore** switch (remembered
on the device, default Amex, **no "All" tab** — my default, owner unanswered) and everything under it — tiles, lines, last upload, the
still-missing count (`missingByBank` from `statementView`, uploads carry `issuer`), the uploads log — is that bank's alone; Upload statement
opens on the chosen bank. **Cards not set up moved to the Cards tab** (`statements/UnknownCards.tsx`, both banks, each with its badge,
needs the Amex-check switch); Statements keeps a one-line "2 Encore cards not set up · Set up in Cards" notice and an orange dot on the
tab. A login with the Amex check but **no Cards tab** (`canCards` false) still gets the box on Statements, so nobody is stranded.

**The whole page in the Customers tab's look; Statements rows have NO colour since 2026-11-24 (owner: every row there is a statement line, so green / fade says nothing — the Status column is the only signal; the green below is Expenses' only)** (2026-11-24, on `feat/ccr-customers-look`; claude.ai
artifact **Statement row colours**, https://claude.ai/artifact/GSbdExUZTArcH7EgsDWQjP, board C — the owner's comments on it set every
rule here). Every tab uses the Customers spacing (`CustomerList.css`): the title 22px / 750 with a gold count (`.ccr-hcount`), 44px tabs
with icons and Customers' count pill, a 42px table header and 60px rows (`.ccr-table th/td`), a 44px checkbox and 48px ⋯ column, 12px
between sections. **Add receipt is the round gold camera button, bottom right, on every screen size** (a gold header button was tried on a computer
2026-11-24 and taken back the same day, owner: the icon is what they want). **Statements:** the bank is a **Bank** dropdown (Amex / Encore, still one at a time, remembered), beside
**Status** and **Cardholder** dropdowns on the tab row after the month (`statements/FilterMenu.tsx`, the Customers `.cl-dd` look; the
panel portals them into the page's `ccr-tab-tools` and its search + **Upload statement** into the header's `ccr-tools`, so nothing floats
outside the page); the tiles are gone. Columns (owner's order): **Date · Cardholder & card** (initial avatar, name, branch pill in the
Customers location-badge colours, card ID) **· Merchant** (bank's line bold, city under) **· Category · Amount · Status**. A **matched**
line's row is **green**; one waiting for its receipt has **no colour** (red removed 2026-11-24, owner: "only green"); lines needing no
receipt fade. **Status** is the Customers dot + word with a grey line under it, worked out on the server by `src/utils/statementStage.ts`
(tested) and sent as each line's `stage` (with the holder's `branch`) from `linesWhere`: a matched line's approval stage from
`receiptApproval.ts` — Waiting for Accounting / for Manager or Admin / for Admin / for both ("$150+ · needs both"), Asked …, Sent back,
Draft, Approved (last approver · day) — else "No receipt · N days", "Waiting for Accounting" (an Admin charge), Card not set up, etc.
Not built: checkboxes / bulk actions and a row ⋯ on Statements (reminder emails stay off until the owner says). Phone: one list box
with dividers, the same row colours.

**Expenses / Waiting for me follow it** (2026-11-24, same branch, owner: "build it to match"): the status tiles are gone, and
**every filter is in the one round Filters button in the header, on every screen size** (owner, 2026-11-24, taking back the same day's
tab-row dropdowns): **Queue** (approvers, Waiting for me), **Card**, then **People** (the shared
`PeopleField`, the dashboard's — branch headings with All / None, "Me", "My team"; labelled Cardholder; second so its list has room below it), **Status**, **Statement** and **Category**, each choice with its count
given the others, Clear all in the panel, a gold dot / count when one narrows the list. The tab row holds only the Month / Custom
period. What the tiles held — each status's money and the month's total — sits in the pager's bar (`.ccr-pg-totals`). Statements still has its Bank / Status /
Cardholder dropdowns on the tab row (`components/FilterMenu.tsx`). Rows: Cardholder & card (avatar, branch pill), Status as the dot + word with the approvals / what's
owed under it (`ExpenseStatus`), a Missing receipt row is green like any row on the report (its red dot in Status stays). Dropped
`StatusTiles.tsx`. An empty list with a filter on says "Nothing matches", never "No receipts for <month>".

**Expenses say whether a bank statement line answers them** (2026-11-24, owner: "show if they are matched with the Amex report or not in
expenses as well"). The server adds `onStatement` to every expense it sends (`viewsOf` in `routes/cardReceipts.ts`, from
`linkedExpenseIds` in `db/cardStatements`, through `statementMatches` in its hooks): **true** when a statement line points at the expense
(an upload matched to its charge, or the Missing receipt row made for it), **false** when none does and the expense is on an Amex / Encore
card dated on or after its bank's start (`missingFromFor`: Amex 2026-10-26, Encore 2026-10-14; the same start as the check), **null** otherwise (earlier days, another bank, or
Credit Card Receipts still on MongoDB / the lookup failed — nothing is claimed). The row's background says it (`rowTone` in
`ExpenseList.tsx`): **green** on the statement — a Missing receipt row too, since it is made from a report line (owner, 2026-11-24: green is the only row colour; "missing receipt also, if matched with the report, has the green background") — and **plain for everything
else** (a receipt not on a report yet, or not known) — not matched (owner, same day:
"which are not matched don't keep any color", so the amber and its tag were removed) or not known; a hover `title` says what green means.
A **Statement** dropdown (All / Matched / Not matched, with counts; a field in the phone's Filters panel too) filters them
(`ReceiptFilters.statement`, `statementState`): **Matched is exactly the green rows; Not matched is everything else** (owner: "everything
apart from what matched with reports") — a receipt no statement line answers, and one from before the check began or on another kind of card
(a Missing receipt row is Matched: it is made from a report line). The MongoDB / Postgres parity test leaves `onStatement` out (Postgres-only data).
**The receipt says so itself** (2026-11-29, on `feat/receipt-statement-link`; claude.ai artifact **Receipt statement link**,
https://claude.ai/artifact/B1HKrotnkcYpmsCCg94oTM): a receipt saved before its statement used to be linked only on the statement
line, so its Activity never said so (a Missing receipt row did: "Missing receipt: Amex charge …"). Now every new match — an
upload's `check()` or a receipt saved after the statement (`claimUpload`) — adds one history line, action `matched`,
"Matched to Amex charge R (statement day 11-26-2026) from the statement upload" / "… on the statement"
(`statementMatchWords`, `noteStatementMatch` in `src/db/cardStatements/index.ts`; **`updatedAt` is not moved**, like a reminder's).
**Activity only** (owner, 2026-11-30): the drawer has no Statement row and no link to the Statements tab, and the API sends no
statement details; the row's colour is the only other sign. Receipts matched before this have no line until
`scripts/card-statement-match-notes.ts` (dry run, then `--apply`; `src/db/cardStatements/matchNotes.ts`, tested) writes it: for a
receipt a line answers whose history never mentions that line's reference, dated the later of its creation and the line's first
upload, by "<bank> check", placed in time order, `updatedAt` untouched, safe to run twice. **Not run on live yet.**
The drawer's fixed "<cardholder> added the receipt" Activity line now shows only for a record whose history has no `added` entry
(every expense has one: a person's upload, or the statement check's "Missing receipt: … charge …" under the uploader's name) —
it used to name the cardholder on rows the statement upload made, before they had done anything, and doubled every other first line.

**Statements go by statement month** (2026-12-11, on `feat/statement-month`; claude.ai artifact **Statements by statement month**,
https://claude.ai/artifact/M7JCgdnwUYq5UoS6bC9jvy; owner: accounting does the P&L by bank statement). **Only the Statements tab changed — Expenses
and every other tab still go by the receipt's own day.** Upload statement asks for a **Statement month** (the shared `MonthPicker`), which starts on the
month of the file's last day (Amex Oct 30 – Nov 27 → November, Encore Oct 14 – Nov 14 → November); **every line of the file is stored on it**
(`card_statement_lines.statement_month`, `card_statement_imports.statement_month`, migration **0051**), whatever its own day, so the 50 lines Amex
dated Oct 26 – 29 in the November file are November's ("Before Oct 30" tag on the row / day heading). A line already on another month is moved only
when the person says so: the preview lists them (`elsewhere`), and the upload asks **Use <that month>** / **Move all N lines to <picked month>** /
**Leave them where they are** (`elsewhere: move | keep`); without a choice `POST /import` answers 409 `month_conflict` and changes nothing. The
preview also shows what the file adds up to against **Amex's own "Transaction Summary" sheet** (`readBankSummary`, read in the parse worker;
Charges / Interest / Payments & credits; `matches` when money in and out agree; Encore's export has no summary), kept on the upload's `summary`
(`totals`, `bank`). The tab: "‹ November 2026 statement ›" with the period under it, a card with the uploads ("Uploaded Nov 28 by … · again Dec 11
(+4 new)"), **Matches Amex's summary**, and tiles Charges · Interest · Refunds & credits · Card payments · **For the P&L (expenses only)** = every line
but card payments (owner's option 1: both totals kept, card payments are rows marked Payment). **Download <month> statement** (needs Export or
Export all beside the Amex check; phone: in the ⋯) is `GET /api/card-receipts/statements/export?month=&bank=` → `writeStatementExcel`: sheet
Lines (Statement, the card log's columns, Entry type, Category, Status, … , Reference; two total rows) and sheet Summary. Every rule is
`src/utils/statementMonth.ts` (tested); data `statementView` / `statementExport` in `src/db/cardStatements/` (tested on PGlite,
`cardReceiptStatementsMonth.test.ts`). A line with no month yet is shown by its day until `scripts/card-statement-months.ts` (dry run, then
`--apply`; `src/db/cardStatements/statementMonths.ts`, tested) puts each on the month of the **last upload that held it**. **Run `npm run pg:migrate --
--apply` on Render for 0051 before this reaches `main`** (every statement read selects the column), then the script, and redeploy the Lambdas.
The 0050 snapshot was re-chained to 0049 on this branch so drizzle-kit could generate 0051. **Never opened in a real browser** (jsdom tests only):
check the upload's month field and conflict box, the statement card at 390px, dark and light, and a downloaded file in Excel.
**The month is the person's pick, nothing more (2026-12-16, owner: "just upload the expenses to the month the user selected instead of making it too
complex"; replaces the three paragraphs of this section that say otherwise: the month starting on the file's last day, the move / keep question and
Encore's cycle warning / per-statement choice — all removed).** The Upload statement window's Statement month **starts empty** and Upload waits for it; one
quiet line under it says the days the file's lines are dated (`datesOf`, `.ccr-st-hint`). Picking a month doesn't read the file again. **Last upload wins**:
every line of the file is stored on the picked month, a line already on another month simply moves, and the answer / toast says how many ("3 lines were on
the October 2026 statement and moved to November 2026", `movedWords`, `moved` on the upload and in its `summary`) so a wrong-month upload is seen at once.
`POST /import` needs `statementMonth` (400 "Pick the statement month."); `POST /preview` needs none. The server still accepts and ignores an older cached
app's `elsewhere` / `byCycle`; `409 month_conflict`, `StatementMonthConflict`, `cycleNotice`, `cycleCheck`, `targetMonthOf` and `ElsewhereChoice` are gone.
**Encore's Statement Cycle is still read and saved** (`summary.cycles`) for the Statements tab's badge and the month picker's period, never to choose a month:
a file on the statement closing Dec 14 filed under November goes on November. **Not built / the risk:** nothing warns when the month picked isn't the
file's statement (an Encore file whose cycle closes Dec 14, filed under November, gets no hint beyond the dates line).
**Charge changed, please verify (2026-12-17, on `main`, not yet deployed; owner: "while updating old expenses it needs to request the user to verify and get
their approval").** A bank file uploaded again can change a charge a receipt already answers. Before this, a changed amount, day or card let the link go in
silence and the charge got a new Missing row beside the old receipt. **Every rule is `src/utils/chargeChange.ts` (tested); never re-implement one.** In
`importStatement` (`src/db/cardStatements/index.ts`), for each line already matched: a **Missing receipt row** is still voided and remade (it only ever stood for
the charge as it was); a **real receipt** whose amount differs, or whose day is more than `MATCH_DAYS` away, **stays linked** and gets `card_expenses.charge_change`
(`{ reference, issuer, at, by, was, now }`, migration **`0053_charge_change`**, Postgres only; `was` is the charge when it was matched and never moves, `now` is the
newest upload's word) plus a history line ("… changed in a later upload: $45.00 on 12-03-2026 → $48.50 on 12-04-2026 — please verify"); the same file again writes nothing;
a later file that puts it back clears the flag; a charge that moves to **another card** lets the receipt go with a line saying why (`outcome: 'released'`). The upload's
answer carries `changed` (first 200) and `changedCount`; the preview lists them first ("N charges changed since the last upload…"). **Two decisions**, both under the check's
lock and on what the statement line says *now*: `POST /api/card-receipts/expenses/:id/charge-change/accept` (the receipt takes the bank's day and total and its card; a changed
**total** takes back every approval, so an Approved receipt waits for Accounting again, a day alone keeps them) and `…/release` ("This isn't that charge": the line is let go and the
check runs for that bank at once, so the charge is a Missing row for its holder again). Who: the cardholder with My receipts, or anyone with **Edit any receipt**
(`mayVerifyChange`; sent per viewer as `actions.verifyChange`); no new switch. A flagged receipt is on its holder's **To do** whatever its status (`scope=todo`,
`isTodo`), shows a "Charge changed" tag on its row, a banner with the two buttons at the top of the opened receipt, and "Charge changed · <first name> to verify" in the
Statements tab's Status column (`statementStage.ts`). **The notification** (`notifyChangedCharges`, one email + one push per holder, `changedChargesNoticeWords`) goes out
**only while the automatic-reminders switch is on**, the same one as every other reminder (off by default; owner's standing rule: no reminder emails until told).
**Run `npm run pg:migrate -- --apply` on Render for `0053` BEFORE this reaches `main`** (every expense read selects the column), then redeploy the Lambdas. **Never opened in a real
browser or with real logins** (jsdom + PGlite tests only): check the banner at 390px and on a laptop, Accept on an Approved receipt, "This isn't that charge", and a real re-upload
where one amount changed. Not built: a preview of what accepting would clear, bulk accept, a flag for a change to the merchant or description alone, and a line that disappears
from a later file (nothing flags it).
**Encore's Statement Cycle (2026-12-11, on `feat/encore-cycle`):** Encore's export says which statement each row is on (column "Statement
Cycle", the statement's closing day, text or an Excel day number; read as `AmexLine.cycle`, optional — an export without it reads as before).
The month field then **starts on that statement's month** (`defaultMonthFor`: the cycle most lines are on), a quiet line says "Encore puts these
lines on the statement closing Nov 16, 2026", and picking another month **warns with Use <month>, never blocks** (`cycleNotice`). A file over
**several** statements offers **Put each line on its own statement** (the default: `byCycle`, each line stored on its cycle's month — lines with
no cycle on the month picked) or **Put them all on <month>**; the upload row keeps the month picked plus `cycles` / `byCycle` in its `summary`, so
an upload over two statements is listed under one month's uploads only. `elsewhereOf` compares a stored line with the month it would go on now.
Rules `cyclesOf` / `defaultMonthFor` / `targetMonthOf` / `cycleCheck` / `cycleNotice` in `src/utils/statementMonth.ts`; route test
`cardReceiptStatementsCycle.test.ts`. Amex's export has no such column. Not browser-checked.
**The uploads log follows the month** (2026-12-11, on `feat/statement-month-uploads`; owner: "when month is selected show that months uploads only"):
the table under the lines (a single row on a phone) lists the selected bank's uploads **on that statement month** (`monthImports` from the server, which
places an upload with no month by the month its period ends); heading "Amex uploads · November 2026 statement · 6". A **This statement | All months** switch
in its header shows the whole log (with a Statement column) and goes back to This statement whenever the month or bank changes. A month with no uploads says
so and offers Show all months — it never fills with other months' rows. An upload that added nothing (the same file again) stays listed, faded, with "No new
lines". A server that sends no `monthImports` shows everything with no switch. Frontend only. **Needs `feat/statement-month` (0051 + the Lambda) live first** or the month list is empty.
**Statements redesign: the ledger, the Expenses header and filters (2026-12-11, on `feat/statements-redesign`; claude.ai artifact **Statements by statement month**,
boards 7–11, 13, 15, 15a / 15b and 18, https://claude.ai/artifact/M7JCgdnwUYq5UoS6bC9jvy; the owner's comments set every rule).** The statement's figures are **option B,
the ledger** (`StatementLedger.tsx`, rules `ledgerOf` in `statementsView.ts`, tested): Charges, + Interest, **Total (= charges + interest, what the bank's summary
calls its total)**, then Refunds & credits and Card payments (muted, "Not in the P&L"). The old tiles and the "For the P&L" tile are gone. Beside it (above it under 760px, a
container query): "Last uploaded Dec 11 by <who>", the Matches / Doesn't match the bank's summary badge, a red "12 receipts missing · $987.65 ›" pill that turns Status to
Missing, and Download November statement (Export switches only). **On a phone** the card opens **folded** (Total, match, the missing pill, Show ledger); Show ledger opens the
rows, the upload line and Download, and the choice is remembered on the device (`ccr-statements-ledger`). The header is Expenses': search, the round Filters icon (Cardholder,
Status, Category; **Card** as a segmented control on a phone only) and ⋯, whose only item is **Upload statement** at every size; only the **Bank** dropdown stays on the tab row,
and under 1024px Bank and the month stepper go on a row of their own under the tabs (`.ccr-tabs.has-month`). A line dated before the statement's first day sits under **one
band** ("Dated before Oct 30 · billed on this statement", `bandIndex`) instead of a chip on every row. Not built from the canvas: a **Statement** filter (it would repeat
Status). **Checked in Chromium at 1440 / 1100 / 820 / 390, dark and light, with a stubbed API; never opened in the real app with real logins.** Frontend only.
**The missing pill counts the statement month on screen** (2026-12-11, on `fix/statements-missing-month`): `statementView` sends
`missingMonthByBank` (the Missing receipts and holder-less charges whose line is on that statement month, `inStatementMonth`) beside
`missingByBank` / `missingNow`, which stay the all-months totals (Expenses' banner and the tests read them). The ledger's red pill shows the
month's count and money; what is missing on other months is a quiet line under it ("+ N more on other statement months · $X",
`elsewhere`), shown only when it isn't zero. Before this the pill said 569 under a November statement, which was every month since the
bank's start day. "Show them" still sets Status to Missing for the month on screen. An older server sends no month figure and the pill falls back to the total.

**Encore's badge is its statement cycle, not a summary** (2026-12-12, on `feat/encore-cycle-badge`, owner's pick): Encore's export is one sheet of
transactions with no summary sheet and no totals (checked on a real file), so there is no bank figure to match and the ledger never says "Matches
Encore's summary". `cycleBadge` (`statementMonth.ts`, tested) reads `summary.cycles` that the upload already saved, for the statement month on
screen: "Encore statement closing Nov 16 · all 575 lines here" (green), or "560 of 575 lines here" (not green) when fewer lines are here than the file
put on that statement; a statement counts once across re-uploads (the largest file's count). It checks that the lines are all here, never their
dollars. An Encore upload from before 2026-12-11 saved no cycles, so it shows no badge until the file is uploaded again; Amex has none (its badge is
the Transaction Summary one). If Encore ever offers a summary or statement file, read it into `summary.bank` and the existing check takes over.
**The Amex badge opens its figures, and names adjustments the bank's total leaves out** (2026-12-16): clicking "Doesn't match Amex's summary" shows
Charges / Interest / Charges + interest / Payments & credits as lines, Amex and difference, plus which upload the summary came from
(`summaryBreakdown`, `StatementLedger.tsx`). On the Dec 2026 Amex statement the only gap was −$11.26 = the −$1.26 "ADJ PURCHASE FIN CHG" and the −$10.00
"AMEX Wireless Credit": Amex's Payments & Credits total left them out although its file lists them. `explainByAdjustments` (`statementMonth.ts`,
`ADJUSTMENT_PATTERN`) shows an amber "Matches Amex's summary, less $11.26 of adjustments" with those lines named when Charges + interest agree and exactly
ONE group of adjustment credits adds up to the gap; anything else stays a red mismatch. My inference from one statement, not confirmed against
Amex's file. `scripts/statement-credits.ts YYYY-MM [amex]` (read-only, Render shell) lists a month's credits with the uploads that held them.


## Statement month in Period, and the tie-out strip (2026-12-11, on `feat/statement-month-filter`)

Design and the owner's calls: claude.ai artifact **Statement month filter — Expenses, Waiting for me, Statements**
(https://claude.ai/artifact/2K4zqBnU2PWBmvumg9uXqR). Accounting closes a month against the bank's statement, so Expenses and Waiting
for me can show **only the receipts one bank's statement answers**, whatever their own day (Amex's Oct 30 – Nov 27 statement is
"November"; the Oct 27 receipt on it is in). **One bank at a time** (owner). It lives **inside the Period calendar**: the footer has
**Statement month…** beside Custom range… (`PeriodField.tsx`; the shared calendar's `extra` now takes one button or several, only
Credit Card Receipts passes any); it swaps the field for Amex | Encore and the statements that have an upload, newest first, with
their line counts, plus **Not on a statement yet** (the bank's receipts from its start day that no statement line answers). On Waiting
for me the field is only "narrow to a statement". Only for **`check_amex_statements`** (the server checks it: 403 otherwise), off
until picked, kept for the browser session (`sessionStorage`), and a calendar month / custom range / Clear all leaves it.
- **A receipt's statement month is its linked line's month** (`card_statement_lines.expense_id` + `inStatementMonth`), never copied onto
  the expense, so moving a line to another statement moves its receipt. No migration. Rules `src/utils/statementScope.ts` (tested, the
  `none` value, `parseScope`), the filter `onStatement` in `src/db/cardReceipts/postgres.ts` (an exists-subquery), the route
  `GET /expenses?statementMonth=&bank=` (`scope=all|mine|waiting`; 400 on a bad pair, 503 on MongoDB, the usual people rules still apply).
- **The tie-out** (`src/utils/statementTieOut.ts`, tested; `GET /api/card-receipts/statements/tie-out?month=&bank=`; the picker's
  `GET …/statements/months?bank=`): the statement's non-payment lines = the ones an expense answers + the ones left out, with a reason per
  group; **card payments are counted apart** (never in the P&L, never an expense). A line whose Missing row was removed counts as left out.
  Words are `features/cardReceipts/tieOutView.ts` (tested); `components/TieOutStrip.tsx` shows them: **Statements** gets the full strip (four
  tiles, "Why N?" reasons with Show in Statements →, the sum), **Waiting for me** a slim one line, **Expenses none** (owner: "no need of
  stats in expenses" — the pager's own totals are all it has). "Not on a statement yet" is worked from the list on screen.
- **Left-out lines are flagged** (2026-12-11, owner: "left out expense need to be flagged so accounting can assign it"; the first real November
  tie-out was 967 lines with one — a $0.99 Apple charge on a card nobody held): "Why N?" lists each left-out line (oldest first, up to 50,
  `leftOutLines`) under its reason with a button by what accounting can do (`actionFor`): a charge on a card **nobody holds** → **Assign cardholder**
  (opens Cards on that card's Assign form with Manage cards, else just finds it), **no card set up** → **Set up card** (Cards), anything else →
  Show in Statements →. A charge on a card that *has* a holder but no Missing row is its own reason ("no Missing receipt row was made for it yet"):
  that would be a bug, not a to-do. `scripts/statement-tie-out.ts YYYY-MM [amex|encore]` (read-only, Render shell) prints the strip's numbers and
  every left-out line. A card with no holder reads **Missing**, never `unassigned`, on a statement line (`linesWhere` never passes `unassigned`).
- Choosing a real statement also moves the Statements tab to that month and bank (and ‹ › there moves the pick); the Statements tab's
  Bank menu moves the pick's bank.
- **Phase 2 — Export follows the pick** (same day): with a statement picked, Export…'s period is that statement and its Card is that
  bank (locked until "All months"; `exportBank` / `statementPeriodText` / `exportPeriodKey` in `src/utils/cardReceiptsExport.ts`, tested), file
  `card-receipts-statement-2026-11-amex.xlsx` / `…-not-on-a-statement-encore.xlsx`, the PDF line "November 2026 statement · Amex".
  `GET /expenses/export?statementMonth=&bank=` needs the Export switch **and** `check_amex_statements` (403 / 400 / 503 like the list).
  The Excel's last column is **Statement month** ("November 2026"; blank = no line answers it): `exportRows` adds it only when the server
  sent `statementMonth`, which it does **only for a login with the Amex check** (every export of theirs, not just a statement's), so nobody
  else's file changes. A failed lookup leaves the column out rather than blank. The audit ZIP's index has no such column. **Never opened in a real browser or with real logins** — check the calendar's two
  footer buttons, the list at phone width (the Filters sheet), and Accounting's real November Amex numbers against the strip.

**A set-up card nobody holds is flagged at the upload and on the tab (2026-12-12, on `feat/card-no-holder`; owner: "why is it not flagged while we are importing the statement").**
`unknownCards` only sees a card with no card record, and a card set up with no holder (`company_cards.user_id` null) has a `cardId`, so the upload
said nothing while its charges read Missing receipt with no row behind them. `unheldCards` (`src/utils/amexStatement.ts`, tested) lists those cards
(a charge with status `missing`, a card, no holder): `summaryOf` sends it with every upload / preview (`unheldCards`, the upload form's line "are on
cards nobody holds yet · $… (CHRI91608)") and `statementView` sends it for the month on screen (**option B** of the claude.ai artifact **Card nobody holds — notice design**, https://claude.ai/artifact/1wxwZgsykkn2JtbsZ1kWk5, owner's pick
2026-12-12: a "Cards nobody holds · N" card above the lines, one row per card with its charges, the name Amex prints and the closest staff match
(`suggestHolder`), **Show** (Status → Missing, search = the card) and **Assign cardholder**, which opens Cards on that card; the Assign button needs Manage cards; the row stacks under 640px of its own width). The **upload step** names the card too, with an **Assign <card> now** button for Manage cards (it asks first, closes the upload — nothing is saved
from the file yet — and opens Cards on that card; the file is uploaded again afterwards). The lines keep reading **Missing receipt** and still count in "still missing" (owner,
2026-11-20); the `unassigned` line status stays unused (`linesWhere` never passes it) so the Status filter and the pill still agree.

## Download receipts for audit: every file of a period in ZIPs (2026-12-09, live: main ea320061, Render and every prod Lambda)

Design and the owner's calls: claude.ai artifact **Card Receipts Export Pop-up** (https://claude.ai/artifact/Kwi3UnW7tYAb7j56F6295p,
the audit boards). Credit Card Receipts ⋯ → **Download receipts for audit…** (`components/AuditDialog.tsx`, FormModal S): a period
(Tax year, this quarter, or From–To, at most five years), a Card (Amex and Encore / Amex / Encore) and **Include voided receipts**
(off by default), a live count ("2,140 receipts · 2,310 files · About 1.1 GB, in 3 ZIPs"), then **Prepare download**. **Only
Accounting and Admins holding Export all** (`mayDownloadAudit`: `isAccountingSide` + `export_all_card_receipts`), and it holds
**every** cardholder's receipts in the period, an Admin's own included. Every rule is `src/utils/receiptAudit.ts` (tested): inside
the ZIP, folders by **bank, then month** (`Amex/2026-11/`, voided ones under `Voided/`), files named
`2026-11-05 MARU92069 Mayuri Bakery 123.45.jpg` (a payment's other files `(2)`, a name taken twice `[2]`), every ZIP starts with
**Receipts index.xlsx** (the export's columns + Voided, File, ZIP; a charge with no file is listed with why — lost receipt, fee,
refund, missing, not in storage; then a **total row per bank** and one for both banks, in cents, voided receipts listed after
them and not counted — `withBankTotals`, owner 2026-12-09). ZIPs are store-only, at most **500 MB** each (`AUDIT_PART_BYTES`), named
`receipts-2026-amex-encore-part-1-of-3.zip`. Only the private files (`private/CardReceipts/`) are read; an old public link counts as
"not in storage". **How it runs:** `POST /api/card-receipts/audits` plans it at once (the list + one S3 listing for sizes) into
`card_receipt_audits` (migration **0049**, Postgres only, `src/db/cardReceipts/audits.ts`) and starts `startBackground('receipt-audit-zips')`;
`src/services/receiptAudit.ts` writes each ZIP straight to S3 by multipart upload (`zipWriter.ts`, `s3MultipartSink.ts`) under
`private/exports/receipt-audits/<id>/`, which the bucket deletes after a day; a run stops starting ZIPs after 10 minutes and the next
picks up at the next one (a 14-minute lease on the row stops two runners; 4 tries, then failed). Render's timer
(`startReceiptAuditSweep`, every 2 min) and the jobs Lambda's `receipt-audit-zips` (every 15 min; its schedule is deployed to the prod API stack from aws-infra 78f54aa but
DISABLED with the other schedules, so for now Render's timer does it)
pick up what's left. Ready = an email and a push **to the person who asked only**; the pop-up shows progress and, when ready, a
Download per ZIP (`GET /audits/:id/parts/:n/link`, a 5-minute signed S3 link, only for the asker); a ZIP is gone after 24 h. A
file it can't read is listed in `Files that could not be read.txt` inside the ZIP. **Receipts are kept 5 years** (owner) — the
files are never deleted by the app, and (owner's option B) aws-infra's files stack copies every new file under `private/CardReceipts/` into a separate **receipt-archive** bucket by S3 replication (deletes not copied, no version deletable, old versions kept 1827 days; **deployed 2026-12-09** from aws-infra main (1964c98), and the 405 receipts stored before it were copied by Batch Replication job `84510fc1-4373-4a31-8607-136d63bf9ffa`, 405 of 405).
Migration 0049 was applied on Render 2026-12-09. **Never tried with a real download in a browser, a real ZIP in S3, real mail or a
real phone push, or the index opened in Excel.**

## Card receipt reminders as one daily digest (2026-12-01, on `feat/receipt-digest`) — rules and data built, NOTHING SENDS YET

Design and the owner's calls: claude.ai artifacts **Card Receipt Reminders** (https://claude.ai/artifact/D6LQyQLy1Kqdn9xCeyrotr, the
schedule, quiet rules and build plan) and **Receipt Reminder Messages** (https://claude.ai/artifact/D7KqN5xyExfDwCcreQsXiY, every push
title, email subject and headline). It replaces the 48 / 72 hour reminders; those (`missingReceiptReminders.ts`, `receiptReminders.ts`) still
run, behind the same switch, until the digest job replaces them. **Every rule is `src/utils/receiptDigest.ts` (tested); never re-implement one.**
One push and one email per person per day, Monday to Friday, 8:00–12:59 on their branch clock, nothing on a day of Personal Time Off.
Missing receipt: cardholder day 2, day 3, then every 3rd working day; branch managers (Admins if none) day 2 and 3; Accounting and Admins day 3;
a Monday summary for managers (their branches) and Accounting / Admins. Sent back: cardholder day 1 (push only), day 3, then every 3rd working
day; managers once from day 5. Waiting: whoever still has to approve (`approverIds`) from 2 days, Admins from 4 (from 2 when only an Admin can
give the second approval); the person asked a question from 1 day (email from 3). Month end: Accounting and Admins, email only. A digest lists at
most 10 receipts. A weekend never loses a reminder: every rule is "due and not yet sent", so it goes out Monday. Each audience of a Missing /
Sent back receipt keeps its own stamp in `reminders` (`digestOn/N`, `mgrOn/N`, `acctOn/N`, `digestKind`); a receipt reminded before the digest
(`missing2At` / `missing3At`) counts as reminded. **Built:** the rules, `src/services/receiptDigestPlan.ts` (reads staff, open receipts, time
off), `listOpenForReminders` / `claimDigest` / `releaseDigest` in `src/db/cardReceipts/reminders.ts`, table `receipt_digest_stamps` (migration
`0046`, Postgres only), and `scripts/receipt-digest-dry-run.ts` (read-only; prints who would get what). **Not built:** the digest words
(push and email), the job that sends and writes the stamps, the receipt a tap opens, the Admin's preview button, the count in the app. **Run
`npm run pg:migrate -- --apply` on Render for `0046`** before the job exists; nothing reads the table until then. Never run on real data.

## Supplier POs and the supplier portal (2026-11-07, on `feat/supplier-portal`)

Design and the owner's calls: the claude.ai artifact **Supplier Portal Design**
(https://claude.ai/artifact/KbEE97GomxC1ANhshGNwoU). Purchasing → **Supplier
POs** (`src/features/suppliers/`, nav `supplier_pos`, a new **Purchasing**
module) and Products → **Incoming Material** (`incoming_material`). A PO
(typed, or "Fill from SPS" from `InventoryTransitShipment`; one PO # is one PO,
`poKey`) is assigned to a supplier; the supplier offers **blocks** against a
material line, each with 7–8 **bundles, one photo each**. Two steps, bundle by
bundle or the whole block: **1 Approve** (`review_supplier_blocks`) → **2 Final
approval** (`final_approve_supplier_blocks`), never by the person who approved
it in step 1 (`SAME_PERSON_BOTH_STEPS = false`, my default — owner unanswered).
Reject / New photo take a reason from the list (`REJECT_REASONS` /
`RETAKE_REASONS`, words in every language). Approved = **locked**; Unlock
(`unlock_supplier_bundles`, with a reason) sends it back through both steps.
**No prices anywhere in this module.** Rules: `src/utils/supplierBlocks.ts`
(tested); permissions `src/utils/supplierAccess.ts` (one switch per action,
Users & Roles card "Purchasing · Supplier POs"; admin all, directors view /
both steps / unlock / incoming; everyone else ticked by an admin). Staff API
`src/routes/suppliers.ts` at `/api/suppliers`; models `src/models/Suppliers.ts`.

**The supplier portal** (`/supplier`, `src/features/supplierPortal/`, API
`src/routes/supplierPortal.ts` at `/api/supplier-portal`) has **its own
sign-in** (`src/services/supplierSession.ts`): a token on a key derived from
JWT_SECRET in a cookie scoped to `/api/supplier-portal`, so no staff route
accepts it and no portal route accepts a staff token — keep it that way. One
login per supplier (`MAX_LOGINS_PER_SUPPLIER`), invite / reset links single-use
7 days, five wrong passwords lock 15 minutes. Every portal read and write is
limited to the login's own supplier; what a supplier sees is
`supplierBlockView` / `supplierPoView` in `src/services/supplierViews.ts`
(never a staff name — notes go out without `by`), what sales see is
`incomingView` (never the supplier or the PO). The portal's words, reasons and
emails are `src/utils/supplierI18n.ts` in 9 languages (my translations — have
native speakers check them); `supplierI18n.test.ts` fails if a language misses
a key. Free-text notes are machine translated only when
`GOOGLE_TRANSLATE_API_KEY` is set (`src/services/translate.ts`), and always
keep the original. Photos are shrunk on the phone (1800px) and upload when
taken, waiting for signal when there is none (`usePhotoUploads.ts`). Emails:
the supplier on PO assigned, on decisions that need them and on final approval;
the PO's buyer when a block is sent. **Not built** (canvas phase 3): loading
documents (container, seal, B/L) and the arrival check against the photos.

**Purchasing can enter a block for its supplier** (2026-11-07, owner's ask —
suppliers who email or WhatsApp the photos): the PO's **Add block** and a
block's **Enter what they sent** (`components/BlockEntryForm.tsx`, anyone with
`manage_supplier_pos`; photos upload when picked, several at once fill the
bundles in file-name order). Routes `src/routes/supplierBlockEntry.ts`
(`POST /block-photos`, `POST /pos/:id/blocks`, `PUT /blocks/:id/entry` with
`expectedUpdatedAt`), rules `applyEntry` in `supplierBlocks.ts` (tested): only
the bundles the supplier could change (draft, new photo asked, unlocked, a new
bundle), only photos we stored (`isStoredPhotoUrl`), never a block the
supplier is still putting together. The block stays the supplier's (their
portal shows it), is marked `enteredBy` ("Added by …" on the block, never
shown to the supplier) and goes through both steps; whoever entered it **may
give it step 1** (owner's call). A supplier with **no portal login** gets the
decision and unlock emails at the supplier's own email, in its language, with
the bundle photos instead of a portal link (`supplierRecipients`).

## Multifamily Leads (was Project Leads): ConstructConnect projects to contact (2026-11-20, on `feat/project-leads`)

**Renamed Multifamily Leads 2026-11-27 (owner's ask): only what people read changed — nav label, page title, Users & Roles card, import / Excel names, the note on a customer created from a company. Code, files, `project_leads` ids, `/api/project-leads`, permission keys (`view_project_leads` …) and tables keep the old name.**

**Companies view (2026-11-27, on `feat/multifamily-companies`; owner: the team wants the designers, contractors / builders and owners /
developers listed, not the project data — one row per company across all its projects, owners and developers included).** The page
opens on **Companies | Projects** (Companies first; Projects is the old list, untouched). A company is keyed by the lower-cased
ConstructConnect company id, else its name (`KEY` in `src/db/projectLeads/companies.ts`); the list is worked out in SQL from
`project_lead_companies` joined to its project, so an import shows up at once, and engineers / consultants (role group `other`) are
**not** in it. A row: roles (`Contractor · Owner / developer`), city, how many projects and the latest, the best person to call (the
contact with the most ways to reach them), the biggest project, status, who has it — and round **Call** / **Email** links beside the row.
Tabs: **All · Contractors · Architects · Interior designers · Owners & developers** with counts (a company that plays two roles is in
both tabs and counted once under All; in a role tab only that role's projects are counted). The Filters panel is shared with Projects:
state / city / stage / type / value / updated are about the **projects**, so a company stays if it is on at least one matching project
(its counts then cover only those); Lead is with / status / Only reachable are about the company. Sorts: Recently updated, Most projects,
Biggest project, Name A–Z. **Status, who has it, the note and the history belong to the company** (`project_lead_company_work`, migration
`0041`, keyed by the same key; an import never touches it; the project's own status stays on the Projects view): same Take / Release
rules as a project (`canTakeLead` / `canReleaseLead`). The drawer (`CompanyDetail.tsx`) lists every person with Call / Email / **Create
customer**, and every project with the role it plays there (a tap opens the project's own card). Routes `GET /companies`,
`GET /companies/export`, `GET|PATCH /company?key=` (the key goes in the query — it can hold slashes); rules `src/utils/projectLeadCompanies.ts`,
data `src/db/projectLeads/companies.ts` (tested on PGlite), Excel is one row per company. **Run `npm run pg:migrate -- --apply` on
Render for `0041` BEFORE this reaches `main`** — the list joins that table. Not browser-checked, not built: a company-level "last
contacted" date, merging two spellings of one company, a role the owner can set by hand.

Sales → **Multifamily Leads** (`src/features/projectLeads/`, nav `project_leads`): construction projects
from a ConstructConnect export (apartments, single family, townhomes; first file "Construct Connect
Data 6-25-26", 2,195 projects / 18.5k companies) with the owner, developer, architect, designer and
contractor on each, so sales can phone or email them to onboard or send samples. **Postgres only**
(new tables `project_leads`, `project_lead_companies`, `project_lead_imports`, migration `0020`,
data layer `src/db/projectLeads/`; no link to a copied table, so the Mongo copy never touches them).
Rules are `src/utils/projectLeads.ts` (tested): the export's "Design Team" sheet is one row per
company per project; `roleGroup` sorts roles into owner / architect / designer / contractor / other
(engineers and consultants are "other", folded away on the screen); "Custom" adds units and owner
type, matched by title + street. The workbook is read in a **worker thread** (`runWorkbookParse`
kind `project-leads`, `projectLeadsWorkbook.ts`). An import **adds new projects and refreshes the
file's own fields** on ones it already has (matched by Project Id, companies replaced); **status,
who has it, note and history are staff's and an import never writes them**; projects missing from a
file stay. **The import is three steps like Import from SPS / Import Sales** (`LeadImportModal.tsx`, reusing
their `spsi-*` / `spsc-*` styles): Upload + file check → Review (`POST /import/preview` writes nothing: new /
changed / the same, contacts added / dropped, samples of what changes, a warning when the file looks **older**
than what's stored) → Results. **The latest import can be undone, once** (Results, or ⋯ → Undo last import;
`undoImport`, migration `0021`): every touched project is saved first in `project_lead_import_backups`
(only the latest import's are kept); undo puts refreshed projects and their companies back and removes the
ones the import added — unless staff already set a status / note / assignee on them, which stay. Staff set a status (New / Contacted / Samples sent / Onboarded / Not a fit — each change
kept in `history`, never trimmed), take or release a lead ("Take this lead" saves their name — my
default, not the Rep picker), and write a note. Each company has tel: / mailto: links and
**Create customer**, which opens Add customer pre-filled (`customerPrefillForCompany`, the Permits
contractor pop-up's route). API `src/routes/projectLeads.ts` at `/api/project-leads` (tested);
switches (`src/utils/projectLeadAccess.ts`, Users & Roles card "Multifamily Leads"): View, Edit, Import,
Export — **admin only to start**, an admin ticks the rest. **On a phone (<640px) Filters is a bottom sheet** (`FilterSheet.tsx`, design: the claude.ai artifact **Project Leads — all screen sizes**, https://claude.ai/artifact/8jKDapsQW5FiLFj3875VCi): the same fields as the desktop panel (**State is one multi-select dropdown on every screen size**, `StatePicker.tsx`, owner 2026-11-20 — its list opens inline under the field because the panel and the sheet both scroll and would clip a floating one), a live "Show N projects" button, page locked behind it, pinned to the screen. **Who a lead is with** is the first thing in the panel (a gold callout, owner 2026-11-20) and is enforced on the server: **taking** is for yourself, by anyone with Edit, only while nobody has it; **releasing** is the person it's with **or their superior** — the existing Visits rule (`canModifyVisit`: **Edit all**, or **Edit branch** over someone on your team), so no new switch (`canTakeLead` / `canReleaseLead` in `projectLeadAccess.ts`, tested; the assignee's user id is `assigned_to_id`, migration `0022`). Every lead the API sends carries `canTake` / `canRelease` for the caller, and every take and release is a line in its history. Not built: a rep dropdown for assigning,
a reminder when a lead goes quiet, the old projects' relevance
(the file goes back to 2012; the Updated filter narrows it).

## File storage: one store, Cloudinary → S3 (2026-11-08, on `feat/s3-file-storage`)

Every upload and delete goes through `src/services/fileStore.ts` (`getFileStore()`,
tested): `put(buffer, { key: 'folder/name', kind, overwrite })` → `{ url, id }`,
`remove(url | 's3:<key>' | public_id)` (never throws). `FILE_STORE` picks the backend —
unset/`cloudinary` = as before; `s3` = the bucket behind CloudFront (`FILES_BUCKET`,
`FILES_CDN_URL`, `AWS_*`; the aws-infra repo's **files** stack in account 533848567248,
us-east-2 — owner's call: in the dev environment, but retained, versioned and
termination-protected). Old Cloudinary URLs keep working and still delete through
Cloudinary, so keep the `CLOUDINARY_*` keys until nothing points there. Never call the
Cloudinary SDK or check for `cloudinary.com` elsewhere: "is this a file we stored" is
`src/utils/fileUrls.ts` (`isHostedFileUrl`; anything the server trusts uses
`isFilesCdnUrl` with the configured base — `isStoredPhotoUrl` does). Keys keep the
file's extension (`storageKey`, `src/utils/fileStoreRules.ts`) so `isPdfSource` still
works; fixed-name delivery files are put with `overwrite` (S3: `Cache-Control: no-cache`).
A download name is `?download=<name>` on a CDN URL (a CloudFront function sets
Content-Disposition; `downloadUrlFor`). Moving the existing files is
`scripts/migrate-cloudinary-to-s3.ts` (dry run → `--copy` → `--apply`, `--undo <run>`;
engine `src/services/cloudinaryToS3.ts`, tested on in-memory MongoDB): it copies each
file under the same folder/name, rewrites only fields whose file copied, backs every
old value up in `cloudinarytos3backups`, and skips a record edited mid-write. Run it on
a local copy first — the local `.env` is the live database. The login page's two
resized slabs are now `public/images/login/`.

## Postgres on AWS RDS: customers first (2026-11-08, on `feat/postgres-customers`)

MongoDB → **PostgreSQL on AWS RDS** (no Aurora), owner's calls; the server goes to
Lambda after. MongoDB stays the live database until AWS is tested — nothing writes to
both. Postgres is a copy: `scripts/pg-copy.ts` (reads MongoDB only; dry run,
`--write`, `--verify`, `--lock` at cutover). Customers are split into tables linked by
id (visits keyed by visit id with `customer_id`, likewise resources and contacts); the
tables, the time rules and what the first copy found are in `src/db/README.md`. A new
field on a customer, visit, resource, contact, schedule or the activity log needs its
column (`src/db/schema/`, then `npx drizzle-kit generate`) and its line in the copy
(`src/db/copy/`), or the copy silently leaves it behind.
## Email: Amazon SES first, Gmail as the backup (2026-11-08, on `feat/ses-email`)

Every email goes through `sendEmail` in `src/services/emailService.ts` (owner's call):
SES (`SES_FROM_EMAIL`, an address on the domain the aws-infra `email` stack verifies;
`SES_CONFIGURATION_SET`; the AWS_* key on Render) and, if SES isn't set up or refuses
or fails, the Gmail SMTP account (`SMTP_*`). Resend is gone. Both get the same
nodemailer message, so attachments and Reply-To behave alike; the result says `via`.
While SES is in its sandbox it refuses unverified recipients and Gmail sends them. A
new email goes through `sendEmail` — never its own transport. Tests: `emailSend.test.ts`.
Every email is sent as **Easy Surfaces** (owner, 2026-11-08; `SENDER_NAME` in
`src/utils/emailSender.ts` — callers add a word, `${SENDER_NAME} Check-In`), from
**noreply@easystones.com**, a Microsoft 365 shared mailbox. Until easystones.com's DNS
records are in, SES sends from a single verified address (aws-infra `email.verifiedAddress`)
and Outlook shows "via amazonses.com" with an "unverified sender" warning — tested
2026-11-08 — so Render's SES settings wait for the DNS.

## Forms: one template, everywhere

Every form (add/edit modals, Delivery, Visit, Lost Sale, imports, POD,
profile) follows [`FORM_TEMPLATE.md`](FORM_TEMPLATE.md), approved
2026-10-04. It covers sizes S/M/L and phone, field states, the required `*`,
no helper text, validation banner, saving lock, unsaved-changes check, edit
mode, and light/dark colors. It's built in `src/components/shared/form/`
(Add and Edit User, Add / Edit location, Add / Edit visit, Add / Edit customer, Add / Edit delivery, and the Selection Sheet are on it); move the others onto it one at a time and
re-check each by hand, since every form with a dropdown is subject to the
CustomSelect incident below. A form dropdown (FormPicker, FormSearchPicker,
RepPicker, LocationPicker, Users' LocationsPicker) floats inside the form body
and, when the body has no room for its list above or below the field (a
two-field S form), opens as the phone bottom sheet instead
(`useMenuPlacement` in `formFocus.ts`, 2026-11-01) — the list used to be cut
off by the body's scroll box.

## Phones: pop-ups, sheets and the iPhone keyboard (2026-11-04)

Check every phone-size pop-up, sheet or full-screen panel that has a text box
against these, on a real iPhone (the emulator has no keyboard):

- **Don't size or place it from `visualViewport`.** iOS reports its height and
  offset late while the keyboard slides and sometimes stale after it closes, so
  a sheet that follows them squeezes, jumps, and is left sitting too low. Pin
  it to the screen (`position: fixed; inset: 0`) and let the keyboard cover its
  bottom, as iOS's own sheets do; only the scrolling list's end padding follows
  the keyboard (a stale value there is just blank space). Reference:
  Dashboard → Find a customer (`CustomerSearch.tsx` / `.css`, `--dcs-kb`).
  FormModal still follows `visualViewport` (full-screen, top included) and
  works; don't copy that onto a sheet that leaves part of the page showing.
- **Cover the whole screen behind it.** Any strip of the page left uncovered
  (between the sheet and the keyboard, say) takes the drag and scrolls the page.
- **A drag outside the list moves nothing.** A non-passive `touchmove` on the
  pop-up calls `preventDefault` unless the finger is in the list and the list
  can still scroll that way; the list has `overscroll-behavior: contain`. Without
  it, scrolling the sheet scrolls the Dashboard behind, and with the keyboard up
  iOS pans the whole screen. Pointer-event drags (a sheet's handle) still work.
- **Lock the page** with `lockPage` / `unlockPage` (`components/shared/pageLock.ts`).
- **Focus without moving it**: `focus({ preventScroll: true })`, and don't
  slide the box in on open — iOS draws the caret where the box was when it got
  focus.
- **Text boxes are 16px** (or iOS zooms) and get `no-capitalize` when they
  shouldn't take the global capitalize (index.css), e.g. search boxes.
- **In the app, the web view itself must never scroll for the keyboard** (2026-11-24: forms lost their header and
  search sheets went blank when the keyboard opened in the React Native app). Every rule above assumes the page stays at
  offset 0 while the keyboard is up, because the site pins forms and sheets to the screen. A WKWebView left alone pans
  its scroll view (and adds a bottom inset) to clear the keyboard, taking everything pinned with it. The Capacitor app
  stopped that (`scrollEnabled: false`, its Keyboard plugin zeroing offset and inset); the React Native app does it with
  `keyboardSafeProps` in `mobile/src/host/webViewSettings.ts` (tested), used by `WebHost.tsx` — don't remove those props.
  FormModal's keyboard maths is `keyboardInset.ts` (tested): in the app the form is the screen minus the keyboard,
  whether or not the web view's own viewport also shrinks. **Never tried on a real iPhone** — check Add receipt's Category
  search, a visit's note and the sign-in-adjacent forms with the keyboard up.

## Incident: CustomSelect portal broke dropdowns inside modals (2026-08-13)

`CustomSelect`'s options popover was changed to `createPortal(…, document.body)`
so it would stop clipping inside a scrolling sidebar (`RoutePlannerTab`). That
fix was correct for the sidebar, but had an unintended side effect nobody
checked for: once the popover is a DOM sibling of `document.body`'s other
children instead of a descendant of the trigger's container, its stacking
order versus modals is decided purely by comparing `z-index` numbers — it no
longer inherits "on top of my modal" for free just by being nested inside it.

The popover's `z-index: 9999` had never had to beat a modal's `z-index`
before. `DeliveryModal`'s overlay was `10000`, so the modal silently painted
over the dropdown — the options were "open" in the DOM, but clicks landed on
the modal, not the option underneath it. Every `CustomSelect` inside every
modal was affected, not just the one that got reported.

Fix: `.custom-select-popover` z-index raised to `2147483647` (the app's max,
matching `.modal-overlay` in `index.css`) — see the comment on that rule in
`CustomSelect.css` before changing it.

**The general lesson, not just the specific number:** a change made to solve
one container's layout problem (clipping, overflow, positioning) needs to be
re-verified against every *other* container the same shared component
appears in, especially modals — not just the container where the bug you're
fixing was noticed.

## Incident: submitting a Daily Work Report wiped its own slabs/transfers (2026-08-28)

The Daily Work Report's Deliveries/Pick-ups slabs and transfer-line slabs are
meant to auto-update from the schedule (`deriveFromSystem` /
`applyDerived` in `src/routes/dailyReports.ts`) until a person hand-corrects
one — `capacity: null` means "nobody's counted it yet," and a submitted
report is never re-derived again, since it's the permanent record of what was
true when it was signed off.

A fix for a *different* bug (slabs freezing permanently the first time
someone edited an unrelated field, because autosave PUT the whole report
verbatim) added stripping in the frontend: an untouched derived figure got
blanked back to `null`/removed before every save, so it would keep
re-deriving instead of freezing. That stripping ran on *every* save,
including the one `submitDay` fires immediately before locking the day.
`/submit` never re-derives — it just flips `status` on whatever the last PUT
stored — so the strip-for-drafts logic permanently wiped Deliveries/Pick-ups
slabs and transfer lines off of every report submitted while that code was
live, the instant it was signed off. Several already-submitted Seattle
reports had to be reconstructed from the underlying `Delivery` records by
hand.

**The general lesson:** a transform meant to keep a *draft* editable
(“don't persist this until a human confirms it”) is a different rule from
what a *final, frozen* save needs (“persist exactly what's on screen, because
nothing will ever fill this in again”). Before reusing one save path for both
“autosave” and “finalize,” check whether anything downstream of finalize ever
gets a second chance to fix what was sent — if not, finalize needs the real
values, not the draft's placeholder-stripped ones. The first fix sent the
page's figures verbatim for the save before Submit; since 2026-10-05 `POST
/:date/submit` instead re-derives (`applyDerived`, like the 11:59
auto-submit) before locking, so a sheet left open all day still signs off
the current check-ins and tickets, and every save is a draft save. That is
only safe because `GET /:date` also returns `handSet` (`handSetFigures`):
the slab figures a person saved on an earlier visit, which the sheet seeds
its touched sets from on load. Without it a correction looked untouched after
a reload and the next save (the one before Submit included) blanked it. See
`buildSaveBody`/`buildDraftPayload` in
`src/features/dailyReport/savePayload.ts` and their tests, the page's
load/autosave/submit hook `useDaySheet.ts` (its tests pin the flush on a
day/branch/view change and unmount, Submit stopping on a failed save, and a
late answer ignored), and
`applyDerived`'s tests in `src/routes/dailyReports.test.ts` (including
"at submit") for the merge contract those payloads have to be correct
against.

## Automated tests are narrow — most verification is still manual

`npm test` runs Vitest (`vite.config.ts`'s `test` block, `src/**/*.test.{js,ts}`).
As of 2026-08-28 that covers the pure, no-DOM business logic in
`src/utils/routePlan.ts` and `src/features/routePlanner/helpers.ts`
(great-circle distance, point-in-polygon, stop ordering/scheduling math,
recency bucketing, small formatting/localStorage helpers), plus the Daily
Work Report's derive/save-payload rules (`src/routes/dailyReports.ts`'s
`applyDerived`, `src/features/dailyReport/savePayload.ts`) added
after the incident above, and its payment methods and totals
(`src/utils/dailyReportPayments.ts`: ACH, Cash, Credit Card, Check; reports
saved before ACH read it as unsaid), its transfer lines
(`src/utils/transferDirection.ts`: one line per transfer with its one
Transfer # — a ticket line per ticket — so the count the month view, its
PDF and the CSV total is the number of lines, never typed; a hand-added
line's direction comes from its route (ending at the report's branch is
Incoming); `transferLineKey`, the per-transfer key a typed slab figure is
kept against, and how a draft saved per route carries over; and the notes
for a repeated transfer number, a route that skips the branch or repeats a
ticket line; the routes, in `src/routes/dailyReportManualTransfers.test.ts`), and the customer list's rules
(`src/utils/customerList.ts`: status labels, the ⚠ data-quality checks and
the "Incomplete" query that must match them, saved views, A–Z, role-scoped
filter options), the shared pagination sizes/range math
(`src/components/shared/paginationConfig.ts`), and the location-filter rules
every screen's location filter shares (`src/utils/locationFilter.ts`: home
location, which branch a filter opens on, remembered picks, and the server's
home-location validation), and who can be picked as a sales rep (`src/utils/salesReps.ts`: the role
rule, branches, deactivated and already-saved reps), and Add User's rules (`src/utils/userForm.ts`:
username suggestion and format, required fields, temporary passwords, the
Locations/home rule, role summaries), and the Selection Sheet's slab-tag
scanner (`src/utils/stoneLabel.ts`: reading lot/slab/size/material out of OCR
text, rejecting wrong-rotation garbage, and when a lot may be matched to
stock or name the material; `src/utils/tagLine.ts`: what one printed tag line
says, how the tags in one photo combine — lot copies cross-checked, one row
per lot with its slabs together — and which sheet rows they fill;
`src/utils/tagPhoto.ts`: a photo's tilt, the printed line in a strip cut
beside a barcode, and the levelling score). The scan itself
(`src/features/checkin/selectionSheet/readTagPhoto.ts`: barcodes with zxing-wasm, then each
tag's line with Tesseract) is checked by hand on real tag photos — and Add / Edit location's rules (`src/utils/locationForm.ts`:
required fields and formats, unique short name/code, which locations can be
an RDC, the record ↔ form conversion the API also runs, what non-managers
may read, and the selection-sheet letterhead with its Kent fallback), and
Add / Edit visit's rules (`src/utils/visitForm.ts`: the visit types and
their stored values, which fields each type uses, required fields, the
change count, and the "Last changed by" note), and the Selection Sheet's
rules (`src/utils/selectionSheet.ts`: rows, the change count behind the
unsaved-changes check, the save body with its stale-save
`expectedUpdatedAt`, the escaped print page,
price per SF in cents and when it prints, internal vs printed notes, and
what the server accepts and when it re-emails the rep) plus its save/email
routes (`src/routes/checkIn.test.ts`, in-memory MongoDB, including which
Check In switch each route needs), and the Check In permissions
(`src/utils/checkInAccess.ts`: the sections, the Users & Roles card built
from them, what a check-in save needs, the migration) and Lost Sales access
(`src/utils/lostSaleAccess.ts`), and the email's
contents (`src/services/emailService.test.ts`),
and Add / Edit customer's rules (`src/utils/customerForm.ts`: stored option
values, new-customer defaults, record ↔ form mapping, required fields, the
email/marketing-email sync, the change count, and what a business-card scan
fills in), and the Delivery form's packing-list reader
(`src/utils/packingListPdf.ts`: reading packing list #, Bill To / Ship To,
the order row and the slab count out of a StoneProfits packing list PDF, and
which empty form fields an upload fills — Sales Orders, Pick Tickets and
Invoices read the same way), and Add / Edit delivery's rules
(`src/utils/deliveryForm.ts`: which fields each delivery type uses, Pending
vs. a required date, the driver list with each truck's load and the full
ones greyed out, a 3rd-party truck's optional carrier / BOL / agreed price,
transfer checks, the change count, and the save body), and the customer
write rules (`src/utils/customerRecord.ts`: what a create/edit may write,
defaults, the placeholder email, protected fields) and dropdown rules
(`src/utils/customerOptions.ts`: name, address parts, sort, search), and
the Check-In Log's branch clock (`src/utils/checkInClock.ts`: which day and
month a check-in belongs to on its own branch's clock, the per-zone query the
list's month filter and counts use, and the date/time/"Today" shown and
exported), and the Check-In Log's exports (`src/utils/checkInExport.ts`: the
Excel rows, the PDF's filter line, link and row cap; `src/utils/checkInLogPdf.ts`:
that the PDF builds, pages, and survives characters its font lacks), and the
3rd-Party Freight screen's rules (`src/features/freight/freightView.ts`: its tabs and
counts, charges grouped by carrier, what a selection offers — Approve,
Approve & pay, Mark paid — and why not, payment wording and the Excel rows;
the page itself has a render smoke test, `freight.test.tsx`),
and the Delivery Schedule's column order per branch
(`src/utils/deliveryColumns.ts`: the default — our drivers A–Z, 3rd-party
trucks, Will Call — a branch's saved order, where a new driver lands; its
routes in `src/routes/deliveryColumns.test.ts`: the Arrange Driver Columns
permission, own locations only), and its stop
numbers (`src/utils/stopGrouping.ts`'s `compactStopNumbers`: every driver's
run saved as 1, 2, 3… with no gaps, which the board, the Edit delivery form
and the driver's phone all show; the routes that keep it so after a delete,
cancel, move, edit or reorder, and the startup pass, in
`src/routes/deliveryStops.test.ts`), the card's edge colour by ticket kind
(`ticketAccentFor` in `src/utils/deliveryTypes.ts`), and the delivery write
rules (`src/routes/deliveryAccess.test.ts`: a view-only login can't write, a
driver writes only an ePOD, a packing-list upload can't take another branch's
ticket id, reorders ignore tickets the board doesn't show, and a ticket with
no branch reaches every open branch room, and the ePOD save that writes the
ePOD and nothing else), and staff sign-in
(`src/services/staffSession.test.ts`: the setup token failing every ordinary
check, temporary-password expiry, session versions;
`src/routes/userOnboarding.test.ts`, in-memory MongoDB: a temporary password
→ setup session → own password → signed in, invite links once and racing,
change-password and admin resets ending older sessions — its `signIn` and
`authenticate` are stand-ins for server.ts's, keep them in step).
Accounting's server rules and API have their own tests in
`src/accounting/*.test.js` (an in-memory MongoDB replica set, transactions
included). Cart & Holds do too: `src/holds/*.test.js` (expiry and totals
rules, the one-hold-per-slab lock, every edit, the expiry job, the customer
letter PDF and what its Hide boxes leave out — `holdLetter.js`), and
the Holds screens' rules in `src/utils/holdView.ts` (tabs, expiry wording,
which buttons each permission shows, the price editor, Extend's picks, cart
slabs offered to a hold, history wording, the Edit form's patch).
Permits do too: `src/permits/*.test.js` (every source's lead types and the
contract each source keeps, exact copying of each source's fields, every
reader's stop/short-answer rules against fake servers, the morning pull, both
counties' report checks, the WA contractor registry, the API and its county
filter with an in-memory MongoDB, and the list's PDF) and the screen's rules
in `src/utils/permitView.ts` (the county tree, the place filter, registry
phones, and the PDF's rows, heading and link).
Dashboard → Follow-ups' rules are covered (`src/utils/followUpList.ts`: due day,
range, status, counts, order, headings, words, and what a tick / reopen /
snooze / note writes), with its PATCH route in `src/routes/visits.test.js` and
a render smoke test in `src/features/dashboard/dashboard.test.tsx`.
The calendar's date rules are covered too
(`src/components/shared/calendar/calendarDates.test.ts`: parsing real days,
shifting with the 31st clamped, the Monday-first grid, week bounds, limits,
keyboard moves, the scheduler's date-time helpers); its rendering was checked by
hand in a browser.
Nothing else in the app has test coverage — no
rendered components, no other routes, no other server.ts endpoints.

That means passing `npm test` only proves the math didn't regress; it says
nothing about whether a screen actually renders or behaves correctly.
Verification for everything else is still running the app (`npm run dev` /
`npm start`) and exercising the actual screen by hand, or, when real login
credentials aren't available in the current environment, reproducing the
specific DOM/CSS mechanism in isolation (see how the CustomSelect fix above
was verified). Flag this gap to the user if a change is high-risk enough to
want real regression coverage — don't assume "tests pass" or "it builds"
means the feature works, especially for anything touching a React component,
a page, or the map/Google Maps integration.

When adding a new pure/testable function elsewhere in the app, consider
adding it to this same narrow layer (a `<module>.test.js` beside the module)
rather than leaving it untested by default now that the harness exists.

## Inventory stock imports

`src/services/inventoryStockImport.ts` publishes stock in one MongoDB
transaction. Keep its shared publication state, backup and replacement writes
in the same transaction; never restore insert-then-delete-by-timestamp cleanup.
The existing `InventoryItems` collection stays the read surface for inventory,
holds and purchasing. Previous records are archived for seven days; import
metadata remains. Transactions require a replica set.

The ordered inventory correction and TypeScript migration plan, including
identified UX changes, is in `INVENTORY_MODULE_PLAN.md`.

## Voice assistant: log a visit by talking (2026-11-28, on `feat/voice-assistant-phase0`)

Plan, architecture, ownership and open decisions: `docs/VOICE_ASSISTANT_PLAN.md`; the shared contract (types, switches, limits, routes, the
Speech plugin) is `src/utils/assistantContract.ts` — change it first, additively. Design: claude.ai artifact **Voice Assistant — Log a Visit**
(https://claude.ai/artifact/JLgHcE1NCdLBCJfj9cbZ8i). Owner's calls (2026-11-27): a round mic above the + (Dashboard, Customers; the Planner is the
Dashboard's Calendar tab), admins / directors / managers first, **no transcripts stored** (counts and cost only), visits marked "logged by voice".
**Shape:** the iPhone recognizes speech on the phone (`mobile/src/speech/`, bridge plugin `Speech`; chunks joined by `addResult` — iOS starts a new
chunk after every pause and a closing report can be empty, which twice wiped the text in the speech test); the website sends **text** to
`POST /api/assistant/turn` (`src/routes/assistant.ts`, stateless: the draft travels with each turn); Claude Haiku **only extracts** fields
(`assistantVisit.ts` schema / prompt / `cleanSpokenVisit` / `mergeSpokenVisit`; `visitExtract.ts`: 8 s timeout, one retry, a breaker after 3 failures,
no tools, instruction block cached); **code decides** the next question (`nextQuestion`) and the customer (`src/utils/soundAlike.ts` ranks the shared
customer list by sound — only the person's tap picks one); the visit is saved by the **one existing path** (`handleSaveVisit`, its `_id`, the location
reading, now with `byVoice: true`). Screens: `src/features/voiceAssistant/` (pure state machine `assistantMachine.ts`, `VoiceAssistantButton`,
`AssistantSheet`, `useAssistant`, `speechDriver.ts` over B's `speechPlugin.ts`); the button shows only with `use_voice_assistant`, an add-visit right and a
phone whose app build has the Speech plugin, so **a browser and build 13–16 show nothing**. Failure ladder: no plugin → hidden; nothing heard → retry;
Claude down / limit → the Add visit form opens with the words in Notes; no customer match → search, then Add customer.
**Data (migration `0042_voice_assistant`, Postgres only):** `voice_words` (the admins' list: heard → meant, seeded once from `voiceWordsSeed.ts` into an EMPTY
table), `assistant_usage` (user + day → turns, failures, tokens, cost — never text), `visits.by_voice`. **`visits.by_voice` is in the visit schema, so run
`npm run pg:migrate -- --apply` on Render BEFORE this reaches main** or every visit read and write fails. Switches (Users & Roles → Voice assistant):
`use_voice_assistant` (admin; director and manager given once) and `manage_voice_words` (admin). Limits: 10 turns a minute and 40 a day per person
(Postgres rate-limit store), body 2,000 characters, 503 without `ANTHROPIC_API_KEY`. The transcript and draft are never stored or logged; each turn
writes one structured log line and one usage row. Admin → **Voice Assistant** (`src/features/voiceWords/`): Words (heard → meant, hide, paste a list),
Usage (month), Speech test (the old Voice Test, `easysurfaces://speech-test` still works). **Never run on a real iPhone or in a real browser** —
check: the keyboard with the sheet open, the button above the +, joining speech across a pause, Undo after saving, noisy rooms, 100 hints on-device,
the 20 s / 60 s auto-stop. **Spoken comparison (2026-11-28):** `scripts/voice-audio-test.ts` scores the same 28 invented sentences (`scripts/voiceTestCases.ts`, shared with `voice-extract-test.ts`) from voice-memo recordings through route A (a recognizer's words → Haiku; `--apple` uses `scripts/apple-transcribe.swift` on the Mac, or `--transcripts`) and route B (the audio straight to Gemini, `GEMINI_API_KEY` + `--gemini-model`); not run with a real Gemini key or real recordings yet, and the Apple reader crashed in the sandbox until macOS grants Speech Recognition once. Not built: manager heads-up, calls and resources by voice, learning from reps' fixes, cloud speech with vocabulary, spoken
commands, the canvas's "On site · 0.1 mi" line on the confirm card (the server computes it after the save).
