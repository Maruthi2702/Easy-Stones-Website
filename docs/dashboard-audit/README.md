# Dashboard audit and redesign, phase 1 (2026-12-23)

Phase 1 of Krish's Dashboard review: audit, issue register, designs, prototype and plan. Krish then asked for build
phases 1 (quick fixes) and 2 (faster server reads) of [PLAN.md](PLAN.md); both are built on branch
`claude/project-thread-g0qy6v` (**not merged or deployed**). What changed and the before / after numbers are in
[ISSUES.md](ISSUES.md) ("Fixed 2026-12-23") and [PERFORMANCE.md](PERFORMANCE.md) ("After phases 1 and 2"). Phases 3–5
(per-part errors, the new layout from the prototype, long-range paging and cleanup) are not built.

| Piece | Where |
|---|---|
| Screen, workflow, role and API inventory | [INVENTORY.md](INVENTORY.md) |
| Issue register (P0 / P1 / P2, evidence, files, fixes) | [ISSUES.md](ISSUES.md) |
| Performance baseline and plan | [PERFORMANCE.md](PERFORMANCE.md) |
| File structure, phased plan, acceptance criteria, checklist | [PLAN.md](PLAN.md) |
| Current-state screenshots (44, six widths, four tabs, states) | [screenshots/current/](screenshots/current/) + `capture-results.json` |
| The same 44 after phases 1 and 2 | [screenshots/after/](screenshots/after/) + `results.json` |
| Annotated screenshots | [screenshots/annotated/](screenshots/annotated/) |
| Clickable prototype and proposed designs (desktop, phone, states) | claude.ai canvas **Dashboard redesign prototype**: https://claude.ai/artifact/JoUXRjZ6D2MaooMY624DSD (source copy in [prototype/](prototype/)) |
| Scripts that produced the evidence | [capture/](capture/) |

## Top findings

No P0 (security, data loss or a blocked core workflow) was found.

P1, highest impact first:

1. **ISS-P-01 / P-02 — the follow-up read returns every visit the viewer can see, for all time**, three times per dashboard
   open, and the browser downloads it once more just for By rep. In a local bench with 20,000 synthetic visits it was 11 MB
   and 800 ms for an all-locations viewer, where 56 rows were actually in Today's view. Filtering it in SQL and reading it once
   is the single biggest speed win.
2. **ISS-REL-01 — one failed read blanks the whole dashboard** (tiles and lists), and the message lists "resources" twice.
3. **ISS-UX-01 — searching while on a later page shows "No visits for this period"** although the box says "17 of 17".
4. **ISS-UX-02 — the pager doesn't scroll back up** (it scrolls the window, but the dashboard scrolls inside its own box).
5. **ISS-A11Y-01 — no visible keyboard focus** on 19 of the first 25 Tab stops; **ISS-A11Y-02** contrast failures.
6. **ISS-UX-03 / UX-04 / UX-05** — tiles double as tabs without looking like tabs; the range bar stays on Calendar where it
   does nothing; visit rows show the type's stored name instead of the label managers set.
7. **ISS-P-03, P-04** — a 65,535-parameter ceiling the follow-up history query will hit at scale; no request cancelling.

## How this was checked

- **Code**: every Dashboard file under `src/features/dashboard/`, the five `/api/dashboard/*` routes in `server.ts`, the
  Postgres reader `src/db/customers/dashboard.postgres.ts`, the schema indexes, and `docs/DASHBOARD_RULES.md`.
- **Browser (local, synthetic data)**: a production build (`vite build` → `vite preview`) driven by headless Chromium 158 with
  Playwright; the API was mocked with made-up data (`capture/fixture.mjs`), logged in as a Seattle manager. Widths 320, 375,
  390, 768, 1024, 1440 on all four tabs; axe-core 4 on 390 and 1440; a keyboard pass; request and asset logging.
- **Database (local)**: `capture/bench-dashboard-queries.ts` ran the real Postgres reader on PGlite after the real migrations,
  with 20,000 synthetic visits.

### What was tested and what wasn't

| Item | Tested? |
|---|---|
| Widths 320 / 375 / 390 / 768 / 1024 / 1440, all four tabs | Yes, local build, synthetic data, no horizontal overflow found |
| Loading, empty, error, opened row, Filters, + menu, range sheet, Find a customer, By rep, search on a later page, pager scroll | Yes, same setup |
| Keyboard focus, axe, tap-target sizes | Yes, Visits tab (axe also on the other tabs) |
| Request counts, payload sizes, bundle size | Yes, local build |
| Query rows / bytes / timing | Yes, PGlite bench (relative numbers, not RDS) |
| Goals, View / Edit / Add visit, Schedule activity, delete, voice | Code only |
| Real logins, real phones (iPhone app), dark mode, 200 % text | No |
| Production data, RDS timings, Lambda p50/p95 | No — blocked (cloud sessions can't reach the live database; see PERFORMANCE.md for a read-only handover to the Mac session) |
| The prototype canvas itself | Built from code and checked by reading; not opened in a browser by me |

## Reproducing

```
npm install            # in this cloud workspace xlsx had to come from npm (cdn.sheetjs.com is blocked)
npx vite build --outDir /tmp/dist && npx vite preview --outDir /tmp/dist --port 4175 --strictPort
cd docs/dashboard-audit/capture
node capture.mjs ./out [path-to-chromium] [path-to-axe.min.js]
CHROMIUM=/path/to/chromium node probe.mjs              # search on a later page, focus, request counts
CHROMIUM=/path/to/chromium node probe-pager-scroll.mjs  # pager scroll
cd ../../.. && node docs/dashboard-audit/capture/bench-dashboard-queries.ts 20000
```
