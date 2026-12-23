# Dashboard issue register (2026-12-23)

**Severity**: P0 = security, data loss or a blocked core workflow · P1 = major usability, reliability or performance problem ·
P2 = maintainability and polish.
**Evidence**: **Verified** = reproduced in a local production build (synthetic data, mocked API, headless Chromium) or measured
in the local query bench; **Code** = read in the code, the mechanism is certain but it was not run; **Suspected** = likely from
the code, needs a check in the real app or against production data.

No P0 was found. Access control was read for all five dashboard reads (`dashboardPeopleOf` narrows on the server; `?reps=`
can only narrow) and matches `docs/dashboard-readiness.md`; it was not re-tested with real logins.

Screenshot names refer to `screenshots/current/` (raw) and `screenshots/annotated/` (marked up).

## Performance

| ID | Sev | Evidence | Issue | User impact | Files | Proposed fix |
|---|---|---|---|---|---|---|
| ISS-P-01 | **P1** | Verified (bench) + Code | The "follow-up" read (`filterType=followup`) returns **every visit in the viewer's scope for all time**, not just visits with a follow-up; follow-up rules then run in JavaScript. It runs **3 times on every dashboard load / range change / live update** (stats, the By rep list, the panel) and again on the Follow-ups tab. Bench, 20,000 visits, viewer sees everyone: 20,000 rows, 11 MB JSON, 800 ms in PGlite, of which 5,951 are follow-ups and 56 are in Today's view. Team of 10: 6,670 rows, 3.7 MB, 252 ms. | Slow first paint and slow range changes that grow with history; Lambda memory/time; phones on cell data download MBs | `server.ts` (`/api/dashboard/stats`, `/visits`, `/followups/panel`, `/followups`), `src/db/customers/dashboard.postgres.ts` (`dashboardVisits`), `useDashboardData.ts` | Filter in SQL to rows with a follow-up (`follow_up <> '' or follow_up_date is not null`); compute counts in SQL; read once per request and share between stats and panel; see PERFORMANCE.md steps 1–3 |
| ISS-P-02 | **P1** | Verified (local build) + Code | The browser downloads the all-time follow-up list on **every** load, range change and live event, only to build By rep — also for reps who can't see By rep (`canPickPeople` false) and when By rep isn't open. Locally it was 70 % of the dashboard's API bytes (80 KB of 113 KB with 120 days of synthetic data for one rep). | Wasted data and time on every open, mostly on phones | `useDashboardData.ts` (`fetchDashboardData`) | Ask for it only while By rep is open, or have the server return By rep counts (`/api/dashboard/by-rep`) |
| ISS-P-03 | P1 | Suspected (scale) | The follow-up history query sends one bound parameter per visit id (`in (…)`). Postgres caps a statement at 65,535 parameters, so a viewer whose scope holds more visits than that would get an error instead of the dashboard. | Dashboard fails to load for admins once history passes ~65k visits | `dashboard.postgres.ts` | Fixed by ISS-P-01 (far fewer ids); also use `= any($1::text[])` with one array parameter |
| ISS-P-04 | P1 | Verified | No request is cancelled when a newer one starts. Three quick range clicks sent **15** dashboard requests (5 per click, including 3 all-time follow-up reads); answers are discarded on arrival, but the server still does the work. | Server load spikes when people click around; slower answers for everyone | `useDashboardData.ts` | `AbortController` per fetch generation; debounce range/People by ~150 ms |
| ISS-P-05 | P2 | Code | `/api/dashboard/visits` rows carry fields the list never shows (`managerComment`, `headquartersComment` from the retired boxes, full `followUpHistory`), and the list is paged in the browser after the whole range is downloaded (90 days / All / YTD can be thousands of rows). | Larger payloads, slower long ranges | `dashboard.postgres.ts`, `useDashboardData.ts` | Server-side paging + search for the Visits list (keep By rep / counts on the server); drop unused fields |
| ISS-P-06 | P2 | Code | Missing indexes for the dashboard's shapes: visits are scoped by `coalesce(created_by_id, created_by_customer_id)` (no index matches the expression), resources by `uploaded_by_id` and the resource day (no index). The bench used `visits_date_idx` and filtered the rest; fine at 20k rows. | Grows with data | `src/db/schema/customers.ts` | After ISS-P-01, check `EXPLAIN ANALYZE` on RDS with real row counts; add an expression index `(coalesce(created_by_id, created_by_customer_id), visit_date)` and `resources (uploaded_by_id, resource_date)` only if the plans show sequential scans |
| ISS-P-07 | P2 | Verified (local build) | The Dashboard loads ~2 MB of JS/CSS (87 files) on first open: `SalesPage` 542 KB + a 430 KB shared chunk (`logFormat-*.js`) + 325 KB CSS. | Slower first open on phones | `vite.config.ts`, `SalesPage.tsx` | Run a bundle visualizer, find what the 430 KB chunk holds, lazy-load what the Dashboard doesn't draw on open |
| ISS-P-08 | P2 | Verified | Returning to the Visits tab refetches Visits due (`/api/visit-cadence/week`) every time (the panel remounts). | Small, repeated | `VisitsDuePanel.tsx`, `api/visitCadence.ts` | Keep the last answer per key and refresh on the data version only |
| ISS-P-09 | P2 | Code | The schedule read covers −1 to +1 month just to count today's stops on the Visits tab. | Small | `useDashboardData.ts` (`fetchSchedules`) | Ask for today (or the week) on the Visits tab; the Calendar keeps its own reads |

## Reliability and correctness

| ID | Sev | Evidence | Issue | User impact | Files | Proposed fix |
|---|---|---|---|---|---|---|
| ISS-REL-01 | **P1** | Verified (`A3-error-phone.png`) | **Any one failed read hides the whole dashboard**: tiles, the open tab and its lists are all replaced by the error card (`!loadFailed && …`). A failed calendar read or follow-up panel read blocks the Visits list. The message also repeats a word: "Couldn't load summary totals, follow-ups, resources, visits and resources." | A small outage becomes a blank page; the rep can't log or review anything until Retry works | `DashboardPage.tsx`, `useDashboardData.ts` (`loadError` labels) | Show each part's own error inline (tile shows "—" with a retry icon; the list keeps the last data with a banner); retry only the failed part; fix the label |
| ISS-REL-02 | P2 | Code | Delete failures use the browser's `alert()`; if the customer id is missing the dialog stays in "Deleting…" forever (`isDeleting` never reset). | Stuck dialog; native alert inside the iOS app | `features/salesShell/deleteCheck.ts` | Show the error in the dialog; reset `isDeleting` on every exit |
| ISS-REL-03 | P2 | Code | Export visits has no failure handling (an error in the lazy `xlsx` import or the locations read is unhandled); Export all resources uses `alert()`. | Silent failure / native alert | `useDashboardData.ts` | Toast with the reason; disable the item while exporting |
| ISS-REL-04 | P2 | Suspected | The header date and "Today" are computed when the page renders; the range is not re-read after midnight, so a dashboard left open overnight shows yesterday as Today until something reloads it (the Sales Planner got this fix on 2026-12-22, PR #24). | Wrong day's numbers on a tablet left open | `DashboardHeader.tsx`, `useDashboardData.ts` | Reuse the planner's day-change tick (`useNow`) to refetch when the local date changes |
| ISS-REL-05 | P2 | Code | `?dtab=leads` renders the Customers partner sheet under the tiles with no tile selected; the rules file says it is undocumented. | Confusing dead end from an old link | `useDashboardData.ts` (`DASHBOARD_TABS`) | Redirect `leads` to the Multifamily Leads / partner page, or drop it from `DASHBOARD_TABS` |

## Usability and workflow

| ID | Sev | Evidence | Issue | User impact | Files | Proposed fix |
|---|---|---|---|---|---|---|
| ISS-UX-01 | **P1** | Verified (`A2-search-on-page-4.png`) | **Searching while on a later page shows an empty list.** On page 4 of 30 days, typing "Pinecrest" said "17 of 17" in the box, "No visits for this period." in the list and "Showing 17–17 of 17" in the pager. The Visits search doesn't reset the page (Resources' does). | Reps think the visit is missing | `VisitsPanel.tsx` / `DashboardPage.tsx` (`onSearchChange`) | Reset to page 1 on search (the rule in CLAUDE.md → Pagination); empty text "No visits match …" when a search is on |
| ISS-UX-02 | **P1** | Verified (`probe-pager-scroll.mjs`) | Changing page doesn't scroll back to the top: the pager calls `window.scrollTo`, but the dashboard scrolls inside `.sales-dashboard-v2`. After Next page the view stayed at the bottom of the new page. | People land at the end of page 2 and miss its first 45 rows | `VisitsPanel.tsx` (and Resources / Follow-ups pagers) | Scroll the list's own scroll container (or the list heading `scrollIntoView({ block: 'start' })`) |
| ISS-UX-03 | P1 | Code + Verified (screens) | The four tiles are the tab switch, but they read as numbers: they are toggle buttons (`aria-pressed`) with no tab semantics, they mix the range ("Today", "Last 30 days") with a fixed "Today" calendar count, and the selected one is only a faint tint. New staff don't discover that tapping "Resources" changes the page below. | Navigation is unclear; screen readers hear four toggles | `DashboardStats.tsx` | A labelled tab bar under the header (Visits · Resources · Follow-ups · Calendar, with the count as a badge) and the summary numbers as a separate row; `role="tablist"` / `tab` / `tabpanel` |
| ISS-UX-04 | P1 | Verified (`A5-calendar-desktop.png`) | On the Calendar tab the dashboard's range bar (Today / 7 / 30 / 90 / YTD) stays in the header but changes nothing in the calendar, which has its own Day / Week / Month, its own "Today" and its own date picker. | Two date controls and two "Today"s on one screen | `DashboardHeader.tsx` | Hide the range bar on the Calendar tab (it already does on phones) |
| ISS-UX-05 | P1 | Verified (`A1`, `A4`) + Code | Visit rows show the type's **stored name**, not the label managers set: "Follow up Notes", "Scheduled in Person Sales Meeting" instead of "Follow-up notes", "Scheduled in-person sales meeting"; a renamed type keeps its old name here. The search box also matches the stored name. | Inconsistent wording; renames in Admin → Visit Types look broken | `VisitsFocusList.tsx` (`visit.purpose`), `useDashboardData.ts` (search) | Map through `useVisitTypes()` (`label` by `name`), as the forms do |
| ISS-UX-06 | P2 | Verified (`A1`, `A4`) | The first visit is always opened in full; on a phone it fills the screen and only one visit shows above the fold. | More scrolling to scan the day | `VisitsFocusList.tsx` (`openId` default) | Open nothing by default on phones (≤ 640px); keep it on desktop or make it a setting |
| ISS-UX-07 | P2 | Verified (`visits-byrep-1440.png`) | "List / By rep" is a view, but it lives inside Filters, where it changes what the gold "filter on" dot means. | Managers don't find By rep | `DashboardHeader.tsx` | Put List \| By rep beside Visits \| Goals in the card header |
| ISS-UX-08 | P2 | Code | Visits search covers customer, contact, notes and the type's stored name only — not outcome, follow-up text, the rep's name or the type's label — though rows show all of them. | "Why doesn't it find it?" | `useDashboardData.ts` | Search the fields the row shows (one rule in a small tested helper) |
| ISS-UX-09 | — | **Withdrawn 2026-12-23** | ~~The fixed round + covers the last content on screen.~~ Re-checked scrolled to the bottom at 390 and 1440: the page already has 96px of room under the last row and nothing is covered. The screenshots caught rows passing under the button mid-scroll, which is expected. | None | — | None needed |
| ISS-UX-10 | P2 | Code | Delete gives no Undo and reloads every list instead of removing the row. | Slower, riskier | `deleteCheck.ts` | Remove the row at once, show "Deleted · Undo" for a few seconds (the server already keeps backups for customers; visits would need it) |

## Accessibility

| ID | Sev | Evidence | Issue | User impact | Files | Proposed fix |
|---|---|---|---|---|---|---|
| ISS-A11Y-01 | **P1** | Verified (keyboard probe + `probe-focus-*.png`) | **No visible keyboard focus** on most controls: of the first 25 Tab stops on the Visits tab, 18 draw no outline or ring — the range buttons, Filters, ⋯, all four tiles, visit rows and row actions. (Corrected 2026-12-23: the search box does draw a ring, `.dsx:focus-within`.) | Keyboard users can't see where they are (WCAG 2.4.7) | `DashboardFocus.css`, `CustomerSearch.css`, row CSS | One `:focus-visible` ring token for the dashboard (2px gold outline + offset) |
| ISS-A11Y-02 | P1 | Verified (axe) | Low contrast: ended stops' second line in the Today panel (7 nodes), the planner's "Missed" flag, Find a customer's hint text (8 nodes). | Hard to read in sun / for low vision (WCAG 1.4.3) | `DashboardFocus.css`, `SalesPlanner*.css`, `CustomerSearch.css` | Darken to ≥ 4.5:1; fade the dot and time, not the words |
| ISS-A11Y-03 | P2 | Verified (axe) | The Today timeline's `<ol>` holds the red NOW row, which is not an `<li>`; Find a customer's listbox has a child without the required role. | Screen readers announce the list wrongly | `DashboardAside.tsx` (`NowRow`), `CustomerFinderList.tsx` | Make NOW an `<li aria-hidden>` (or a separator `li`); fix the option roles |
| ISS-A11Y-04 | P2 | Code | The phone range sheet is `aria-modal` but doesn't move focus in, trap it, close on Esc or return focus; the loading tiles show "…" with no `aria-busy`. | Keyboard / switch users get lost | `DashboardStats.tsx` | Reuse the form template's sheet (`.fm-sheet`) focus handling |
| ISS-A11Y-05 | P2 | Verified (target sizes) | Customer names in the Today panel are 22px tall targets; the planner's stop names 17px. | Hard to tap (WCAG 2.5.8 asks 24px) | `DashboardFocus.css`, `SalesPlannerWeek.css` | 44px rows on touch, ≥ 24px on desktop |
| ISS-A11Y-06 | — | **Withdrawn 2026-12-23** | ~~React warns about a missing `key` in `DashboardAside`.~~ The warning came from the audit's own test data (rows without an `id`); real rows carry one. | None | — | None needed |

## Mobile and responsive

| ID | Sev | Evidence | Issue | User impact | Files | Proposed fix |
|---|---|---|---|---|---|---|
| ISS-M-01 | P2 | Verified (`A4`, `A6`) | At 390px the search placeholder is cut ("Search custom"); at 320px "Goals" is cut to "Go", the search to "Search cu", and "FOLLOW-UP" wraps. | Looks broken on small phones | `DashboardFocus.css`, `DashboardSearch` | Phone: title row = Visits \| Goals; search on its own full-width row with a short placeholder ("Search visits") |
| ISS-M-02 | P2 | Verified | No horizontal page overflow at 320, 375, 390, 768, 1024 or 1440 on any tab (good). Long names truncate with "…" in the Today panel and planner cards. | — | — | Keep; check after any change |

## Code quality

| ID | Sev | Evidence | Issue | Files | Proposed fix |
|---|---|---|---|---|---|
| ISS-CODE-01 | P2 | Code | `useDashboardData.ts` (724 lines) holds fetching, request racing, live-refresh debouncing, client filtering/sorting/paging, By rep, exports and URL state. Hard to change one part safely. | `useDashboardData.ts` | Split by job: `useDashboardQuery` (range/People/URL), `useDashboardReads` (fetch + abort + errors per part), `useVisitList` (search/sort/page), `dashboardExports.ts` |
| ISS-CODE-02 | P2 | Code | Dead code: `dashboardDateRangeStart` and the `isFromBackend` / `userMatch` fallbacks are always bypassed (the lists are always the server's); `dashboardLocation*` and `handleDashboardLocationChange` are inert (the rules file lists this as a cleanup due). | `useDashboardData.ts`, `DashboardHeader.tsx`, panels | Remove; keep the behaviour tests green |
| ISS-CODE-03 | P2 | Code | The same date-window block (`localDate` → `startOfTargetDay` … `dashboardRangeDates`) is copied in three routes, and the follow-up read is called four times with the same arguments. | `server.ts` | One `dashboardWindow(req)` helper and one request-scoped follow-up read; move the five routes to `src/routes/dashboard.ts` like the other areas |
| ISS-CODE-04 | P2 | Code | Visit date parsing for sorting handles `M/D/YYYY` strings that the Postgres reader never returns. | `useDashboardData.ts` | Sort on the server's order (already `visit_date desc, created_at desc`) |

## Testing gaps (not issues in the app)

- T-1: The Follow-ups tab was only seen empty locally (the synthetic mock didn't reproduce the due-date rules). Its rules are
  covered by `followUpList.test.ts`.
- T-2: Goals, View / Edit / Add visit, Schedule activity, delete and the voice sheet were reviewed in code only.
- T-3: Nothing here was run against production data or with real logins; no real phone; no dark mode; no 200 % text.
