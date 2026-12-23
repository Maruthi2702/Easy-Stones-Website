# Dashboard inventory: screens, workflows, APIs (2026-12-23)

Sales → **Dashboard** (`/sales?tab=dashboard&dtab=<tab>`). Source of rules: `docs/DASHBOARD_RULES.md`. This file maps what
exists today so the issue register and the plan can point at it. Everything here was read in the code on branch
`claude/project-thread-g0qy6v` (main at `e877718`); the "Seen" column says whether the screen was also opened in a local
production build with synthetic data (see README → How this was checked).

## Stack in one paragraph

React 19 + Vite SPA (`src/features/dashboard/`) inside the Sales shell (`src/pages/SalesPage.tsx`, one 542 KB lazy chunk),
Express routes in `server.ts` served from AWS Lambda (`src/lambda/modules.ts`, the `sales` module), Postgres on RDS through
drizzle (`src/db/customers/dashboard.postgres.ts`), live updates over a WebSocket (`customer_update` events → a 2 s debounced
reload in `useDashboardData`). Shared UI: `FormModal`, `Pagination`, `DashboardSearch`, `LocationFilter` (the Filters panel),
`PeopleField`, `RowMenu`, `DatePicker`.

## Screens and states

| # | Screen / window | Main files | Opened from | Seen locally |
|---|---|---|---|---|
| S1 | **Header** (title, date, "Showing …", range bar / phone range sheet, Find a customer, Filters, ⋯) | `DashboardHeader.tsx`, `DashboardStats.tsx` (`DashboardRange`, `RangeFilterGroup`) | every tab | Yes, 6 widths |
| S2 | **Tiles** (Sales visits · Resources · Follow-up · Calendar; they are also the tab switch) | `DashboardStats.tsx` | every tab | Yes |
| S3 | **Visits tab: List** (opened "story" row, View / Edit / ⋯, pager) | `visits/VisitsPanel.tsx`, `components/VisitsFocusList.tsx` | tile 1, default tab | Yes, 6 widths |
| S4 | **Visits tab: By rep** table | `components/RepBreakdownTable.tsx`, `repBreakdown.ts` | Filters → Show visits as | Yes, 1440 |
| S5 | **Visits tab: Goals** (table, twelve months, Set goals, Import sales) | `goals/*` | Visits \| Goals switch | No (needs goal data; code only) |
| S6 | **Aside**: Today timeline, Visits due, Follow-ups panel | `components/DashboardAside.tsx`, `visitsDue/VisitsDuePanel.tsx` | Visits tab | Yes |
| S7 | **Resources tab** (table ≥ 640px, cards by week on a phone, ⋯ export) | `resources/ResourcesPanel.tsx`, `ResourceRows.tsx` | tile 2 | Yes, 6 widths |
| S8 | **Follow-ups tab** (due list, tick / snooze / reopen, notices) | `followUps/FollowUpsPanel.tsx`, `FollowUpRows.tsx`, `useFollowUps.ts` | tile 3 | Yes (empty list only; see ISSUES T-1) |
| S9 | **Calendar tab** (Sales Planner: Day / Week / Month, stop menu, phone timeline) | `calendar/CalendarPanel.tsx` → `features/salesPlanner/*` | tile 4 | Yes, 6 widths |
| S10 | **Find a customer** (header field on desktop, sheet on phone, Ctrl/⌘ K) | `components/CustomerFinder.tsx`, `HeaderCustomerSearch.tsx`, `CustomerSearch.tsx` | 🔍 | Yes, 390 and 1440 |
| S11 | **Filters panel** (range, Show visits as, People, Where logged) | `LocationFilter`, `PeopleField`, `WhereLoggedField` | funnel | Yes, 390 and 1440 |
| S12 | **+ speed dial** (Add visit / Add resource / Schedule activity) and the voice mic | `components/DashboardAddButton.tsx`, `features/voiceAssistant` | + | Yes (menu); voice not (app-only) |
| S13 | **View visit** / **Edit visit** / comments | `components/VisitViewModal.tsx`, `features/visits/*` | row actions | No (code only) |
| S14 | **Add visit / Add resource** forms | `features/visits/*`, `features/resources/form/*` | + | No (code only; needs location reading) |
| S15 | **Schedule activity** form | `components/shared/schedule/ScheduleActivityForm.tsx` | + / Visits due / Calendar | No (code only) |
| S16 | **Delete check** (visit / resource) | `features/salesShell/deleteCheck.ts`, `SalesModals.tsx` | row ⋯ | No (code only) |
| S17 | **Leads** (Customers' partner sheet rendered under the tiles) | `renderLeads()` from SalesPage | only `?dtab=leads` | No |

States captured locally (synthetic data): data, empty (Visits, Follow-ups), loading (Visits, a request held 60 s), error
(every `/api/dashboard/*` answering 500), opened row, Filters open, + menu open, range sheet (phone), Find a customer, By rep,
search on a later page. Not captured: Goals with data, View / Edit / Add forms, delete, the voice sheet, a permission-denied
login, dark mode, 200 % text.

## Who sees what (from `docs/DASHBOARD_RULES.md`, checked against the code)

| Role switch | Effect on the Dashboard |
|---|---|
| `view_dashboard` | Required by all five `/api/dashboard/*` reads; without it the page is not offered |
| none of the Visits view switches | Own work only; no People field, no By rep |
| `view_branch_visits` | Their team (by the rep's branch, never the customer's); People field with branch headings |
| `view_all_visits` | Everyone; branches as headings |
| `view_team_calendar` | Calendar, Calendar tile, Today panel follow People |
| `add_visits` | + menu's Add visit / Add resource, Today-stop menu adds |
| `edit_*` / `delete_*` (own / branch / all) | Edit and ⋯ Delete on rows (`canModifyVisit`, `canDeleteVisit`) |
| `see_visit_locations` | Where logged filter, On site column, location columns in exports |
| `view_goals` / `view_team_goals` / `set_sales_goals` | Visits \| Goals switch; the server decides rows |
| `view_customers` (+ full profile) | Find a customer; opening the profile vs the basic card |
| `comment_on_visits` | Write comments on a visit |

## Workflows (end to end)

1. **Morning check**: open Dashboard → tiles (Today) → Today timeline → Visits due → Follow-ups panel → tap a stop's ⋯ →
   Directions / Add visit. 6 API reads on open (README → Performance).
2. **Log a visit**: + → Add visit → (location reading) → customer, type, notes, outcome, follow-up → Save (form closes at
   once; server confirms; a failure reopens the form). Live event → dashboard reload after 2 s.
3. **Review the team (manager)**: Filters → People (branch heading All) → Show visits as By rep → click a rep → their list.
4. **Clear follow-ups**: Follow-up tile → tick / snooze / What happened → tile count updates.
5. **Plan the week**: Calendar tile → Week → + on a day or Visits due → Plan visit → Schedule activity form.
6. **Find a customer**: 🔍 or Ctrl/⌘ K → type → pick → profile (✕ returns to the Dashboard).
7. **Export**: Visits ⋯ → Export this view to Excel; Resources ⋯ → Export this view / all.
8. **Goals (manager)**: Visits \| Goals → table → row arrow → twelve months; Set goals; Import sales (3 steps).

## APIs the Dashboard calls

| Endpoint | Called when | Server work (Postgres) | Notes |
|---|---|---|---|
| `GET /api/dashboard/stats?timeRange&localDate&reps` | load, range / People change, every live event | `dashboardRollups` (4 counts) **plus a full all-time follow-up read** (`loadDashboardVisits('followup', all)`) | P-1 |
| `GET /api/dashboard/visits?timeRange…` | same | visits in range + their follow-up history | client filters, sorts and pages |
| `GET /api/dashboard/visits?timeRange=all&filterType=followup` | same (only used for By rep) | **every visit in scope, all time**, with history | P-1, P-2: the biggest payload |
| `GET /api/dashboard/followups/panel` | same | every visit in scope (Today: from today on), picks ~6 | P-1 |
| `GET /api/dashboard/resources` | same, except visit-only live refresh | resources in range | no index on uploader or date |
| `GET /api/dashboard/followups?status` | Follow-ups tab open / refresh | **every visit in scope, all time**, then filtered in JS | P-1 |
| `GET /api/schedule?start=-1 month&end=+1 month[&scope=team]` | load, People change | schedules | only today's count is used on the Visits tab |
| `GET /api/visit-cadence/week?reps` | Visits tab mount (and every return to it), By rep | cadence | refetched on each tab return |
| `POST /api/customers/visit-comments/counts` | Visits list page | counts | — |
| `POST /api/visit-locations` | Where logged filter / By rep, in calls of 500 | readings | only with the switch |
| `GET /api/sales-goals?year` | Goals | goals + uploaded sales | — |
| `PATCH /api/customers/:c/visits/:v/follow-up` | tick / snooze / reopen / note | one visit | emits `customer_update` |
| Visit / resource / schedule writes | forms | see CLAUDE.md "Saving a visit", "Scheduling" | — |
