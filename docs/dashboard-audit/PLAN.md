# Dashboard: proposed structure, phased plan, acceptance criteria, checks (2026-12-23)

**Phases 1 and 2 are built** (2026-12-23, branch `claude/project-thread-g0qy6v`, not merged; results in PERFORMANCE.md "After" and ISSUES.md). Phases 3–5 are not built. Each phase starts only after Krish approves, and each phase is its own branch and pull request (AUTO_DEPLOY
is on: a merge to `main` deploys to AWS at once, so nothing merges without his word).

## Design direction (what the redesign keeps and changes)

Keeps: one header, one time range, one +, one search box, the People filter by the rep's branch, the Today / Visits due /
Follow-ups aside, the story card for a visit, the form template, the Sunday week, the existing colours and type.

Changes (see the prototype for every screen and state):

1. **A real tab bar** under the header: Visits · Resources · Follow-ups · Calendar, each with its count as a badge
   (`role="tablist"`). The four summary numbers stay as a slimmer row above it on desktop and become part of the tab bar on
   phones. Fixes ISS-UX-03.
2. **The range bar hides on Calendar** (ISS-UX-04). Calendar keeps Day / Week / Month.
3. **List | By rep moves out of Filters** beside Visits | Goals (ISS-UX-07). Filters keeps People, Where logged, and the range
   on phones.
4. **Visit rows collapsed by default on phones**, with the type label, rep, time and a one-line note preview; tap opens the
   story card (ISS-UX-06, UX-05).
5. **Errors per part, never a blank page** (ISS-REL-01): a failed tile shows "—" and a small retry; a failed list keeps the last
   data with a banner.
6. **Skeletons per part** instead of "…" and "Loading…".
7. **One focus ring** for every control (ISS-A11Y-01) and contrast fixes (ISS-A11Y-02).
8. **Search on its own row on phones** with a short placeholder (ISS-M-01); search resets the page and says "No visits match"
   (ISS-UX-01); the pager scrolls the list to its top (ISS-UX-02).
9. Bottom padding under the + (ISS-UX-09).

## Proposed file structure

Files to **create**:

| File | Why |
|---|---|
| `src/routes/dashboard.ts` (+ `dashboard.test.ts`) | Move the five `/api/dashboard/*` routes out of `server.ts` (the code-layout rule in CLAUDE.md); one `dashboardWindow(req)` helper replaces three copies (ISS-CODE-03); one request-scoped follow-up read |
| `src/services/dashboardSummary.ts` (+ test) | Tiles + aside panel + By rep counts computed once on the server (PERFORMANCE steps 2–3) |
| `src/features/dashboard/useDashboardQuery.ts` | Range, People, tab and page in one place (URL `?dtab=` / `?dp=` included) |
| `src/features/dashboard/useDashboardReads.ts` | Fetch with `AbortController`, per-part loading / error / retry |
| `src/features/dashboard/useVisitList.ts` | Server-paged visits with search (replaces the in-browser filter/sort/slice) |
| `src/features/dashboard/dashboardExports.ts` | The three exports, with toasts instead of `alert()` |
| `src/features/dashboard/components/DashboardTabs.tsx` | The tab bar with count badges (replaces tiles-as-tabs) |
| `src/features/dashboard/components/PartError.tsx`, `Skeleton.tsx` | Per-part error and loading |
| `src/utils/visitSearch.ts` (+ test) | One search rule shared by the screen and the server (fields the row shows) |

Files to **split**: `useDashboardData.ts` (724 lines) into the three hooks above plus exports; it stays as a thin composer so
`DashboardPage` and `SalesPage` keep one `data` prop (ISS-CODE-01).

Files to **change**: `DashboardPage.tsx` (per-part errors, tab bar), `DashboardHeader.tsx` (range hidden on Calendar, By rep
out of Filters), `DashboardStats.tsx` (summary row only), `VisitsPanel.tsx` / `VisitsFocusList.tsx` (labels, collapsed on
phones, page reset, scroll), `DashboardAside.tsx` (NOW row as `li`, key), `DashboardFocus.css` (focus ring, contrast, + padding,
phone search row), `deleteCheck.ts` (no `alert`, stuck state), `dashboard.postgres.ts` (SQL filter for follow-ups, one array
parameter, paging), `server.ts` (mount the router).

Code to **remove**: `dashboardDateRangeStart`, the `isFromBackend` / `userMatch` fallbacks, the inert `dashboardLocation*`
props and `handleDashboardLocationChange` (ISS-CODE-02), the `M/D/YYYY` sort parsing (ISS-CODE-04), and `leads` from
`DASHBOARD_TABS` once its link is redirected (ISS-REL-05). Each removal: `grep -rn` every user first (RULES_INDEX.md).

Nothing is **merged** into another module: the panels are already split by tab and that boundary is good.

## Phased implementation (each phase one PR, behaviour kept unless the phase says otherwise)

| Phase | Contents | Issues | Size |
|---|---|---|---|
| 1. Quick fixes | Search resets page + "No visits match"; pager scrolls its container; type labels; focus ring; contrast; NOW row `li` + key; + padding; error label typo; `deleteCheck` stuck state and inline error; phone search row | UX-01, UX-02, UX-05, A11Y-01/02/03/06, UX-09, REL-02, M-01 | S |
| 2. Server reads | SQL follow-up filter + parity test; one follow-up read per request; one array parameter; routes moved to `src/routes/dashboard.ts`; summary endpoint; browser stops downloading the all-time list; abort + debounce | P-01…P-04, CODE-03 | M |
| 3. Resilience | Per-part errors and retries; skeletons; midnight refresh | REL-01, REL-03, REL-04 | M |
| 4. Layout | Tab bar with badges; range hidden on Calendar; List \| By rep beside Visits \| Goals; collapsed rows on phones; Undo on delete | UX-03, UX-04, UX-06, UX-07, UX-10, A11Y-04/05 | M |
| 5. Long ranges and cleanup | Server paging + search for Visits; dead code removal; hook split; exports module; bundle trim; indexes if RDS plans need them | P-05…P-09, CODE-01/02/04, REL-05 | M–L |

Phases 1 and 2 give most of the benefit and can go in either order; phase 4 changes how the screen looks, so it waits for
Krish's call on the prototype.

## Acceptance criteria

Functional
- Typing a search on any page shows matches from page 1; with none, the list says "No visits match "…"" and offers Clear.
- Next / previous page brings the first row of the new page into view on phone and desktop.
- Visit rows and search use the type's label from Admin → Visit Types; a rename shows on the Dashboard after a reload.
- A failed read for one part (stats, visits, resources, follow-ups panel, calendar) leaves every other part usable and shows a
  retry for that part only.
- Tiles / tab bar counts equal what each tab lists, under the same range and People (the existing rule).
- Access unchanged: the five reads still refuse logins without `view_dashboard`; `?reps=` can only narrow (existing
  integration tests stay green).

Performance (measured with the same bench seed and capture script; production numbers once available)
- The follow-up read returns only rows with a follow-up (bench: ≤ 6,000 of 20,000 for "everyone").
- One Dashboard open makes at most 1 all-time follow-up read on the server and none from the browser outside the Follow-ups tab.
- Three quick range clicks leave at most 1 set of reads running on the server.
- Visits list over 90 days sends one page of rows (≤ 100) plus a total.

Accessibility
- Every interactive control shows a visible focus ring when reached with Tab.
- axe on the Visits, Resources, Follow-ups and Calendar tabs at 390 and 1440: no serious or critical violations.
- Touch targets ≥ 44px tall on phones, ≥ 24px on desktop.
- Tabs are announced as tabs; the phone range sheet traps focus and closes on Esc.

Responsive
- No horizontal page overflow at 320, 375, 390, 768, 1024, 1440 on any tab (as today).
- At 320px nothing in the card header is cut (Visits \| Goals, search).
- The + never covers the last line of content.

## Verification checklist (per phase)

- [ ] `npm run typecheck`, `npm test` (relevant suites at least: `src/features/dashboard`, `src/utils/followUpList*`,
      `src/server/dashboard.integration.test.ts`, `src/db/customers/dashboard.parity.test.ts`), lint on changed files.
- [ ] `node docs/dashboard-audit/capture/bench-dashboard-queries.ts 20000` before / after (server phases).
- [ ] `node docs/dashboard-audit/capture/capture.mjs <out>` against a production build: compare screenshots, request counts,
      bytes, overflow, small targets and axe with `screenshots/current/capture-results.json`.
- [ ] Keyboard pass: Tab through the header, tabs, list, row actions, aside, + menu; Esc closes every pop-up and returns focus.
- [ ] Real app, real logins (Krish): an own-only rep, a branch manager, an all-locations admin — Today, 30 days, YTD; By rep;
      a live save from another login arriving while filtered.
- [ ] Real iPhone in the app: the phone tab bar, search with the keyboard up, the range sheet, the + over the last row.
- [ ] After deploy: `sales` Lambda p50 / p95 duration and memory for `/api/dashboard/*` compared with the week before.
- [ ] `docs/DASHBOARD_RULES.md` updated in the same commit for every rule that changes (tab bar, range on Calendar, By rep
      placement, paging).
