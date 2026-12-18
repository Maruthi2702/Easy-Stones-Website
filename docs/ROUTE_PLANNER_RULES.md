# Route Planner: rules and guidelines, by panel

Sales → **Route Planner** (nav id `route_planner`, shown in the nav as **Map**, permission `view_route_planner`;
`src/features/routePlanner/`, page `RoutePlannerV2.tsx`). It is a **full-bleed Google Maps screen**, not a
tabbed page: the map is always there, a **left rail** holds the controls, and **one panel at a time** fills the
right-hand column. So this file is organised by **panel** (the Route Planner's equivalent of a tab):
**Filter · Plan day (Tools) · Customers · Schedule · Leads · the open customer**, plus the map and the rail.
`PanelKey = 'filter' | 'tools' | 'customers' | 'schedule' | 'leads'` in `usePanels.ts`; opening one closes the
others, so two can never be open at once and a new panel never has to close the others by hand.

**How to use this file.** Before adding, changing or removing anything on the Route Planner, read "Whole
screen", the heading of the panel you are touching, and the flows it opens, then check the change against each
"never / always / only" line. If the diff makes a line false, fix the line in the same commit.

**Source of truth.** This file is the by-panel reading of the Route Planner paragraphs of `CLAUDE.md` (Route
Planner: scoped reps, loaded per rep · Route Planner on a phone: Find new leads · Scheduling · Locations ·
Dates) and the code in `src/features/routePlanner/`. `CLAUDE.md` has the dates and owner quotes; search it for
the names in backticks. If the two disagree, `CLAUDE.md` wins and this file is fixed. Design canvases are at
the end. (There is no per-screen history file yet; the Route Planner's text in `CLAUDE.md` is short.)

Standing rules that apply here too: push to `main` only when told; migrations are applied on Render **before**
the push and the Lambdas are deployed after; ≥ 90 % coverage per pushed source file; **nothing on this screen
has been checked in a real browser with real logins, on a real iPhone / iPad, or against the real Google Routes
API unless a line says so**: say that in the answer. The map's behaviour cannot be proven by unit tests; the
pure rules can.

---

## Whole screen

**Who and what is offered** (`src/utils/routePlannerScope.ts`, shared by the server and the screen so what a
person is shown and what the server sends can't differ; tested)
- Decided by the **locations assigned in Users & Roles**, not by role name: an all-locations (`'*'`) login (start-up
  gives every administrator `'*'`) sees every rep and every customer; **anyone else sees the reps working at their own locations (and
  themselves), their customers, and the unowned ones at those locations ("Unassigned")**. A sales rep gets the
  same as a manager for now (the owner's call); narrowing it later is a change to `repsInScope` / `inScopePins`
  only. `UNASSIGNED` is the key a customer with no owning rep is filtered and loaded under.
- Server (`src/routes/customerMap.ts`, tested): `GET /api/customers/map?reps=<ids>,unassigned` sends only the
  named reps' pins (reps outside the scope return **nothing**), `/map/rep-counts` feeds the Filter's counts,
  `/map/:id` returns one customer's contact details (404 outside the scope).
- **A pin is slim**: phone, email, address and notes arrive only when a customer is opened. **Only the checked
  reps' customers are loaded** (ticking a rep fetches just theirs). Pins reload when stale or dirty
  (`pinsFreshness.ts`, `PINS_STALE_MS` = 10 min).

**No clustering, one rail, one open panel**
- **Every customer is its own always-clickable pin**: no marker clustering, no count badges (they made a
  customer hidden inside a cluster impossible to open).
- **The only way a day is built is the Plan day panel**: a **Radius** (dragged circle) or **Lasso** (freehand
  outline, smoothed) replaces `selectedIds` wholesale. There is no map-click "working circle".
- **One left rail** (`rail/RunDrawer.tsx`: Plan day, Customers, Schedule, Filter, Find leads, Locate, plus the
  phone bar's More). **Before adding a control, check that Plan day, Filter or the rail don't already cover the
  same ground**: this screen has a standing pattern of removing duplicate routes to the same information.
- Offsets for the staff header use `var(--app-header-h)`, never a hard-coded 82px.

**Location** (`src/utils/geolocationAccess.ts`)
- The map opens on the last known spot and **asks for the position as it opens** (the browser's or app's own
  prompt the first time), then follows it quietly, **only while the screen and tab are showing**. A refusal is
  remembered (`locationWasRefused`) so it doesn't ask on every visit; **only a tap on Locate asks again**. The
  permission itself is the browser's, not ours to keep.

**Saved filters** (`useSavedFilters.ts`): they load once and **save only on a real change** (`saveFilter`).
Saving the empty starting value before the real one loaded is what used to reset the rep ticks on every open.

**Shared pieces** (reuse, never rebuild): the open customer is the Customers tab's own **`CustomerDrawer`**
(shared; **a change to it changes both screens, check both**); scheduling is the shared
`ScheduleActivityForm` family (below); dates are the shared calendar; reps are the shared rep rule and
`RepFilterPicker`; location dropdowns are `LocationPicker`.

**Pin colours** (design: claude.ai artifact **Route Planner pin colours**): a three-way switch **Type | Last
visit | Due** (`pinColors`, saved as `routePlannerFilters.pinColors`). **Type** uses `TYPE_COLORS` (set A) in
`helpers.ts`; **Last visit** is recency; **Due** (`DUE_COLORS`, `dueVisits.ts`) only shows when the Visit
schedule has said who is due (`hasDueData`).

---

## Panel: Filter (`panels/FilterPanel.tsx`, `rail/FilterButton.tsx`, `useFilterView.ts`)

- Order of fields: **Sales reps** (`RepFilterPicker`) → **Level** (a multi-select dropdown under the reps,
  Level 1–4 with counts, `LevelFilterPicker`; pins carry `level`, **none counts as Level 3**; saved as
  `activeLevels`) → **Customer type** → **Days since last visit**, with the **Type | Last visit | Due** colour
  switch. A **Show N** button on the panel (phone: the sheet) says how many pins it leaves.
- The rep list is built from the scope rule above; counts come from `/map/rep-counts`.
- **Quick chips** on the map (`map/QuickChips.tsx`, `dueVisits.ts`): **Due this week · Overdue · Not planned ·
  Never visited**. "Due this week" = still to visit (overdue or due, not done); "Not planned" = of those, nothing
  on the calendar yet. Chips follow the Visit schedule's answer (`GET /api/visit-cadence/week`, laid on the pins
  as `pin.due`) and show only when there is due data.
- Never move the filter's saved state to a place that saves before it has loaded.

## Panel: Plan day (Tools) (`panels/ToolsPanel.tsx`, `useDayPlan.ts`, `useScheduleActions.ts`)

A **three-step panel: Pick · Order · Go** (`PlanStep`).
- **Pick**: draw a Radius or Lasso on the map (the armed gesture is `drawMode`; **leaving Tools disarms it**);
  the selection bar appears after a draw (`map/SelectionBar.tsx`). Stops can be removed from the list.
- **Plan my day** (`planMyDay.ts`, pure, writes nothing): suggests customers the **Visit schedule says are due**
  (overdue first), close together and close to where the rep is, as many as fit between the start time and
  **5:00 PM** (`DAY_ENDS_AT`), **at most 12** (`MAX_SUGGESTED_STOPS`), no hop over 25 miles (`MAX_HOP_MILES`).
  When the schedule says nothing about any customer (an untracked branch or a login that can't read it) the
  **oldest visits stand in** (never visited, then 90+ days). The result is an ordinary selection: reorderable,
  removable, bookable. The 5 PM check asks Google for road legs once (`fitByRoad`, `map/roadLegs.ts`); with no
  answer the straight-line suggestion stands; a second press while it runs is ignored. It trims from the **end** of
  the route, not the least urgent stop (a known limit).
- **Order**: the best driving order, with **Re-optimize** (enabled only after the stops were moved by hand) and a
  hand reorder. The line and **road distance / time** come from the Routes API in the same call that draws the
  line (`useDirections`, `roadSummary.ts`: `roadSummary`, `roadDay`): **wording says "by road" only when it is**;
  straight-line figures are the fallback when Google hasn't answered. Calendar times and the "Stop N · X mi from
  previous" note follow the road legs (`onScheduleDay(roadDay)`).
- **Go**: **Start route** opens Google Maps in **legs** that join end to end (`startRoute.ts`): a link takes an
  origin, a destination and at most **9 waypoints** between them (`MAX_POINTS_PER_LEG` = 11). When the day starts
  from where the rep is, the first leg leaves its origin out, which Google reads as "the phone's own location now".
  **Schedule** is inline in the panel (`AreaScheduleSection`: date, start, minutes per stop, summary, "Put N stops
  on <date>"); it books the day on the calendar and can replace what is already planned
  (`replaceExisting`, `onClearPlannedDay`).
- Calendar entries already on the chosen day can be drawn on the map (**booked-day markers**, `bookedStops.ts`).
- Time at each stop stays the rep's setting. Straight-line vs road figures: see "Order".

## Panel: Customers (`panels/CustomersPanel.tsx`, `customerList.ts`)

- A searchable directory over the **full `pins` list**, unfiltered by Filter / Tools. Search matches name, city and
  rep. Sort: **name · nearest** (only when the rep's position is known) **· longest since a visit · due first**
  (only when the Visit schedule has said who is due; the sort falls back to name when its prerequisite
  disappears). It shows a page at a time (`CUSTOMER_PAGE`). A row opens the customer panel; closing it brings the
  list back (`returnPanel`).
- Sorting and matching are `searchCustomerPins` (`helpers.ts`), kept pure and tested.

## Panel: Schedule (`panels/SchedulePanel.tsx`)

- The rep's **calendar and scheduled visits** beside the map, with add / edit through the **shared schedule
  form** (`ScheduleActivityForm`, see Scheduling below); `useScheduleData` / `useScheduleActions` hold the data
  and writes. A new entry carries its own `_id`, so a repeat POST answers 200 `alreadySaved`.

## Panel: Leads (`panels/LeadsPanel.tsx`, `AreaLeads.tsx`, `useLeadSearch.ts`, `leadsPanelRules.ts`)

- **Find new leads** searches Google Places for what the map shows. **Presets** (`LEAD_PRESETS`) are one tap for a
  customer type; results are listed **nearest first**; a saved lead stays on the list as **Saved**.
- **Save as lead** (the **+**) creates the lead as a **New Lead** customer, the same as the Tools panel's list;
  the new customer pin replaces the lead pin (`leadMatch.ts`, `leadsInShape.ts`).
- Places returns **at most 20 places**, so a map no wider than 10 miles searches what is on screen and a wider
  one searches a **10-mile box around the map's centre** (`searchAreaFor`, `SEARCH_STEPS = [10, 25, 50]`,
  `boxAround`). **The rep is never asked to zoom.** **Search wider** fits the next step (25, then 50 mi) and
  stops being offered at 50.
- Desktop and tablet keep `LeadSearchControl` and this panel; the phone has its own screen (below).

## Panel: the open customer (`customer/OpenCustomerPanel.tsx`, `MapActions.tsx`, `ScheduleVisitSheet.tsx`)

- The panel is `CustomerDrawer` (shared with the Customers page). It **fetches the full record itself** with the
  full-profile switch; `/map/:id` is only for a login without Full profile. **What the map adds is `MapActions`**
  in the drawer's `mapSection` slot: last-visit age, the stop or booking, **Add to calendar / Remove /
  Reschedule**, **Add visit**, **Add resource**. The drawer's ↑↓ steps through the day's route stops when the
  customer is on a planned day, and is absent otherwise.
- **Add visit / Add resource here must carry a location reading** (`useLocationReading`, `loggedFrom`; see
  `docs/DASHBOARD_RULES.md`).
- **Add to calendar** opens `ScheduleVisitSheet` (a FormModal with the shared DatePicker: Tomorrow / Next week /
  In 2 weeks, the first free start that day, what is already booked; `src/utils/visitSlots.ts`, tested). It books
  that day or moves the existing entry (`PUT /api/schedule/:id`). **Never build a fourth schedule form.**
- Desktop panel width is 460px (`PANEL_WIDTH` in `usePanels.ts`, echoed in `MapActions.css`'s
  `.cl-drawer.rpv2-host`: **the two move together**).

## Flow: Scheduling rules (shared)

- Overlaps, the same customer twice in a day, a start already past and a full day **warn and never block**. A new
  visit is **30 minutes**; a booking with no end time counts as 30. The form opens on today until 6 PM, tomorrow
  after (`defaultVisitDate`); the start is the first free slot between 9 and 5 (`earliestStart`). The server
  checks every write (`scheduleRecord.ts`: real times, end after start, a known type; PUT can't change `userId`
  or `source`).
- Dates: only the shared pickers (`src/components/shared/calendar/`); the week starts on **Sunday**; never a
  native date input or a hand-rolled week.

## On a phone (under 640px)

- **The phone bar is icons plus a three-line More menu** (`rail/MoreMenu.tsx`: **Find new leads**, **Live
  traffic**; **a new map option is another row there**). Panels are **bottom sheets** (`sheetSnap.ts`,
  `SheetHandle.tsx`). On a phone the customer panel leaves a strip of map at the top (`.cl-drawer.rpv2-host`).
- **Find new leads on a phone** (`leadsPhone/`: `LeadsPhone.tsx`, `useLeadsPhone.ts`, `leadsPhoneRules.ts`;
  design: claude.ai artifact **Find new leads on a phone**): a search bar **fixed to the top** of the screen (16px,
  Enter says Search), recent searches while it has focus, and a **bottom sheet** (peek → pull up) of results. It
  works over the page's one lead search (`useLeadSearch`). **Results are numbered nearest the map's centre first
  and the pins wear the same numbers** (`numberedLeadIcon`, `MapCanvas`'s `leadPins`). A row has **Call** and
  **+**; tapping a row or pin opens the lead's card (Call, **Directions in plain Google Maps**, Save as lead).
  The search panel and list heading say whether it searched "10 mi around the map centre" or "this map area";
  after a pan or zoom a **Search this area** pill re-runs it; a failed search has its own sheet.
- Every phone pop-up or sheet follows `CLAUDE.md` → Phones: pop-ups, sheets and the iPhone keyboard (pinned to
  the screen, page locked, 16px text boxes, never sized from `visualViewport`).
- **Never tried on a real iPhone**: the keyboard with the lead search bar, the sheet's handle drag, the Search
  this area pill, press behaviour on pins, and the sheets over the map.

---

## Not built / open (do not assume)

Saved-leads list on the phone sheet; a "Today's route" chip; a Due filter in the Customer List (the Route Planner
has its own chips); rail / phone-bar text labels; a choice of start point; Plan my day picks stops by straight-line
estimates (the road check only trims the end of the route); the Routes API leg fields' billing tier is unchecked;
the planner's "Open in" choice is not used by the phone lead card's Directions.

Never checked in a real browser, on a real phone or iPad, or against the real Routes API: Plan my day's road check,
road distance / time on Order, the booked-day markers, Start route's legs, the lead search on a phone, and the
rep-scope rules with real logins (a director, a manager, a rep).

## Where the rules live (never re-implement)

`src/utils/routePlannerScope.ts`, `src/utils/routePlan.ts` (great-circle distance, point-in-polygon, stop ordering
and scheduling), `src/utils/visitSlots.ts`, `src/utils/geolocationAccess.ts`, `src/utils/visitCadence.ts` (what is
due); in the feature `helpers.ts` (`TYPE_COLORS`, recency, `searchCustomerPins`), `planMyDay.ts`, `roadSummary.ts`,
`startRoute.ts`, `dueVisits.ts`, `bookedStops.ts`, `pinsFreshness.ts`, `leadsPanelRules.ts`, `leadsPhone/leadsPhoneRules.ts`.
Routes `src/routes/customerMap.ts` (`/api/customers/map`), `/api/schedule`, `/api/visit-cadence/week`. One hook per
job: `useSavedFilters`, `useMapPins`, `usePanels`, `useDayPlan`, `useScheduleData`, `useScheduleActions`,
`useLeadSearch`, `useDueVisits`, `useMyLocation`, `useRoster`.

## Design canvases (claude.ai artifacts)

Route Planner pin colours `BQ5XYqB2SjbnbgjLYSbnyh` · Find new leads on a phone `4cQPkTME848RD4sULAAdQC` · Route
Planner audit `NNGhDhxz4LfJzXSBUHiWbm` · Schedule activity form canvas `UZhEot9fsANGStM4yKyAaQ`. All at
`https://claude.ai/artifact/<id>`.
