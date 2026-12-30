# Dashboard: rules and guidelines, by tab

Sales → **Dashboard** (`src/features/dashboard/`, `DashboardPage.tsx`; state in `useDashboardData.ts`).
Tabs: **Visits · Resources · Follow-ups · Calendar** (`DASHBOARD_TABS` in `useDashboardData.ts` is
`visits, resources, followups, planner, leads`; **Calendar is `planner`**; see "Leads" at the end).

**How to use this file.** Before adding, changing or removing anything on the Dashboard, read "All tabs"
and the heading of the tab you are touching, plus every window or flow it opens (last section), then
check the change against each "never / always / only" line. If the diff makes a line false, fix the line
in the same commit.

**Source of truth.** This file holds the rules. `docs/DASHBOARD_HISTORY.md` is the long form (dates, owner
quotes, migration notes; the former Team view, Follow-ups, Dashboard: one header, Where a visit was logged,
Sales goals, Visit schedule and Comments on a visit sections of `CLAUDE.md`, unchanged); search it for the
names in backticks. `CLAUDE.md` keeps a short Dashboard section pointing here, and still holds Saving a visit,
Scheduling, Sales Planner on a phone, Visit types, Moda counts and Resources and Team Files. If this file and
the history disagree, the newer dated paragraph in the history wins and this file is fixed. Design canvases
are at the end.

Standing rules that apply here too: push to `main` only when told; migrations are applied on Render
**before** the push and the Lambdas are deployed after; ≥ 90 % coverage per pushed source file; nothing
below has been opened in the real app with real logins or on a real phone unless a line says so: say that
in the answer.

---

## All tabs

**One header** (`DashboardHeader.tsx`; every tab, every size)
- Title and date, then the **time range**, then the round **Find a customer 🔍** (needs `view_customers`),
  **Filters** (round funnel icon) and **⋯**: always there; only what they hold changes with the tab.
  Visits and Calendar render theirs in the header; Resources and Follow-ups keep their filters' state and
  portal their Filters and ⋯ into the header's slot (`toolSlot`, `TABS_WITH_OWN_TOOLS`).
- **What is filtered shows only inside Filters**: no chip row on the page; the gold dot says one is on.
- Under 1024px the range is its own row under title / Filters / ⋯. On a phone the Calendar tab has no
  range (it has Day / Week / Month). Calendar's ⋯ holds Sync calendar.
- Layout CSS is the end of `DashboardFocus.css`. Tiles are 4 across on a tablet.
- **One keyboard focus ring** for every control on the Dashboard (the `:focus-visible` rule near the end of
  `DashboardFocus.css`, 2px gold): a new control gets it by being a button, link, tab or `role="button"`.
- **Every list's pager brings the list back into view** with `scrollListTop` (`scrollListTop.ts`, tested): it
  scrolls the box the Dashboard scrolls in (`.sales-dashboard-v2`), never the window.

**How the Dashboard reads (2026-12-23, phase 2 of the audit, `docs/dashboard-audit/`)**
- A new range, People or branch pick **waits 150 ms** (`RANGE_CHANGE_DELAY_MS`) so a run of clicks reads
  once; the first load and live refreshes don't wait. Every read has its own `AbortController`: a newer read
  of the same part cancels the older one, and a cancelled read never shows an error.
- **The follow-up read sends only visits that carry a follow-up** (a note, a due day or a done stamp —
  `followUpOnly` in `dashboard.postgres.ts`, the same `$match` in `dashboard.mongo.ts`); every rule in
  `followUpList.ts` / `followUpPanel.ts` still decides on what comes back. Tested on Postgres
  (`dashboardFollowUps.postgres.test.ts`): every range, count, "done this week" and the panel equal what
  they were over every visit. The server shares one follow-up read between the tile, the panel and the
  Follow-ups tab while it runs (`followUpReadsInFlight`, nothing kept after it answers), and its history is
  read with one array parameter.
- **The all-time follow-up list is read only while By rep is open** (`fetchFollowUpList`): By rep shows its
  loading line until it comes, never zeros. List view never downloads it.
- One date-window helper for every `/api/dashboard/*` route (`dashboardWindowOf` in `server.ts`).

**One time range for the whole dashboard** (`RANGES`, `rangeQuery` in `dashboardFocus.ts`;
`dashboardRangeDates` in `src/utils/dashboardMatch.ts`, tested, for the server's routes)
- Today / 7 / 30 / **90 days** / YTD / All / **Custom** (From–To, the shared `DatePicker`) drives every tab
  and tile. Never give a tab its own range.

**One + (round gold, bottom right; `DashboardAddButton.tsx`)**
- Menu: **Add visit / Add resource / Schedule activity** on every tab. It opens as a **speed dial**
  (labels + round buttons popping out nearest first, the page dark and blurred behind, a tap there only
  closes, the + turns into ×; hover only where there is a mouse). **No Add buttons in the header or the
  planner's toolbar.** Schedule activity opens the Calendar and its form (`scheduleRequest` → the planner's
  `openAdd`).

**One search box** (`src/components/shared/DashboardSearch.tsx`, shared with Payments)
- "Search customer, contact, note", 300px (full row on a phone), "/" jumps into it, "2 of 17" and ✕ when
  typed. Each tab's title bar is just its title and this box (no count under the title). The Calendar's
  filters its stops (`search`).

**Find a customer** (`CustomerFinder.tsx`; also Ctrl / ⌘ K, not over another pop-up)
- Picks its look by `HEADER_FIELD_QUERY` (1024px+ **and** a mouse): **B** = `HeaderCustomerSearch.tsx` (the
  🔍 grows left into a field over the time range, which hides via `:has()`; the list drops down; Esc, a
  pick, or a click elsewhere with the box empty closes it); **A** = `CustomerSearch.tsx` (pop-up, a
  full-screen sheet on a phone, with Cancel, under the dimmed title row; dragging the handle or a tap on the
  dimmed row closes it). Both share `useCustomerFinder` + `CustomerFinderList` and read the shared list
  (`useCustomerOptions`), never a Customers page load.
- Opens on the **last 5 customers opened** (per person, this device); typing matches name / contact / city,
  names starting with it first, 50 rows max (`src/utils/customerQuickSearch.ts`, tested). A pick opens the
  full profile (✕ comes back to the Dashboard), or the basic card without Full profile; no match offers
  Add customer with the name filled in.

**People filter: whose work you see** (`PeopleField.tsx`, `dashboardPeople.ts`, `src/utils/teamScope.ts`; tested)
- Everything goes **by the rep's branch**, never the customer's: a person's team is everyone whose location
  / assigned locations include one of theirs, deactivated people included, plus themselves; someone
  assigned `'*'` is on no branch's team (`teamLocationsOf`). A new screen that shows or edits visits or
  calendars uses these, never the customer's branch.
- It opens on **Me**; a pick is remembered for the session; `?reps=` / `?location=` can only narrow
  (`narrowPeople`). **There is no Location filter** (`dashboardLocation` is always '' and the panels'
  location props are inert: a cleanup due). Branches are **headings inside People** with "· 3 of 7" and
  All / None (hidden when the viewer sees one branch); the closed field says "Atlanta (all 7)",
  "Cristina + Jeremy" (`peopleSummary`). Which headings and people come from the viewer's **Visits**
  permission (`permittedBranches` / `branchHeadingFor`: View all → every branch, View branch → their
  assigned ones; the viewer's own branch first); a remembered pick the viewer can no longer see is dropped
  (`sanitizePeople`). Rows say who logged them once more than you is in view.
- Users & Roles → Visits: **View all** → everyone, **View branch** → their team, neither → their own;
  **Edit / Delete branch** → visits and resources **logged by** their team (`canModifyVisit(user, visit, team)`;
  the third argument is the team, not a customer location). The server reads the staff list per request
  (`src/services/teamDirectory.ts`); screens use `useMyTeam` / `usePeopleOptions` (`src/api/myTeam.ts`).

---

## Tab: Visits

- The list of visits in the range, for the People in view, with **Today** and **Follow-ups** panels beside
  it (below the list under 1024px) and the stat tiles. The card header has a **Visits | Goals** switch
  (see Goals below); it opens on Visits.
- **Closed rows carry no location or Voice chip at any size**; the mark, Voice and the distance / time /
  device show only in **View visit** (`VisitViewModal`). A blue **comment count** shows on a computer or
  tablet (`useVisitCommentCounts`). Rows in a team view carry the rep pill.
- **The opened row is the "Story flow" card** (`VisitsFocusList.tsx`, `.dfx-open*` / `.dfx-tl` /
  `.dfx-step*`): header tile with the type and "Logged by <rep>" (no date), then a timeline **Note →
  Outcome → Comments** (blue, a thread with each writer's name; **only when the visit has comments or one
  is being written**) **→ Next · follow-up** (a date pill, only when set) **→ Next steps**, each only when
  it has text (`visitDetailRows`). View / Edit / ⋯ are round icons top right on a computer or tablet and a
  labelled row at the bottom on a phone; **Edit only when `canModify`; ⋯ holds Add comment (when the
  thread says `canComment`) and Delete (which asks first, when `canDelete`)**; no empty ⋯. **Add comment**
  opens the Comments step with the box focused (Post / Cancel, Esc cancels); a post closes the box and the
  comment shows in the step, with a **Reply** link under the thread to write again (option 1 of the
  claude.ai artifact **Dashboard Visits — where comments live**, `JDHYtAaYdycP77k5SRQTmr`, owner
  2026-12-29). On a phone (<640px) ⋯ is a bottom sheet with the
  same items (`VisitActionsSheet`) and the box opens in a sheet "Comment on <customer>" (`CommentSheet`: tall, box at its top so
  the keyboard covers only its empty part, no slide-in, a tap outside closes it only while nothing is typed).
- **List | By rep** (`RepBreakdownTable.tsx`, `repBreakdown.ts`, tested): visits, resources, follow-ups and
  late per person, counted from the lists already loaded so the Total row matches the tiles (its follow-up
  list is read when By rep opens, see "How the Dashboard reads"); every active
  rep in view gets a row, zeros included; opening it on Me widens to My team; a rep's row shows their work
  in the list. Further columns: **Due visits** and **On site** ("13 of 16", `onSiteTally`: only in-person
  visits with a pin count; only for viewers with Where logged).
- **Where logged** (`see_visit_locations`): a Filters field (`WhereLoggedField`, `matchesWhere`; needs every
  visible visit's mark, fetched in calls of 500) and the Excel's **Where Logged / Distance From Customer /
  Logged From** columns (`locationExportColumns`), **only with the switch**, so nobody else's file changes.
  A reading leaves the server only through `POST /api/visit-locations` (returns only what the caller may
  see); every other reader never selects `logged_from`.
- **Visits due** panel beside Follow-ups (`visitsDue/`): follows the People filter (My team for a manager);
  **Plan visit** reuses the Calendar's add form through `openAdd(day, customerId)`: never build a fourth
  schedule form. It shows nothing until a branch has something tracked.
- **Goals** (`goals/GoalsView.tsx`): replaces the list with a table of **sales against goal for the month
  and the year** (a bar with a mark where the rep would be on pace today), a **Weekly visits** column
  (`WeeklyVisitsCell.tsx`) and an arrow per row that opens that person's **twelve months**
  (`MonthlyGoals.tsx`). Goals mode puts Today / Follow-ups under the table (`.dfx-board--goals`).
  The switch shows for anyone with a goals switch (View goals, Team goals or Set goals).
  - **Who sees what is the server's job** (`GET /api/sales-goals?year=`): a rep gets **only their own
    row**, never a teammate's goals, sales against them or the team total; **View goals** (own only);
    **Team goals** (`view_team_goals`) or **Set goals** (`set_sales_goals`; each includes the one before)
    see their team (`teamScope.ts`). 403 without any goals switch. `PUT /api/sales-goals/:userId?year=`
    needs Set goals and the person on your team; it replaces that person's year.
  - Every rule (twelve-month check, pace, Goal met / On pace / Behind pace / Under / Upcoming / No goal,
    quarters, "To date", money text) is `src/utils/salesGoals.ts`. **A month with no goal is `null` and reads
    "No goal", never a miss; 99.6 % reads 99 and Under, never 100.** Today is Pacific (`asOfIn`).
  - **A rep's sales are NOT worked out from who owns the customer today.** They are the SPS report "Sales
    by Primary Sales Rep - Monthly" uploaded in **Goals → Import sales** (`RepSalesImportModal.tsx`, needs
    Set goals; Upload → Match names → Results; `rep_sales_monthly`); until a year has an upload, the
    Primary Sales Person on the per-customer report stands in. Names match through `matchReportReps`;
    a name matching nobody counts for nobody and is listed under the table.
  - **Set goals** (`SetGoalsModal.tsx`, FormModal M): an annual goal spreads evenly in whole cents; the
    months always add up to the annual goal; saves each changed person on its own.
- **Visit schedule** (every rule is `src/utils/visitCadence.ts`; never re-implement one): each branch says
  how often a customer of each **Level** is visited; a customer's override wins; **the customer's
  branch** decides the rule; only **in-person** visits count and a visit by **anyone** ticks the customer
  off; the week is Sunday–Saturday and fixed from the last visit before Sunday; **Planned** quiets the
  reminder but is not done until a visit is logged; a rep on **leave** (Personal Time Off all five
  workdays) gets no reminders. Reminders (`src/jobs/visitDueReminders.ts`) are hourly, 8:00–12:59 on the
  branch's clock, and the **no-reminder-until-told rule applies**: check before enabling anything that
  emails or pushes.

## Tab: Resources

- One list of the **resources placed at customers** (`src/features/dashboard/resources/`): search, the shared
  `LocationFilter` panel with resource types (grouped by family) and **Logged by** inside it, what is
  ticked shown as removable tags, and ⋯ (`RowMenu`) with **Export this view / Export all resources**.
- **A table on desktop** (Note and Logged by fold away under 1024px); **cards grouped by week on a phone**
  (`useIsPhone`); a row opens the resource. Rules `resourceList.ts` (tested).
- **`ResourceTable` / `ResourceCards` are shared with the customer profile's Resources tab**
  (`showCustomer={false}`): **a change to those rows changes both screens; check both.** A row opens View
  resource (files, notes, status).
- A resource has a **Qty** (whole number 1–999, missing = 1, never backfilled; `src/utils/resourceForm.ts`,
  shared with the server). Add / Edit / View resource is `src/features/resources/form/` on FormModal (no
  Cancel; View is the same shell read-only).
- **Types and families are in the database, set by managers** (Admin → Visit Types / Resource Types):
  read them through `useResourceTypes()` / `useResourceFamilies()`; **never name a type or family in
  code.** `name` is stored and never changes; `label` is shown. A hidden type can't start a new record but
  stays valid on old ones; a type in use is deleted only by **moving its records to another shown type**.
  A resource's type is refused if unknown or hidden (the one it already has can stay). A family a manager
  added shows in Other's colour. `tower` and `binder` are what the Moda counts read.
- **Moda Display and Binders are counted from Active resources** (`src/utils/modaTotals.ts`): a Display
  towers resource makes Display Yes, a Sample binders one adds its Qty; Inactive / Archived don't count.
  **Every write that changes a customer's resources recounts in the same save** (`modaCount.ts`:
  add / edit / move / delete, the Visits tab's placement delete, a type's records moved on delete, a type's
  family change, a duplicate merge). **A new one must too.**
- Who may edit / delete one is the visit rule with its uploader as the logger. Writes live in
  `src/routes/customerResources.ts`: the actor owns a new resource; a resource's `visitId` and its
  placement visit's `resourceId` are durable links; creation, edits, deletes and moves commit together in
  one transaction; notify after commit; ambiguous legacy matches return 409 and change nothing. **Never
  restore first-title-match synchronization.**
- Where logged: both Resource lists show `LocationChip` (the resource's reading rides on its placement visit).

## Tab: Follow-ups

Design A, **Due list**. Every rule is `src/utils/followUpList.ts` (tested, shared by server and screen).
- A follow-up is a visit's `followUp` / `followUpDate`; it is due on its follow-up date, else the visit's
  day. **Done** is on the visit (`followUpDoneAt` / `…On` / `…By` / `…ByName`, `followUpOutcome`); blank =
  pending, **never backfilled**. **Every snooze, tick and reopen is kept in `followUpHistory`, never
  trimmed.** A tick finishes it in one click; Undo or "What happened?" are on the bar after.
- **The range reads by due date only**: **Today** = due today and every day after; **7 / 30 / 90 days, YTD**
  = due in that period up to today (an older overdue one drops off, nothing upcoming shows); **Custom** =
  due in its days; **All** = every one. Done and pending are listed together (Status opens on **All**);
  today and upcoming soonest first, then the past newest first. **No totals tiles.**
- The Follow-up tile and By rep's Follow-ups column count **what that list holds under its Status / Due**
  (the tile's footer says "Pending · …" / "Done · …" when it isn't All); `useDashboardData` holds
  Status / Due (`followUpFilters`, kept across tabs for the session); `countForFilters` picks the number;
  By rep's Late is never a ticked one.
- Grouping: Today / Next 7 days / Later, then Earlier this week / Last week / by month (Pending alone:
  Overdue / Today / Next 7 days / Later). **Snooze moves the due day.** Filters: People, **Status**
  (Pending / Done / All), **Due**. Done ones are off the Visits tab's panel (`followUpPanel.ts`) and its count.
- Rows (`followUps/FollowUpRows.tsx`): tick · date block coloured by how due · customer + 📍 location ·
  note · rep chip (initials + logged day) · due pill · ⋯ (Call, Snooze, the visit, the customer). On a
  phone, cards (Done is in ⋯). Calendar stops are not listed here.
- API `GET /api/dashboard/followups?timeRange=…&status=…` (`rows`, `counts`, `summary`, `doneThisWeek`) and
  `PATCH /api/customers/:customerId/visits/:visitId/follow-up` (`src/routes/visits.ts`; whoever may edit the
  visit, `canModifyVisit`).

## Tab: Calendar (`planner`)

The Sales Planner. Tests: `e2e/planner.mobile.spec.ts`.
- **Team calendar** (`view_team_calendar`, given once to every role holding View branch / View all): the
  Calendar tab, the Calendar tile, the Today panel and By rep's Today column follow the People filter
  (`GET /api/schedule?scope=team&reps=…&location=…`, `calendarPeople`; each entry carries `ownerName`;
  without `scope` the route is unchanged). **Others' stops are read only** (no pencil, bin or ⋯); Add only
  when you're in view; **dragging only on your calendar alone** (`useMoveStop`'s `enabled`). The planner's
  cache keys each range by whose calendar it holds (`rangeKey`); the schedule form's clash check reads your
  own day only.
- **Above 640px**, each Week / Day column's header is the date left, a gold route icon (that day's Optimize
  route, two or more of your stops) and + right, then one line saying how full the day is (`daySummary`,
  tested) with a load bar. A stop's menu is **⋯**: Directions (with its Open in row), View details, Open profile;
  under a line **Add visit and Add resource** on that stop's customer (2026-12-17, owner's design in the claude.ai
  artifact **Calendar — current state**; only logins with `canAddVisits`, the Add forms are `handleAddVisitForPin` /
  `handleAddResourceForPin`, the Route Planner's); under another line **Edit schedule and Delete, only when it's
  your stop** (`PlannerStopMenu`; the phone's `PlannerActionsSheet` has the same rows). The Visits tab's Today
  panel menu has Add visit / Add resource too (same handlers, same `canAddVisits` gate), but keeps "Edit in
  Calendar" in place of Edit / Delete.
- **Directions** reads the customer record when tapped and opens Google Maps (`directions.ts`). **View
  details** opens the customer's basic card (`onViewDetails`); Open profile is the full profile.
- **Phone (under 640px)**: **Day and Month only** (a left-over Week becomes Day); no ‹ › arrows, no Today
  button, no week strip; the date is the button that opens the shared calendar picker; Month is a number
  and a stop count per day where a tap opens that day (`MonthGrid`'s phone branch, `.pl-pcell`). **The Day
  view is a timeline**: time left of a rail, a dot per stop and a card beside it; today's list gets a red
  **NOW** line (`nowLineIndex`) and stops that have ended fade (`isPastStop`). Adding is the dashboard's
  round +; the stop's ⋯ opens a bottom sheet (`PlannerActionsSheet`). Rules live at the end of
  `src/features/salesPlanner/SalesPlanner.css` ("Sales Planner on a phone") and `SalesPlannerMobile.css` /
  `SalesPlannerWeek.css`; the extra parts (`.pl-time`, `.pl-kebab`, `.pl-drawer`, `.pl-sub`) are in the
  markup at every size and hidden above 640px. `.pl-more` is the Month view's "+N more", not the ⋯.
- **The Visits tab's Today panel** (`DashboardAside`) is the same timeline in small, with the planner's stop
  menu (`salesPlanner/stopActions.ts`, a separate entry so the Dashboard doesn't pull the planner chunk).
- **Week starts on Sunday** (`WEEK_STARTS_ON = 0`); anything that draws or groups a week reads
  `startOfWeek` / `weekBounds` / `monthGrid` / `weekdayLabels`. **Never hand-roll "Monday of this week" or
  a month grid.**
- The Calendar's ⋯ holds Sync calendar. A schedule `.ics` feed uses `DEFAULT_VISIT_MINUTES`.

## Leads (code only)

`tab === 'leads'` renders `renderLeads()` from `SalesPage`; it is in `DASHBOARD_TABS` but **not in
`CLAUDE.md` and not one of the four tabs above**. Check how (and whether) it is reachable before relying on
or removing it, and document it here when its rules are known.

---

## Windows and flows opened from the Dashboard

**Add visit / Add resource / Log call** (`src/features/visits/`, `handleSaveVisit`)
- **Every new visit and every new resource carries one reading of where its logger was** (phone or
  computer, every visit type including calls, no exceptions): `useLocationReading` starts when the form
  opens; Save stays locked until a reading is in; `LocationLine`; `LocationBlocked` replaces the form
  with the steps to turn location on. **There is no "Allow location" sheet when the app opens.** A new
  place that creates a visit or resource needs `useLocationReading` and must send `loggedFrom`.
  The server (`src/utils/visitLocation.ts`) works the distance and mark out against the customer's pin,
  never the browser; 400 `location_required` / `location_stale` without a fresh (≤ 15 min) reading. A mark
  never changes after the save; an edit can't send or change it. Edits ask for nothing.
- **Saving a visit: the server decides, the form doesn't wait** (`src/routes/visits.ts`, rules in
  `src/utils/visitForm.ts`): the type must be one of the visit types in the database (a legacy type already
  on the visit may be kept on edit); a type with no follow-up stores none (`cleanVisitFields`); dates are
  real days. A new visit carries its own `_id` (`newVisitId()`); a repeat POST answers 200 `alreadySaved`.
  On Save the form closes and the visit shows at once; a failure takes it back off and reopens the form with
  what was typed; closing the tab mid-send asks first. Photos / PDFs upload when picked
  (`POST /api/customers/visit-attachments`) and Save sends links. A visit save refreshes through
  `refreshVisitData` (the dashboard's data, the open profile, the Customers list cache). A new
  visit-changing route should emit the scoped `customer_update` event.
- **Visit types** are the `VisitType` collection (Admin → Visit Types): read them through
  `useVisitTypes()`; `fields` (notes, outcome, follow-up none / optional / always) drive the form
  (`visitFieldsFor(type)` takes the record, not a name). A visit type is **never deleted if built-in**;
  one in use is deleted only by moving its records.
- **Voice**: a round mic above the + (needs `use_voice_assistant`, an add-visit right and an app build with
  the Speech plugin; a browser shows nothing). The visit is saved by the same path with `byVoice: true`.

**View visit / Edit visit / Comments**
- **Comments are a named thread** (`src/utils/visitComments.ts`; `VisitComments.tsx` variants `form` /
  `card` / `story`); the old Manager / HQ comment boxes are gone. Anyone who can see the visit reads its
  comments; **writing needs `comment_on_visits`**; the author edits (it then says "edited") and deletes
  their own; anyone with `delete_all_visits` may delete any; a deleted comment keeps its row and is never
  sent; 2,000 characters; **no notifications**. Comments post at once through their own endpoints, **not
  with Save changes**; Ctrl / ⌘ + Enter posts. It opens on the latest two comments plus the add box —
  except the Dashboard's opened row, which shows no box until asked (⋯ → Add comment, or Reply).
  A comment's ⋯ sits inside the bubble, never portaled. A cached older app's two boxes become an ordinary
  comment by the sender (`saveOldBoxComments`). Deleting a customer saves its comments with it.
- View visit shows "Where it was logged" (`LocationDetails`: mark, distance, time, accuracy, device,
  Google Maps link) for viewers with `see_visit_locations` (own always; team's with the switch).

**Schedule activity** (`ScheduleActivityForm.tsx`; one form for the Sales Planner, the Route Planner's Add
to calendar / Reschedule, and the Visits-due Plan visit; don't build another)
- Each caller is a thin adapter (a fixed customer or a picker, `bookedOn(date)`, an `onSave`). On FormModal
  (no Cancel; the ✕ asks about unsaved changes). Rules `src/utils/visitSlots.ts`: opens on today until 6 PM,
  tomorrow after (`defaultVisitDate`); the start is the first free slot between 9 and 5 or the next quarter
  hour today (`earliestStart`); a new visit is **30 minutes**, and a booking with no end time counts as 30.
  **Overlaps, the same customer twice in a day, a start in the past and a full day warn and never block.**
  Type (Visit / Call / Drop-off / Other) on every screen; no Today / Tomorrow chips.
- The server checks every write (`scheduleRecord.ts`: real times, end after start, a known type; PUT can't
  change `userId` or `source`); a new entry carries its own `_id` (repeat POST → 200 `alreadySaved`).

**Dates anywhere on the Dashboard**: only the shared pickers in `src/components/shared/calendar/` (strings
`YYYY-MM-DD`, `onChange` gets the string); never a native date input; date arithmetic goes in
`calendarDates.ts`; don't wrap a picker in a `<label>`; a branch's clock passes `today`.

**Goals modals / Import sales**: see the Visits tab's Goals paragraphs (Set goals; Import sales needs Set
goals; `POST /api/sales-goals/sales/preview` writes nothing, `/sales/import` replaces its year).

## On a phone (under 640px)

- One header; the range on its own row; the Calendar tab has Day / Week / Month in place of the range.
  Follow-up rows become cards; closed Visits rows lose all chips; the opened row's actions are a labelled
  bottom row; the Customer finder is a sheet.
- Every phone pop-up or sheet follows `CLAUDE.md` → Phones: pop-ups, sheets and the iPhone keyboard (pinned
  to the screen, page locked, 16px text boxes, never sized from `visualViewport`, covers the whole screen
  behind it). The tab bar hides each page's own menu button (`.dashboard-sidebar-toggle`).
- **Never tried on a real iPhone**: the + speed dial, the Customer finder sheet, the Calendar timeline,
  the Goals table, the opened Story-flow card.

---

## Not built / open (do not assume)

Weekly visit goal ("Goal not set"), a history of goal changes, goals by branch / team, a Goals tile or tab
(option D); bulk override of the visit schedule, a "Due for a visit" filter in the Customer List / Route
Planner, weekly snapshots, scaling a target for a partial week of time off, a time picker for reminders;
comment notifications, mentions, replies, reactions, a "who commented" filter; manager heads-up and calls /
resources by voice; the dashboard's location-filter props (inert, a cleanup). The **Leads** tab is
undocumented (above).

Never opened in the real app with real logins: Goals and Import sales, Visits due, the comment thread on
the profile's Visits tab, Where logged marks, Undo after deleting a customer with comments, the Customer
finder, and no reminder email or push has been sent.

## Where the rules live (never re-implement)

`dashboardFocus.ts`, `dashboardPeople.ts`, `repBreakdown.ts`, `src/utils/dashboardMatch.ts`,
`teamScope.ts`, `followUpList.ts`, `visitCadence.ts`, `salesGoals.ts`, `repSales.ts`, `visitLocation.ts`,
`visitComments.ts`, `visitForm.ts`, `visitSlots.ts`, `resourceList.ts`, `resourceForm.ts`, `modaTotals.ts`,
`customerQuickSearch.ts`, `calendarDates.ts`. Routes: `src/routes/visits.ts`, `visitComments.ts`,
`visitLocations.ts`, `customerResources.ts`, `visitCadence.ts`, `schedule` (`/api/schedule`), `/api/dashboard/*`,
`/api/sales-goals`. Screens: `src/features/dashboard/` (`visits/`, `resources/`, `followUps/`, `calendar/`,
`goals/`, `visitsDue/`, `components/`), `src/features/visits/`, `src/features/resources/`,
`src/features/location/`, `src/components/shared/visitComments/`, `src/components/shared/schedule/`.

## Design canvases (claude.ai artifacts)

Dashboard tabs — Visits, Resources, Follow-ups, Calendar `YVvwQh1LL7HC3rPnM2AW1X` · Dashboard + menu
opening `KsDZ3TUpkexMDGgTJaUNZb` · Dashboard customer search `7JSB6KcbPKb6a1ZPHjcuha` · Dashboard search with a
peek `Pei1RCubnrXnthu6S68DWb` · Dashboard People filter — branches inside `KThdThRAnAY2xGivwTZ4tM` ·
Follow-ups redesign canvas `5x7prJdkNJAKcViVbzeTbK` · Dashboard — current state with all changes
`91htHCTU4RJGAEkjNmc6zo` · Visit location stamp `Fiu5mUw8yn7ftVsEbHggRK` · Sales Dash — Rep Sales & Goals
`KZhMwDU6dzH8pgtGhCs66X` · Weekly Visit Targets `2x9HNqHf2CSxc4yvZXfUDB` · Visit comments
`Wxz43p6rjqfYhPZJd6eiMV` · Schedule activity form canvas `UZhEot9fsANGStM4yKyAaQ` · Sales Planner mobile
redesign `GumfdseBzFVABVrq5jAwMn` · Voice Assistant — Log a Visit `JLgHcE1NCdLBCJfj9cbZ8i` · Resources Redesign
Canvas `TSMaMjGbsD5o1WDD7CYUiu` · Moda counts from resources `RwLQGxLHFaVfpf8HiinAEk`. All at
`https://claude.ai/artifact/<id>`.
