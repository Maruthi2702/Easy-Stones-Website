# Easy Stones Website

Live app with real users (sales/delivery/admin staff). Regressions in shared
components silently break screens far from the one being worked on — this
file exists to stop that class of bug from recurring.

## Before adding, changing or removing anything: follow `RULES_INDEX.md`

[`RULES_INDEX.md`](RULES_INDEX.md) maps every module to its section below and the shared
piece it must reuse. For any add / change / remove: find the area there, read its section,
reuse the shared piece, grep every user before removing something, and update the rule's
section (and the index) in the same commit when a rule or module changes. In the answer,
name the rules checked and what could not be verified. A new module gets a section here and
a row there.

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
(2026-10-10): `isSalesRep` — a role holding the **Sales rep** switch (`is_sales_rep`, Users & Roles → Sales rep;
2026-12-18, it was a list of four role names; start-up gave it once to sales_rep, manager, director and admin), never the
shared `admin` login. A staff record says so with a flag (`isSalesRep`, what `/api/salesreps` sends, like `isDeliveryDriver`) or
the role's `permissions` (the server's own lists, attached by `services/rolePermissions.ts`); **a new server staff list that
asks `isSalesRep` must carry one of them**, or nobody counts. The customer rep picker and Customer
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

## Dashboard (Sales → Dashboard: Visits · Resources · Follow-ups · Calendar)

**Rules by tab: [`docs/DASHBOARD_RULES.md`](docs/DASHBOARD_RULES.md).** **The history, dates, owner quotes and
migration notes behind every rule: [`docs/DASHBOARD_HISTORY.md`](docs/DASHBOARD_HISTORY.md)** (the former text of
the Team view, Follow-ups, Dashboard: one header, Where a visit was logged, Sales goals, Visit schedule and
Comments on a visit sections, unchanged). Read the rules file before touching the Dashboard; a rule that changes is
edited there in the same commit. Scheduling, Sales Planner on a phone, Saving a visit, Visit types, Moda counts and
Resources stay as their own sections below.

What must never be broken (details in the rules file):
- **One header, one +, one search box, one time range** for every tab; what is filtered shows only inside Filters.
- **Whose work you see goes by the rep's branch, never the customer's** (`src/utils/teamScope.ts`,
  `dashboardPeople.ts`, the People filter). A new screen that shows or edits visits or calendars uses them.
- **Every new visit and resource carries one location reading** (`useLocationReading`, `loggedFrom`); the server
  works the mark out. A reading leaves the server only through `POST /api/visit-locations`, for people holding
  `see_visit_locations`.
- **Follow-ups**: every rule is `followUpList.ts`; by due date only; every snooze / tick / reopen kept in
  `followUpHistory`, never trimmed; counts follow what the list holds under its Status / Due.
- **Sales goals: the server decides who sees what** (a rep gets only their own row); a month with no goal is `null`
  and reads "No goal"; a rep's sales come from the uploaded SPS report, never from who owns the customer today.
- **Visit schedule**: every rule is `visitCadence.ts`; only in-person visits count; the customer's branch decides.
- **Comments are a named thread** (`visitComments.ts`), posted through their own endpoints, never with Save changes.
- **Read visit / resource types and families from the database** (`useVisitTypes()`, `useResourceTypes()`,
  `useResourceFamilies()`); never name one in code. Every write that changes a customer's resources recounts Moda.
- Postgres tables behind this (`sales_goals`, `rep_sales_monthly`, `visit_cadence_*`, `visit_comments`,
  `visits.logged_from`) came with migrations applied on Render before the push; the Lambdas must be redeployed after
  server changes. **No reminder email or push is sent until the owner says** (visit-due reminders included).

Where things are: screens `src/features/dashboard/` (`visits/`, `resources/`, `followUps/`, `calendar/`, `goals/`,
`visitsDue/`, `components/`), `src/features/location/`, `src/components/shared/visitComments/`; rules
`dashboardFocus.ts`, `dashboardPeople.ts`, `repBreakdown.ts`, `dashboardMatch.ts`, `teamScope.ts`, `followUpList.ts`,
`visitCadence.ts`, `salesGoals.ts`, `repSales.ts`, `visitLocation.ts`, `visitComments.ts`; routes
`src/routes/visits.ts`, `visitComments.ts`, `visitLocations.ts`, `visitCadence.ts`, `/api/dashboard/*`,
`/api/sales-goals`, `/api/schedule`.

**Not verified anywhere:** Goals, Import sales, Visits due, Where logged marks, the comment thread on the profile's
Visits tab and the Customer finder have not been opened in the real app with real logins or on a real phone; say so
when reporting a change here. The code also has a **Leads** dashboard tab that no section documents.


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
block of its rules in `src/features/salesPlanner/SalesPlanner.css` ("Sales Planner on a phone"; moved out of SalesPage.css 2026-12-22, imported right after it);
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

## Deliveries: one live ticket per number (2026-12-21, on `feat/one-live-delivery-per-number`)

Rules by screen: `docs/DELIVERIES_RULES.md` → *One live ticket per number*; the rule itself is `src/utils/deliveryNumber.ts`. A delivery / will call / return's SO # and a transfer's Transfer # are on the schedule **once**
(transfers company-wide; jobsite and will call share a space; **a return has its own, so it may reuse its order's number** (owner, 2026-12-21), once; cancelled doesn't count; a typed `-1` / `/2` suffix makes a different number, so half deliveries work). It is checked before every write that takes a number
(`src/services/deliveryNumberCheck.ts`), as you type on both forms (no "save anyway"), and by a partial unique index (`0058`) that turns a race into the same 409. **Deploy order matters:** run `scripts/delivery-duplicates.ts`
(dry run, then `--apply`) on live, **then** `npm run pg:migrate -- --apply` for `0058` before the push, then redeploy the Lambdas — the index can't be built while duplicates exist. **Dry run on live 2026-12-21:** 51 numbers shared, 0 cancellable; the owner chose to **leave the old ones** — `0058` marks them `number_legacy` (all but the newest of a group) and the indexes skip those, so new duplicates are blocked from the day it applies. The script works before `0058` (a dry run reads without the new columns; `--apply` adds them empty first). **Not verified:** none of it has been opened in the real
app with real logins, and the migration has never run on live data.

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

## A role's name decides nothing (2026-12-18)

No code compares a role to a name (`role === 'admin'`, `['admin', 'director'].includes(role)`): access is a switch on the role,
so a role can be renamed or made up ("Head of Sales") without anything silently breaking. **A new screen or route asks for a
switch** (`has(user, KEY)` / `can(user, key)` / the module's `…Access.ts`), and a switch that a named role used to have for free is
handed to that role once in `NEW_PERMISSION_GRANTS` (`src/services/startupSeeds.ts`, recorded in `seededPermissions`) — never read by
name at run time. `src/utils/noRoleNames.test.ts` fails on a new comparison; the two it leaves alone (the seed and the old Admin
page's badge colours) are named in its header. Done: Credit Card Receipts approvals,
Delivery (its screen was already by switch; `role` is now `mode`), who counts as a sales rep, Lost Sales, product prices, Crossover Sheet, Voice Assistant, the
four side-nav pages, the Route Planner's scope and default reps, team access, check-in QR address, sign-in routing. Replacements are
listed in `docs/USERS_ROLES_RULES.md` → Rules that never change. **Still by name, on purpose until decided:** the shared login found by
the username `admin` (`isSharedAdmin`, `SERVICE_ACCOUNT_USERNAMES`, the `username !== 'admin'` filters).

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
`src/features/users/`, Side Nav Order included). **Since the 2026-12-25 redesign (owner approved the mockup; not merged), Users and Roles
are built from the Customers list's own pieces** (`.cl` styles, `FilterDropdown`, `Pagination`, the drawer), with filters and ⋯ in
`components/HeaderMenu.tsx` (a panel on desktop and tablet, the Customers bottom sheet on a phone): a change to the Customers list
changes them too, so check both (`docs/USERS_ROLES_RULES.md` → Users). Users also opens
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
**Reports to (2026-12-22):** Edit user has a **Reports to** field (`users.reports_to_id`) naming who a person's Weekly Report goes to. **Since 2026-12-23 it also decides who is in a manager's "My people"** (see *Who sees whom* below).

## Who sees whom: access levels, Reports to, the org chart (2026-12-23, on `claude/project-thread-gmxdul`; PR open, NOT merged)

Design and the owner's calls: claude.ai Doc **Who sees whom: one rule for the whole app** (https://claude.ai/artifact/6Stcvjbx6sz5YesCayZQRC, the
mixed model chosen 2026-12-23). Rules by screen: `docs/USERS_ROLES_RULES.md` → *Who sees whom*. **Built, waiting on sign-off; nothing here has been merged, applied
to the live database or opened in the real app with real logins.**

- **One list of levels per people feature** (`src/utils/accessLevels.ts`, `FEATURES`): **own · my people · my locations · everyone**, held by a role as the switches it
  always had (View branch = my locations, View all = everyone…) plus one new key per feature for **My people** (`view_people_visits`, `edit_people_visits`,
  `delete_people_visits`, `view_people_calendar`, `view_people_goals`, `view_people_locations`, `locate_people_on_request`, `send_people_notifications`). A role holds its
  level's key and every lower key (`keysFor`), so code still checking a lower key keeps working; the level is the highest held (`levelOf`). **No migration or
  grant gives anyone a My people key**: an admin picks it. The Users page reads who counts as a manager from the same list (`usesMyPeople`).
- **Every "whose work" rule asks `scopeOf(viewer, '<feature id>', staff)`** (`src/utils/teamScope.ts`; `reachOf` once per request, `teamAt(reach, level)`), on the server
  and in the screens, so they can't disagree. A new people feature goes in `FEATURES` with its keys; the Roles card shows its picker and `accessLevels.test.ts` fails if a key
  has no switch. **`accessGuard.test.ts` fails when a file works out a team another way**, names a feature that isn't listed, or reads the frozen old rules (`accessLegacy.ts`).
  Place screens (Daily Report, Payments, Deliveries, Check-In Log, Team Files, Holds) are **not** here: they go by the record's branch against the person's Locations.
- **My people = you and everyone below you in Reports to, any number of levels down** (`src/utils/orgChart.ts`: `peopleBelow`, `chainAbove`, `effectiveManagerOf`, `loopIds`,
  `buildOrgTree`). A deactivated manager is walked through, so their people count as below that manager's own manager. **Reports to is checked on the server and in the
  form by the same function** (`reportsToProblem`: not themselves, someone on the list, **active**, **no loop**); every change is kept in `reports_to_log` (migration
  `drizzle/0065_reports_to_log.sql`, Postgres only, append-only, `src/db/reportsToLog/`), written after the save (a failure to log never undoes it), read by
  `GET /api/admin/users/:id/reports-to-log` (needs the Users area). **Home location now counts as one of a person's locations** for "my locations" (home + assigned; `reachLocations`).
- **The skip-a-level rule is built and OFF**: `SKIP_RULE_ON = false` in `teamScope.ts`. When on, someone whose Reports to works at none of their locations is hidden from
  viewers who see them only through My locations (everyone above them in Reports to still sees them). It stays off until the owner signs it off, because filling in Reports
  to for the Weekly Report (a regional manager → the sales director on All locations) would otherwise hide people at once. **Turning it on is that one line and a deploy**;
  `scripts/access-levels-check.ts` (read-only, run where the database is reachable) prints who it would hide from whom, who would see anyone different from before, and who
  needs a Reports to. `accessParity.test.ts` proves, on thousands of generated companies, that today's switches reach exactly the people the old rules did, except for the two
  named differences (home location counts; the skip rule).
- **Screens** (`src/features/users/`): Users has a **Reports to** column, warning chips (*has a deactivated manager · on a Reports to loop · need a Reports to · skip their
  branch manager*, `peopleFlags.ts` over `accessFlags`) and a **People | Org chart** switch (`orgChart/OrgChartView.tsx`, rows in `orgChartRows.ts`); Roles & Permissions has a
  **Whose work they see** panel and a **Duplicate role** button (POST `/api/admin/roles` takes `permissions` and `manageableRoles`; the copy is never a system role and nobody is
  moved to it); Edit user has the Reports to checks, the skip note and the change history. **The Edit user note and the Users chip use different tests on purpose**: the note
  says whether the structure skips a branch (any branch person reporting to an All-locations manager), the chip only counts it where someone at that location would actually lose sight of them.
- **Left on their own rule, on purpose (a later phase)**: card receipts (seeing, reminders), Weekly Report reading, the Users page's team access
  (`manage_team_users` / `manageableRoles`) and the Route Planner (`routePlannerScope.ts`) still decide whose work you see their own way. `accessGuard.test.ts` names only the first two
  (it catches calls to `teammatesOf` / `teamOfRequest`, which the other two don't make), so **nothing stops the Users team access and the Route Planner from drifting** until they move. **Room left for a per-role limit on the $150 second approval** (today the constant in `src/utils/receiptApproval.ts`): it belongs on the role like a level
  (a feature in `accessLevels.ts` or a number on the role), not a new constant elsewhere. Not built.
- **Go-live (none done):** merge only when the owner says (AUTO_DEPLOY is on: a merge deploys to AWS at once); apply `0065` after that deploy with
  `LAMBDA_ENV=prod node scripts/lambda-seeds.ts --migrations apply` (the jobs function applies only what its own bundle holds; until then saving a Reports to change still works and only logs a
  warning, and Edit user's history stays hidden: its read fails quietly); run `scripts/access-levels-check.ts` on live and read "changed" (must be empty) before anyone is moved to My people.
  **Not verified:** never opened in the real app with real logins or on a real phone (checked in Chromium on a scratch Postgres with an invented company: desktop, 390px, light and dark);
  the skip rule has never run on the real staff list; a role at My people has not been tried against the real dashboard, calendars, Team Location or Locate now data.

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
  On AWS the `permits-tick` job (every 10 minutes) starts at most `PERMIT_STARTS_PER_TICK` (4) source pulls per tick, so the
  morning's ~30 are spread over about 70 minutes instead of throttling the jobs function's cap of 6 (2026-12-20); a manual
  Refresh still hands over every source at once (queued, not lost).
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
by the **locations assigned in Users & Roles** (not role name): all-location ('*')
logins (start-up gives every administrator '*') see every rep; anyone else sees the reps working at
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
**Moving a visit to another customer (2026-12-22)**: Edit visit's Customer field is live (a rep picked the wrong customer). The form
PUTs to the customer the visit is on and names the new one as `moveToCustomerId`, so the move and the edits are one transaction
(`editVisit`'s `moveTo`, Postgres only — MongoDB answers 400). The visit keeps its id, so its comments, photos, follow-up history and
the rep's calendar entry (`schedules.customer_id`) go with it; it lands last on the new customer, whose contact name it takes. Who may is
the edit rule (by the rep who logged it, never the customer). **A resource's placement visit can't move** (409): it is the other half
of that resource. Its "Where logged" mark isn't recomputed (written once). Both customers are told through the socket. Not opened in a
real browser with real logins.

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
(everything except routes not on the list, and the online list `/api/admin/users/presence`; `forwardSpec(4)` in `src/lambda/modules.ts`)
to API Gateway `https://qqfepwjewe.execute-api.us-east-2.amazonaws.com`. Render keeps the site, the start-up seeds and
any request over 5 MB (big files go browser → S3 instead since 2026-12-19: `STAGED_UPLOADS=on`, `files.stagedUploads` in aws-infra; not yet tried by a signed-in browser). **Live updates and presence are on the WebSocket API since 2026-12-19** (`REALTIME_MODE=websocket` in the
Lambda secret, and on Render once the owner sets it; Render's Socket.IO then carries nothing; undo = `both` in both places and
redeploy the Lambdas), and a timer named in `RENDER_JOBS_OFF` runs on AWS only (see "Moving a timer" below).
**A push to `main` only deploys Render. The Lambdas keep running the code last uploaded**, so after any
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
2b. `LAMBDA_ENV=prod node scripts/lambda-seeds.ts` (2026-12-20) — what Render's start-up does (`runStartupSeeds()`): gives the standard roles a
   new feature's permissions (`NEW_PERMISSION_GRANTS`) and fills empty seed tables. Run it **after step 2** (the jobs function must hold the new
   code) whenever the deploy adds a permission grant or a migration. Default mode checks migrations and refuses to seed while any are pending;
   `--migrations apply` runs them first (what `npm run pg:migrate -- --apply` does on Render). Safe to repeat; exit 1 on failure. Until Render is
   gone its own start-up still does this too. Ran clean on prod 2026-12-20: migrations up to date, 0 seed changes.
3. Check the AWS side: CloudWatch `AWS/Lambda` errors / throttles per `easy-surfaces-prod-api-<module>` and API
   Gateway 5xx (ApiId `qqfepwjewe`), as after any cutover.

**GitHub can do steps 0–2b and the site for you (2026-12-21, `.github/workflows/deploy-aws.yml`, setup in `docs/AUTO_DEPLOY.md`):** on a push to `main` it runs `lambda:verify`, `lambda-deploy.ts --all`, `lambda-seeds.ts` (check mode) and `site:release` for that commit, one deploy at a time — **only once the repository variable `AUTO_DEPLOY` is `on`**; *Run workflow* deploys on demand. It signs in with an access key for a deploy-only IAM user (the organisation's policy blocks GitHub's OIDC provider) or, if `AWS_DEPLOY_ROLE_ARN` is set, a role. It applies no migration and does no CDK deploy. Never run against prod yet.

**Cold start (2026-12-21):** the API and jobs bundles load xlsx, pdf-lib, the Anthropic SDK, nodemailer, Cloudinary and
Socket.IO on first use (`scripts/lambdaLazy.ts`, `src/lambda/lazyPackage.ts`) and don't name their source maps, so a stack
trace in CloudWatch points into `index.mjs`: read it back with `node scripts/lambda-stack.ts`. **Never call into one of those
six packages while a module loads** (a top-level `new Anthropic()`, `rgb()`, `cloudinary.config()`): make it on first use
(`src/utils/pdfColour.ts` for PDF colours); `lambda-bundle.test.ts` fails otherwise. `node scripts/lambda-coldstart.ts` times
a build locally; the real figure is the `t = "init"` log line (src/lambda/README.md, "A smaller cold start").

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

**The site (front end) is its own deploy (2026-12-20).** `app.easystones.com` is S3 + CloudFront (aws-infra front-door stack,
`distribution E2P95ZJBAR0I6Q`), and **a push to `main` does not update it** — only `npm run site:release` does: it builds a clean
copy of `origin/main` (or `--ref`), with the live settings (`src/utils/siteRelease.ts`: socket path `/ws`, the files address, maps
key and map id from your local `.env`, never `VITE_API_URL`), refuses a build that names a local server, uploads (new files first,
`index.html` last, nothing to invalidate) and asks the live address six questions plus "is this the build I uploaded".
`--dry-run` builds and checks only; roll back by running it with an older `--ref`. A front-end change to `src/**` screens needs it
(Render still serves the old address from its own build until it is retired); needs AWS credentials. Never run against the live
bucket with a build that wasn't through this script.

**Render's old address (2026-12-21).** `RENDER_REDIRECT_TO=https://app.easystones.com` on Render (unset = as before) makes
`easystones.onrender.com` a signpost: GET / HEAD 301 to the same path there, other methods 410, only `/api/health` and Apple's
app-link file still answered (`src/server/renderRedirect.ts`, tested; mounted before CORS and the forwarder). Turn it on only as
`docs/RENDER_RETIREMENT.md` step 5 says. iPhone builds 23 and older load the Render host in the app and can't follow it.

**Moving a timer from Render to AWS (2026-12-19, on `feat/render-jobs-off`).** Every Render timer has a job in `src/jobs/registry.ts`
and a paused EventBridge schedule. To move one: (1) enable its schedule in aws-infra (`api.workers.enabledSchedules`, deploy the api
stack, check the aliases); (2) let both run if the job is safe from two places (hold expiry is — `src/holds/expiry.ts`; the Daily
Report auto-submit and every reminder are **not**, so for those do 1 and 3 in the same window); (3) set `RENDER_JOBS_OFF=<job>,…` on
Render (`src/jobs/renderJobs.ts`, tested: a name that is not a job is warned about and ignored, so a typo never switches one off).
`JOBS=off` still stops them all (local). **A timer that keeps "already done" in memory can't move** (a Lambda forgets it at every cold start): the follow-up push's "sent today" is a `visit_reminder_stamps` row (kind `follow_up`, migration `0056`, claimed before the push), so it is safe from two places; a new job that sends something must claim in the database the same way. **A job off on Render with its schedule paused is run by nobody** — check
`job_leases.last_note` or the jobs Lambda's log after the change. Hold expiry's note is its counts (`{"noted":n,"released":n}`),
`skipped` when it did nothing.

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

## Credit Card Receipts (Sales → Credit Card Receipts, Admin → Receipt Categories)

**Rules by tab: [`docs/CC_RECEIPTS_RULES.md`](docs/CC_RECEIPTS_RULES.md)** (Expenses · Waiting for me · Statements ·
Cards · Receipt Categories, and the windows they open). **The history, dates, owner quotes and migration notes behind
every rule: [`docs/CC_RECEIPTS_HISTORY.md`](docs/CC_RECEIPTS_HISTORY.md)** (the former text of this section, unchanged).
Read the rules file before touching anything here; a rule that changes is edited there in the same commit.

What must never be broken (details in the rules file):
- **The upload is the expense.** It belongs to the uploader and their card, never to a name or digits on the receipt.
  No drafts: an incomplete save answers 400 `incomplete`. The cardholder edits only until anyone has approved it.
- **Approval is `src/utils/receiptApproval.ts` only**: Accounting always, a second person from the cardholder's role's limit ($150 to start, saved on the receipt when sent: `secondApprovalLimit.ts`), nobody approves
  their own or one they added. **No role name is read anywhere** (2026-12-18): who gives which approval is four switches
  (Accounting approval, Second approval · own branches / any receipt, Own receipts are private) on the role, on top of
  Approve; a cardholder's kind comes from their own switches (`holderKindOf`). Screens read the server's per-viewer `actions`.
- **Every switch is checked on the server**; a menu item only mirrors it. An Admin's own receipts are seen only by
  Accounting, Admins and that Admin (`mayViewHolderReceipts`).
- **Statements are one bank at a time**: an upload's check reads only that bank's charges; match = same bank, same
  card, exact amount, at most `MATCH_DAYS` (3) days. The statement month is the person's pick (last upload wins).
  A changed charge on a matched receipt is flagged for the holder to verify, never silently dropped.
- **Receipt files are private** (`/api/card-receipts/files/<name>`), up to 5 per payment; any lookup by file checks all
  of them. Limits count in Postgres (`rate_limit_hits`).
- **No reminder email or push is sent, or switched on, until the owner says** (`cardReceiptAutoReminders` is off).
- This area is **Postgres only** (cut over); MongoDB is a stale copy. A new column needs its schema line, its
  `src/db/copy/` line and a drizzle migration, applied on Render **before** the push; then redeploy the Lambdas.

Where things are: rules `src/utils/cardReceipts.ts`, `receiptApproval.ts`, `receiptReminders.ts`, `noReceipt.ts`,
`receiptScan.ts`, `receiptFile.ts`, `receiptBatch.ts`, `cardReceiptsExport.ts`, `receiptAudit.ts`, and for statements
`amexStatement.ts`, `encoreStatement.ts`, `statementRows.ts`, `statementStage.ts`, `statementMonth.ts`,
`statementTieOut.ts`, `statementScope.ts`, `chargeChange.ts`; API `src/routes/cardReceipts.ts` (+ `cardReceiptScan.ts`,
`cardReceiptReminders.ts`, `cardReceiptStatements.ts`) at `/api/card-receipts`; data `src/db/cardReceipts/` and
`src/db/cardStatements/`; screens `src/features/cardReceipts/` (`statements/`, `bulk/`, `categories/`, `components/`).
Read-only helper scripts (Render shell): `statement-month-check.ts`, `statement-tie-out.ts`, `statement-credits.ts`,
`card-statement-reconcile.ts`, `card-receipt-counts.ts`, `card-expense-duplicates.ts`.

**Not verified anywhere:** none of this has been opened in a real browser with real logins or on a real iPhone, and no
real reminder mail or push has been sent; say so when reporting a change here.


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
Content-Disposition; `downloadUrlFor`). **A file's bytes are never kept inside a record (2026-12-20)**:
`processBase64Image` / `processBase64Images` throw `FileNotStoredError` when an upload fails (or, in production, when no
store is configured) and the route answers 502 — the visit / resource form keeps what was typed and the person retries —
where they used to hand the `data:` string back and the record kept the photo inline. The three local-dev disk fallbacks
(`server.ts`, `deliveries.ts`, `teamFiles.ts`) also refuse in production (`mustStoreFiles()`), and
`src/utils/noDiskUploads.test.ts` fails if any other server file writes to disk or names Cloudinary. Still inline on purpose:
the delivery ePOD's signatures / photos when their upload fails (a proof of delivery is kept over a clean record — owner's
call, 2026-12-21: keep it inline; don't make it refuse the save); Fuelman statement PDFs (2026-12-21, migration `0057`): a new import is put in private S3
(`private/Fuelman/<sha256>.pdf`, `acct_fuelman_sources.file_key`, `pdf` left null; `importReport` refuses with 502 if the store
fails) and `GET /reports/:id/source` reads it back; rows from before it still hold the bytes until `scripts/fuelman-pdfs-to-s3.ts`
(dry run, `--apply`, a week later `--clear`; `src/services/fuelmanSourceMove.ts`, tested) has run. SPS import files stay in the
database on purpose (`sps_import_runs.file`, cleared when a run starts); plan: `docs/FILES_TO_S3_PLAN.md`.
Moving the existing files is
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
**Render can run with MongoDB off (2026-12-19, on `feat/render-no-mongo-boot`).** `startServer()` connects Mongo only when
`mongoWanted()` (`src/lambda/boot.ts`: `MONGO_URI` set and not `off`), the same rule a Lambda uses. With it unset the server
runs Postgres-only (`startPostgresOnly()` in `server.ts`: no buffering, every `DB_<AREA>` must be `postgres` or the start is
refused, Postgres pinged) and `/api/health` says `dbStatus: "not used"`. **Removing `MONGO_URI` on Render is therefore the
switch** — don't unset it until the models and `mongo.ts` files are gone or confirmed unused (DB_MOVE_CHECKLIST.md, Mongo
retirement). Checked with a scratch Postgres and no keys: boot, 110 GET routes, sign-in, role / location / user / customer
writes, Socket.IO and the jobs; never against a copy of live data.

## Email: Amazon SES first, Gmail as the backup (2026-11-08, on `feat/ses-email`)

Every email goes through `sendEmail` in `src/services/emailService.ts` (owner's call):
SES (`SES_FROM_EMAIL`, an address on the domain the aws-infra `email` stack verifies;
`SES_CONFIGURATION_SET`; the AWS_* key on Render) and, if SES isn't set up or refuses
or fails, the Gmail SMTP account (`SMTP_*`). Resend is gone. Both get the same
nodemailer message, so attachments and Reply-To behave alike; the result says `via`.
(Until production access was granted, SES refused unverified recipients and Gmail sent them.) A
new email goes through `sendEmail` — never its own transport — and passes its `kind` so the Email log can name it (see **Email log** below). Tests: `emailSend.test.ts`.
Every email is sent as **Easy Surfaces** (owner, 2026-11-08; `SENDER_NAME` in
`src/utils/emailSender.ts` — callers add a word, `${SENDER_NAME} Check-In`), from
**noreply@easystones.com**, a Microsoft 365 shared mailbox. Until easystones.com's DNS
records are in, SES sends from a single verified address (aws-infra `email.verifiedAddress`)
and Outlook shows "via amazonses.com" with an "unverified sender" warning — tested
2026-11-08 — so Render's SES settings wait for the DNS.

**Live since 2026-12-19, sent as `noreply@easystones.com`** (runbook and what went wrong: `docs/SES_GO_LIVE.md`). The domain is
verified (DKIM, MAIL FROM `mail.`), a test to Outlook passed SPF, DKIM and DMARC. **Where the server runs decides where the
settings live:** the API runs on Lambda, so `SES_FROM_EMAIL=noreply@easystones.com` and `SES_CONFIGURATION_SET=easy-surfaces-dev-email`
must be in the **Lambda secret** `easy-surfaces/prod/app` (a Lambda reads it at a cold start; `scripts/lambda-secrets.ts` rewrites it
from Render's env, so Render needs them too or the next rewrite drops them) — Render's own env only covers what Render itself sends.
A Lambda sends with its **role**, not Render's key: aws-infra `email.lambdaSend` (branch `feat/lambda-ses-send`) gives the external API
modules and the jobs function `ses:SendEmail` as noreply@ only. SES identities are one per account and region and dev and prod share
both, so **prod has no email stack**: the identity, DNS records and configuration set belong to the dev one (never destroy it).
**Production access granted 2026-12-19** (the sandbox is over, so SES sends to any recipient; aws-infra `email.lambdaSend.sandboxRecipients: false`, deployed; the Lambda roles hold only the domain, `noreply@` and the configuration set). A Selection Sheet to a personal Gmail address went through SES (`Email sent via SES` in the `ops` log) and arrived in the inbox as Easy Surfaces <noreply@easystones.com>. If SES is ever back in a sandbox, set `sandboxRecipients: true` (it adds `identity/*`) or every unverified recipient falls back to Gmail. A deploy of the Lambdas is needed for them to read a changed secret. **If email "isn't arriving",
read the `ops` / `jobs` Lambda logs in CloudWatch (`SES failed …` / `Email sent via …`), not only Render's.**

## Weekly Report: a rep's week, drafted, edited, emailed to their manager (2026-12-22, on `feat/weekly-report`)

**Rules by screen: [`docs/WEEKLY_REPORT_RULES.md`](docs/WEEKLY_REPORT_RULES.md).** Sales → **Weekly Report** (`src/features/weeklyReport/`, nav
`weekly_report`, API `/api/weekly-reports` in the `sales` Lambda module). It gathers the rep's Sunday–Saturday week (branch clock) from their own
log — visits, resources placed, follow-ups closed, new customers, Multifamily Leads taken, lost sales, next week's calendar, follow-ups due,
customers overdue on the visit schedule, month-to-date sales vs goal from the last SPS upload; the Daily Report is not read — and Claude drafts Sree's five
sections (What I accomplished · Plan for next week · Sales activities, opportunities, customer updates · Operational issues and recommendations · Ideas).
The rep edits (autosave, an offline copy on the phone, a conflict prompt), then **Send** emails the report (HTML + PDF, `kind: 'weekly_report'`, Reply-To the
rep, Cc the rep) to **Reports to** and freezes it with its facts; Reopen needs a reason and the manager gets an "Updated" copy. Postgres only
(migration `0063_weekly_report`: `weekly_reports`, `weekly_report_log`, `weekly_report_ai_usage`, `weekly_report_reminders`, `users.reports_to_id`).

What must never be broken (details in the rules file):
- **Three switches, no role names** (Users & Roles → Weekly Report: write own / see team's / see everyone's); none held until an admin ticks them; with none,
  **every route is a 404**. A draft is private to its owner; a reader opens only **sent** reports; a report you may not read is a 404, never a 403.
- **Reports to** is `users.reports_to_id` (Edit user); no Reports to, or a manager with no email, means Send answers 400 and the page says why.
- **Numbers are counted by code; Claude only words them** — from this week's facts as data, no tools, every point citing its log lines, anything citing a
  line outside the week dropped; if Claude is slow or off the facts are listed under the five headings. Usage is logged, never the text.
- **The draft runs in the jobs Lambda** (`weekly-report-draft`) and the page polls; the editor is read-only meanwhile. **Send is one email however many taps**;
  a sent report is frozen (409); the log is append-only.
- **Reminders (Saturday 9 AM to the writer, Monday 9 AM summary to the manager) are built and OFF**: `WEEKLY_REPORT_REMINDERS` unset and the schedule paused. Nothing is sent until the owner says.

**Go-live (nothing here has been run on real data):** merge (never without the owner's word), then apply `0063` (`npm run pg:migrate -- --apply` on Render, or
`LAMBDA_ENV=prod node scripts/lambda-seeds.ts --migrations apply` right after the deploy), redeploy the Lambdas, run `node scripts/lambda-infra-config.ts --write
<aws-infra>` and a CDK deploy for the two new jobs, have `ANTHROPIC_API_KEY` in the Lambda secret (`WEEKLY_REPORT_MODEL` optional), then tick the switches on a pilot role and set
Reports to. **Migration number:** `0063`, numbered after the Email log's `0062_email_log_backfill_message_id` (it was `0061`, then `0062`, until rebases onto main on 2026-12-22 — if anything else lands first, renumber with `drizzle-kit generate`, never by hand, and keep its journal `when` newer than the one before or drizzle skips it). `weekly_reports.user_id` has **no foreign key** on purpose, like `location_points`: the Mongo → Postgres copy empties `users` with one TRUNCATE that fails on any table pointing at it. **Not verified:** never opened in a real browser or on a
phone; no real Claude call, email delivery or PDF opened; the "Reports to" server check (`server.ts` admin PUT) has no test; no per-user rate limit on draft calls.
Not built: an AI roll-up for managers, voice dictation.

## Email log: every email the app sends, one list (2026-12-21, on `claude/project-thread-i07a1d`)

Design: claude.ai artifact **Email log design** (https://claude.ai/artifact/GFyGc8pcHyiN36hpkdQTSC); the owner took all five recommendations
(2026-12-21). Admin → **Email Log** (`src/features/emailLog/`, nav `email_log`, switch `view_email_log` — Users & Roles → **Email log**, nobody
holds it until an admin ticks it; without it `GET /api/email-log` answers **404**). It answers "who got which email, from which feature, from which
server, and did it go through" without opening AWS or Render's logs (the 2026-12-21 "147 customers to visit this week" question).
**`sendEmail` is the only writer** (`src/services/emailLog.ts`, rules `src/utils/emailLog.ts`, tested): after the send, one row per recipient (To and
Cc) in `email_log`, all sharing one **`message_id`** (2026-12-22, migration `0061`): **the screen counts and lists emails, never recipients** — an email
to three people is one entry (first two addresses, "+1 more", everyone in the tooltip and the opened email, To and Cc on their own lines), one count in
the tiles and the subtitle, one slot in a page; a search that matches one recipient shows the whole email. `recordEmails` is **one call = one email**
(never hand it the rows of two emails: they would merge); a row older than 0061 has no `message_id` and is an email of its own
(`coalesce(message_id, id)`; migration `0062` grouped the old rows that were written together — same `sent_at`, subject, feature, sender, result and kept message — and left single rows without one), `MESSAGE` in `src/db/emailLog/index.ts`); `listEmails` / `getEmail` answer a `LoggedMessage` with `recipients`, and a
row's id opens its whole email (migration `0059`, Postgres only, `src/db/emailLog/`): time, address, role, **subject** (cut to 300), `kind`, result
(`sent` = SES, `sent_backup` = the Gmail backup, `failed`), the failure's reason (300 chars) and `runtime` (`render` or `lambda:<module>`, read from
`AWS_LAMBDA_FUNCTION_NAME`, so the jobs function shows as `lambda:jobs`). Never an attachment. The write is tracked
(`pendingWork.ts`, so a Lambda finishes it) but never awaited by the caller, and a failure to write is a warning: **a log line can never fail or
delay an email**. **A new email sender passes `kind`** (one of `EMAIL_KINDS`; add a new one there with its label); a call without one shows as
"Other". "Sent" means SES or Gmail accepted it, **not** that it reached an inbox (no bounce tracking yet; SES events would add a column).
Rows are append-only (no route edits or deletes one), kept **1 year** (`EMAIL_LOG_RETENTION_DAYS`), deleted by the location retention job
(`src/jobs/locationRetention.ts`, its own `.catch`). The screen reads `GET /api/email-log?from=&to=&kind=&result=&q=&page=&limit=` (25 / 50 / 100,
shared `Pagination`; the day is the viewer's own local day, sent as two instants) and shows a tile per feature (also a filter) plus Failed, the
shared Filters panel (Day with "Show all days", Feature, Result), `DashboardSearch`, a table on desktop and a card per email on a phone. The route
lives under `/api/email-log` in the `sales` Lambda module and wave 2 (`src/lambda/modules.ts`). **Not built:** delivered / bounced status, push
notifications in the log, emails from before 0059 (never recorded). **Not verified:** never opened in a real browser with real logins or on a phone;
**go-live (AWS, like 0058 on 2026-12-21):** merge (the GitHub deploy then ships the Lambdas, the screen and `drizzle/0059` inside the jobs
function; its seeds step warns "1 migration pending" — expected), and **right after that run passes** apply it with
`LAMBDA_ENV=prod node scripts/lambda-seeds.ts --migrations apply` (it answers `OK: migrated 1 (0059_email_log) …`; "migrations up to date" means the jobs function doesn't hold the new code yet). It can't go first: the jobs function
applies only the migrations its own bundle holds. Until it runs every email still goes out and only logs a warning, and the Email Log screen fails.

**The message, kept 30 days (2026-12-22, owner's ask, on `claude/project-thread-tzs8li`).** Opening a row (`EmailMessage.tsx`, FormModal L, no
footer) shows the email as it was sent. `sendEmail` hands its `html` to the log, which keeps it **once per email** in `email_log_bodies`
(migration `0060`), the rows pointing at it by `body_id` and written in the same transaction (`recordEmails(rows, now, db, body)`). Kept
**30 days** (`EMAIL_BODY_RETENTION_DAYS`), then deleted by the same retention job (`clearBodiesOlderThan`, its own `.catch`); the rows and
subjects stay the year and read "cleared" (`body_state` stays `kept`). Up to `BODY_MAX` (500,000 characters) of HTML; a bigger email keeps
its words only (`truncated`). **Never kept for an email with a sign-in or password link**: `account_setup` always (`BODY_NEVER_KEPT_KINDS`),
and any sender that passes `keepBody: false` (the supplier portal's invite and reset, `sendSupplierLink`) — a new email that carries a link
which signs someone in must do the same; those rows say `withheld`. `GET /api/email-log/:id` (same `view_email_log`, 404 without it or for an
id that isn't a 24-hex row id; `Cache-Control: private, no-store`) answers the row and `message.state` kept / cleared / withheld / none, the
HTML cleaned by `sanitizeEmailHtml`. The screen draws it with `emailFrameDoc` in an iframe with `sandbox=""` and its own CSP
(`EMAIL_FRAME_CSP`: no script, nothing loaded from outside — remote pictures and links stay off), with a Plain text view (`htmlToText`).
Rules and tests: `src/utils/emailLog.ts` (`emailLogBodies.test.ts`), data `src/db/emailLog/emailLogBodies.test.ts` (PGlite). **Go-live:**
merge (the deploy ships it), then right after that run passes `LAMBDA_ENV=prod node scripts/lambda-seeds.ts --migrations apply` for `0060`;
until then emails still go out, their log lines are lost with a warning, and the Email Log screen fails to load. **Not verified:** never
opened in a real browser with real logins or on a phone.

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

**A field on a form must be something the server saves (2026-12-22).** Edit visit offered a Customer the server couldn't act on, so
every save of a changed customer failed. For the visit and resource forms, `src/routes/visits.test.ts` ("Edit visit: every field the form
offers…") and `src/routes/customerResources.test.ts` ("Edit resource: every field…") read the form's source and list what saving each field
does; **a field added to either form fails them until it's listed there.** Do the same when a form moves onto the template.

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
**Server speech-to-text (2026-12-19, on `claude/voice-visit-logging-ug4ok0`; owner's call on a call: the phone garbled stone and customer names,
"let's go direct" — an API called from our server, not Bedrock).** With `OPENAI_API_KEY` on the server (and in the Lambda secret; `VOICE_TRANSCRIBE_MODEL`
optional, default `gpt-transcribe`) and an app build that can record, the phone also records each turn (`mobile/src/speech/core.ts`, `record`, one
16 kHz WAV written over every turn, read back with fetch + FileReader, no new native module) and `POST /api/assistant/turn` carries it as `audio`
with `hints`; the server hears it first, telling the speech-to-text the names (`src/services/speechToText.ts`, rules `src/utils/speechToTextRules.ts`,
both tested) and sends **its** words to Claude, answering them as `heard`. **The phone's words are always the fallback**, so no key / an old build / a
failure changes nothing. This reverses "audio never leaves the phone": the recording goes to OpenAI for that one call; still never stored or logged
by us (`stt` source, ms and seconds only), and the listening screen says so. Needs a new app build. Never tried with a real key or on a real iPhone.
**Two-way voice (2026-12-19, owner approved the mockup as shown; plan `docs/VOICE_ASSISTANT_V2_PLAN.md`).** One conversation screen (visit card,
conversation, big mic, mute), lines written by code (`assistantLines.ts`) and spoken in the phone's own voice (expo-speech, `mobile/src/speech/voice.ts`;
bridge `speak` / `stopSpeaking`, `canSpeak`), never listening while it speaks; "Which one?" by voice (`matchCandidate`), and at the read-back "yes, save
it" saves (code decides, `isSaveWords`), "cancel" closes, anything else is a correction turn (`asking: 'change'`). Pause 2.5 s. Needs a new app build
(expo-speech added to `mobile/package.json`); an old build stays silent. Never run on a real iPhone.
**Photos and the name "Easy" (2026-12-20).** The voice screen's card has Add photos (camera, library, PDF; `visitPhotos.ts`, `views/PhotoParts.tsx`),
uploaded at once and saved with the visit, and the saved bar adds more to the visit just saved for logins that may edit their own visits. The
assistant is named Easy on screen. Rules in `docs/VOICE_ASSISTANT_RULES.md`; the "Hey Easy" plan is `docs/VOICE_ASSISTANT_EASY_PLAN.md`.
**Easy's full flow and offline mode (2026-12-20).** Greeting by first name, a menu from the actions registry, the nearby list (`GET /api/assistant/nearby`, `src/utils/easyNearby.ts`: unlogged stops then the 5 nearest, from the Route Planner's pin cache and scope), Admin visit types, one story turn (`asking: 'story'`, only the type's fields), a short read-back, the visit id fixed at the start (saved as `_id`), mis-heard catalog and customer names fixed on the server (`src/utils/nameFix.ts`), and no signal keeping the words as text on the phone until the card can be filled (`easyOutbox.ts`; the rep still taps Save). Design `docs/VOICE_ASSISTANT_EASY_ARCHITECTURE.md`, rules `docs/VOICE_ASSISTANT_RULES.md`. No new app build; redeploy the Lambdas after merge. Never run on a real iPhone.
**Fixes after Krish's first test (2026-12-20, build 23):** the visit types now reach an open Easy sheet when they load (a story no longer
loops back to "What kind of visit?"), a story told at the type question is sorted as the story, and the outcome and follow-up are checked
against the rep's own words on the server (`src/utils/spokenGrounding.ts`: Claude quotes its source words, a guessed word falls back to the
rep's words, a day of the month said is the follow-up date). The screen's layout was fixed too (one-line header, the question never under the card, a pulsing logo). Rules in `docs/VOICE_ASSISTANT_RULES.md`. Server and website only, no app build.
**Fixes from the story tests (2026-12-31):** `src/utils/easyStories.test.ts` runs made-up stories with written-down model answers through the
turn route's steps. Name cleanup no longer swaps in the wrong product or eats the word after a name; a dropped "not" falls back to the
rep's words; "None" / "No follow-up needed" is empty; "the 2nd kitchen" isn't a day; a correction can take notes, outcome or follow-up off
(`removed` in the schema, checked against the rep's words). Rules in `docs/VOICE_ASSISTANT_RULES.md`. Server and website only, no app build.
