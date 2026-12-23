# Dashboard performance: baseline and plan (2026-12-23)

**Every number below is local.** Nothing was measured against production (cloud sessions can't reach the live database, and
production data must not be touched). Two local setups were used:

1. **Browser**: a production build (`vite build`, served by `vite preview`) driven by headless Chromium, with the API mocked
   by synthetic data (`capture/fixture.mjs`: 6 reps, 15 customers, ~120 days of visits, 1 viewer = a Seattle manager).
   Request counts and payload sizes are real for this build; timings are not meaningful (the mock answers instantly).
2. **Database**: `capture/bench-dashboard-queries.ts` runs the real Postgres reader (`dashboard.postgres.ts`) on PGlite
   (Postgres in-process, after the real migrations) with 20,000 synthetic visits over two years, 4,000 resources, 2,000
   customers, 30 reps. 5 runs each, median shown. PGlite is single-threaded WebAssembly: absolute times are **not** RDS
   times; the **ratios** and the row / byte counts are what matter. Full output: `capture/bench-20000-result.txt`.

p50/p95 are not reported: 5 runs per query is too few for a p95.

## Baseline

### Requests per Dashboard open (browser, production build)

| What | Count | Bytes (synthetic data, one rep's view, Today) |
|---|---|---|
| API calls on first open (whole app shell included) | 20 | 113 KB |
| of which dashboard reads | 6 | `stats` 0.2 KB · `visits` 1.9 KB · **`visits?filterType=followup&timeRange=all` 79.8 KB** · `followups/panel` 3.9 KB · `resources` 0.5 KB · `schedule` 17 KB |
| Dashboard reads per range change | 5 | the all-time follow-up list is downloaded again although it doesn't depend on the range |
| Requests after 3 quick range clicks | 15 | none cancelled (ISS-P-04) |
| Switching to Follow-ups | 1 | `followups?status=all` (a fourth all-time follow-up read on the server) |
| Returning to Visits | 1 | `visit-cadence/week` refetched (ISS-P-08) |
| JS + CSS on first open | 87 files, 1,973 KB uncompressed | `SalesPage` 542 KB, shared `logFormat-*` 430 KB, `SalesPage.css` 325 KB, app `index` 267 KB |

(Dev-mode runs show every request twice because of React StrictMode; the production build doesn't.)

### Server work per Dashboard open (from the code)

One open (or one range change, or one live update from anyone's save) makes the server:

| Read | How often | Rows read |
|---|---|---|
| `dashboardRollups` (4 `count(*)`) | 1 | counts only |
| visits in range + their history | 1 | range |
| **every visit in scope, all time, + history for all of them** | **3** (stats, the By rep list, the panel) | all of the viewer's history |
| resources in range | 1 (not on visit-only live refreshes) | range |
| staff directory | per request, cached on Lambda | — |

### Query timings (PGlite bench, 20,000 visits)

| Viewer scope | visits Today | visits 30 days | **follow-up read (all time)** | rollups | resources 30 days |
|---|---|---|---|---|---|
| one rep | 3 ms · 1 row | 5 ms · 36 rows · 19 KB | **31 ms · 667 rows · 377 KB** | 6 ms | 3 ms |
| team of 10 | 3 ms · 9 rows | 12 ms · 305 rows · 164 KB | **252 ms · 6,670 rows · 3.7 MB** | 6 ms | 4 ms |
| everyone | 4 ms · 33 rows | 32 ms · 854 rows · 458 KB | **800 ms · 20,000 rows · 11.3 MB** | 5 ms | 6 ms |

Of the 20,000 rows the "everyone" follow-up read returns, **5,951 have a follow-up and 56 are in Today's view**. The read is
done three times per open, and its result goes to the browser once (the By rep list). The follow-up read grows with the whole
history of the scope, while every other read grows only with the chosen range.

The plan for the team visit scope at 20k rows used `visits_date_idx` and then filtered by the owner expression, which is fine
at this size (ISS-P-06).

## After phases 1 and 2 (2026-12-23, same machine, same synthetic data, same scripts)

Measured the same way as the baseline: production build served locally with the mocked API (`capture/capture.mjs`,
`capture/probe.mjs`), and the PGlite bench (`capture/bench-dashboard-queries.ts 20000`; full output in
`capture/bench-20000-result-after.txt`). **Local and synthetic only; no production timing exists yet.**

| What | Before | After |
|---|---|---|
| Visits tab open: API data | 113 KB, 20 calls | **34 KB**, 20 calls (one dashboard read fewer, plus the small Visit Types list the labels need) |
| Dashboard reads on open | 6 | **5** (the all-time follow-up list is gone unless By rep is open) |
| Requests after 3 quick range clicks | 15 | **4** (one set, for the last pick) |
| Follow-up read, everyone (20k visits) | 800 ms · 20,000 rows · 11.3 MB | **209 ms · 5,951 rows · 3.5 MB** |
| Follow-up read, team of 10 | 252 ms · 6,670 rows · 3.7 MB | **86 ms · 1,920 rows · 1.1 MB** |
| Follow-up read, one rep | 31 ms · 667 rows · 377 KB | **18 ms · 204 rows · 120 KB** |
| Follow-ups in Today's view (everyone / team / rep) | 56 / 19 / 2 | 56 / 19 / 2 (same answer) |
| Server follow-up reads per open | 3 (stats, By rep list, panel) | 2 (stats, panel), and one while they overlap on one server |
| Time to first tiles (mocked API, so mostly JS) | ~0.99 s | ~1.02 s (no real change; the API is mocked) |

Not changed yet: the JS / CSS size (ISS-P-07), visit-cadence refetch (P-08), the schedule window (P-09), indexes (P-06,
wait for RDS plans). The real benefit on the live app depends on how many visits each viewer's scope holds; the bench says
the follow-up read now grows with the number of follow-ups, not every visit.

### What production numbers are needed (blocked here)

- Row counts: visits (total and per branch), visits with a follow-up, resources, schedules.
- CloudWatch for the `sales` Lambda: duration p50/p95 and max memory for `/api/dashboard/*` over the last 7 days, and response
  sizes if logged.
- `EXPLAIN (ANALYZE, BUFFERS)` on RDS for the follow-up read and the 90-day visits read for an all-locations login.

A ready-to-paste handover for Krish's Mac session is at the end of this file.

## Plan (expected benefits are estimates)

Ordered by benefit for effort. Each step keeps authorization (`dashboardPeopleOf` narrows on the server), freshness (live
events still refetch) and the rules in `docs/DASHBOARD_RULES.md`.

| Step | Change | Fixes | Expected benefit (estimate) | Risk / guard |
|---|---|---|---|---|
| 1 | **Filter the follow-up read in SQL**: `where follow_up <> '' or follow_up_date is not null` (the same test as `hasFollowUp` in `followUpList.ts`; it also accepts `nextAction`, which no Postgres row has — check the copy first). | ISS-P-01, P-03 | Rows and bytes for this read drop to ~30 % of today's (5,951 / 20,000 in the bench); time roughly in proportion | Parity test against `followUpsInView` on the same data; keep the JS rules as the final filter |
| 2 | **One follow-up read per request**: `/stats` and `/followups/panel` share it; better, one new `GET /api/dashboard/summary` returns tiles + panel + By rep counts in one answer computed on the server. | ISS-P-01, P-02 | 3 heavy reads per open → 1; one round trip instead of three | Keep the old endpoints as aliases until cached apps update (CLAUDE.md "Cleanup due" pattern) |
| 3 | **Stop sending the all-time follow-up list to the browser.** By rep counts come from step 2's summary; the list is fetched only by the Follow-ups tab. | ISS-P-02 | ~70 % fewer dashboard bytes per open (local build: 80 KB of 113 KB) | `repBreakdown.ts` rules move to the server (shared module, as `followUpList.ts` already is) |
| 4 | **Cancel superseded requests** (`AbortController` per generation; server checks `req.aborted` before the heavy read) and debounce range / People by ~150 ms. | ISS-P-04 | Quick clicking costs 1 set of reads, not 3 | Request-id guards stay as the last line |
| 5 | **Server-side paging and search for the Visits list** (`limit`, `offset`, `q`; `totalCount` in the answer; Pagination already takes it). Keep the page in `?dp=`. | ISS-P-05, UX-01 | Long ranges (90 days, YTD, All) send 50 rows instead of all | Search moves to SQL (`ilike` on the fields the row shows); live updates refetch the current page |
| 6 | **Indexes, only if RDS plans ask for them**: `(coalesce(created_by_id, created_by_customer_id), visit_date)` on visits; `(uploaded_by_id, resource_date)` on resources; a partial index on visits with a follow-up. | ISS-P-06 | Depends on real row counts | Migration applied before the push, as always |
| 7 | **Perceived speed**: per-part skeletons (tiles, list rows, aside) instead of "…" and "Loading…"; keep showing the last data while a refresh runs (already done for same-query refreshes); show the Today panel and tiles first. | REL-01, UX | Page looks ready sooner; no layout jump | — |
| 8 | **Smaller first load**: bundle visualizer on `SalesPage` and the 430 KB shared chunk; lazy-load Goals, exports (`xlsx` is already lazy), the voice sheet and the finder sheet. | ISS-P-07 | Less JS to parse on phones | Check the iOS app's offline / cache behaviour after chunk changes |
| 9 | Small ones: Visits due answer kept per key across tab returns; Today count from today's schedule only. | ISS-P-08, P-09 | Fewer repeated reads | — |

After each step: re-run `capture/bench-dashboard-queries.ts` (same seed) and `capture/capture.mjs`, and compare rows, bytes,
request counts and medians with the tables above. After deploy: compare the `sales` Lambda's p50/p95 duration and memory for a
week before and after.

## Handover for Krish's Mac session (read-only, needs his go-ahead there)

Paste this into the Mac session only if you want production numbers:

> Read-only, no writes. Against the production Postgres (or a read replica), run and paste the results:
> 1. `select count(*) total, count(*) filter (where follow_up <> '' or follow_up_date is not null) with_follow_up from visits;`
> 2. `select count(*) from resources; select count(*) from schedules;`
> 3. `explain (analyze, buffers) select v.id from visits v join customers c on c.id = v.customer_id join locations l on l.id = c.location_id order by v.visit_date desc, v.created_at desc;`
> 4. From CloudWatch Logs Insights on the `easy-surfaces-prod-api-sales` function, the last 7 days: p50 / p95 / max duration
>    and max memory used, overall and for requests whose path starts with `/api/dashboard/` if the logs carry the path.
