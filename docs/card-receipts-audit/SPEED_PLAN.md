# CC Receipts — plan: what moves to the server / database, to load faster with less latency

**Status 2026-12-23: phases 1 and 2 are built and live (PR #31). Phase 4 (thumbnails made once) is built on `feat/cc-receipts-thumbnails` — see its section at the end. Phase 3's server half is built on `feat/cc-receipts-server-list` (`GET /expenses/page` + `src/utils/receiptListQuery.ts`, tested against the whole list); the page does NOT use it yet — see "Phase 3: what was built" at the end. The rest wait for real numbers.**
(Original line: plan only, nothing built.) It follows the audit (`ISSUES.md`, `PERFORMANCE.md`) and the fixes already merged
(PR #29, #30). Rules to follow when building: `RULES_INDEX.md`, `docs/CC_RECEIPTS_RULES.md` (edited in the same commit as any rule
change), CLAUDE.md → Credit Card Receipts (approval rules live only in `src/utils/receiptApproval.ts`; Postgres only; a new column
needs its schema line, its `src/db/copy/` line and a drizzle migration applied on Render **before** the push; then redeploy the Lambdas).

**Evidence caveat:** the numbers below come from PGlite (in-process Postgres, 20 000 synthetic expenses) and a mocked-API browser run.
They show *relative* cost and payload size. **Real latency on RDS + Lambda + S3 + a phone on cellular has not been measured** — so
phase 0 is to measure it, and every later phase is judged against that.

---

## 1. Where the time goes today (what the code does)

| Step | Today | Cost |
|---|---|---|
| Open the tab | Sequential: `/me` → `/expenses?scope&month` → `?scope=waiting` → `?scope=todo` → `/cardholders` → `/add-for-holders` (6 round trips; the three lists wait for `/me` because the month comes from it) | 6 × RTT before the screen is complete; on 150 ms cellular ≈ 0.9 s of pure waiting |
| Month list | Every receipt of the month for everyone the viewer may see, one row ≈ 1.5 KB (557 rows ≈ 482 KB after the history fix), capped at 20 000 (`EXPENSE_LIST_CAP`) | Payload and JSON parse grow with the company, not with the 50 rows shown |
| Filters, search, totals, per-filter counts | **All in the browser** (`visibleExpenses`, `waitCounts`, the "number beside each Filters choice" runs the filter once per option) | CPU on every keystroke on a phone; forces the full list to be downloaded |
| Waiting for me | DB returns **every waiting receipt of any month**, the server then drops the ones that aren't the viewer's (`waitingReason`) | 338 ms / 7.7 MB at 20 000 rows (stress mix) |
| Custom range / View all | No server paging; before 0064 a seq scan | 544 ms / 13.4 MB for 12 months |
| Thumbnails | Small JPEG made **on the fly** by `sharp` per request (PR #29) | Fine for the first release; CPU per request on Lambda, `sharp` is a large native module (cold start), and each person re-creates every thumbnail once (private cache) |
| Upload | One `fetch` through the API, no byte progress; Render/Lambda body limits | Slow on weak signal; timeout is a time guess |
| Freshness | Refetch whole lists (30 s gap on return), socket events refetch | Re-downloads data that did not change |

## 2. Principle: what must stay in one place

- **Approval rules stay in `receiptApproval.ts` and are never rewritten in SQL.** Anything that needs "who may act on this receipt" is
  either (a) a conservative **SQL pre-filter that can only return a superset**, followed by the exact JS rule, or (b) a value the same
  TS rule **writes at save time** into a column. A test must prove the superset/column agrees with `waitingReason` for every role
  fixture on randomized data. (This is the rule that made me stop at R-08.)
- The server decides who sees what (already true); the browser only presents.
- Totals and counts shown on screen must be **the same numbers the server computed for the same filters** (no client re-derivation).

## 3. What moves, in order of value / risk

### Phase 0 — Measure (S, no risk) — do first
- Add a `Server-Timing` header and one structured log line per card-receipts route (db ms, view-build ms, bytes, rows) so CloudWatch shows p50/p95 **on RDS + Lambda**.
- Record the cold-start share for the module that serves `/api/card-receipts` (CLAUDE.md: ~8–13 % of weekday calls cold elsewhere) and its warm-concurrency setting.
- Run the existing capture harness against a staging-like copy with a throttled network (Slow 4G, 150 ms RTT) and keep the numbers in `PERFORMANCE.md`.
- **Exit:** real p50/p95 for `/me`, list, waiting, todo, files, attachments; the rest of this plan is re-ordered by what they show.

### Phase 1 — One open call, lists in parallel (S–M, low risk)
- New `GET /api/card-receipts/bootstrap?month=` → `{ me, categories, cardholders, addForHolders, usualCategories? }` (each part exactly what the separate route sends today; the old routes stay for other callers).
- The client reads its **saved period from localStorage before `/me` returns** (it already keeps it) and fires `bootstrap`, `expenses`, `waiting`, `todo` **together**; `me.today` only corrects a stale saved month afterwards.
- Optionally fold the first month list into bootstrap (`include=list`) for the viewer's own default scope.
- **Expect:** 6 sequential round trips → 1 parallel wave (≈ 0.6–0.8 s saved on cellular; measure in phase 0 terms).
- **Risks:** a stale saved month → one extra read; permissions identical because each part reuses its route's own guard (`opener`, `anyOf`).

### Phase 2 — Waiting for me narrowed in SQL, still judged by the one rule (M, medium risk — needs the owner's go-ahead)
- SQL pre-filter from the viewer: `status='waiting' AND voided_at IS NULL` **and** (holder's branch ∈ viewer's team / all-branch viewer / an open ask addressed to the viewer / amount threshold where a second approval is possible). It must be a **superset by construction**; the exact answer is still `waitingReason(viewer, s)` in JS.
- Partial index `card_expenses (user_id) WHERE status='waiting' AND voided_at IS NULL` (and one for `todo` statuses).
- Test: for every role fixture (Accounting, second approver own/any, branch manager, admin, holder, Own-receipts-private), `prefilter ⊇ { rows with waitingReason ≠ null }` on randomized data, and the final answer equals today's.
- **Expect:** waiting reads only receipts that could be the viewer's: payload ∝ the viewer's queue, not the company's.
- **Decision for the owner:** accept "SQL narrows, JS decides" (recommended) vs storing a computed approver list per receipt (faster, but must be recomputed when roles, branches or switches change).

### Phase 3 — Server-side list: filter, search, sort, page, totals (L, highest value, highest risk)
- `GET /expenses?scope&month|from,to|statement&status&category&bank&people&q&sort&page&limit` → `{ rows (one page), total, totals: {cents by status, count}, facets: {count per Filters choice} }`.
  - `status`, `category`, `bank`, `people`, period → plain SQL on existing columns.
  - **Derived statuses** (Needs Accounting / Second approval / Asked of me, "approved by you"): only through Phase 2's pre-filter + JS, or a stored column written by `receiptApproval.ts` at save time — **never re-implemented in SQL.**
  - `q` (merchant, cardholder, note): `pg_trgm` GIN index on `lower(merchant)`, `lower(holder_name)` (extension availability on RDS to confirm in phase 0).
  - Totals and facet counts in **one** aggregate query (`count(*) FILTER (WHERE …)`) so the numbers beside each filter cost one read, not N client passes.
- The client keeps today's `visibleExpenses` as a **fallback** until the server version has run side by side with it in tests, then it is deleted (one source of truth).
- `Pagination` stays the shared component; the page number and size go to the server (limit 25/50/100, already allowed). Export keeps its own route.
- **Expect:** payload ≈ 50 rows (≈ 75 KB) at any company size; typing in Search is a debounced request, not a re-filter of 5 000 rows; the "N of M" counts come from the server.
- **Risks / cautions:** exports, the Select-all-shown reminder action and bulk selection currently use the *whole filtered list* in memory — they must call a server "ids matching this filter" endpoint (capped, with the same guard). Live edits: a changed row must refresh the page and the totals (socket event → refetch the page, not the month).

### Phase 4 — Thumbnails made once, at upload (M, low risk)
- At upload, write 240 px and 600 px WebP/JPEG next to the original (S3 key `…/t240`), store the key on the expense; backfill old files with a one-off script (dry run → `--apply`), the way the Cloudinary move was done.
- `/files/:name?w=` streams the stored small file (same authorization as today); fall back to on-the-fly `sharp` only for a file with no thumbnail yet. Remove `sharp` from the hot path (smaller / faster cold start).
- Cache headers: `private, max-age=31536000, immutable` **only if** a file's name is never rewritten (verify: names carry a timestamp + id).
- **Expect:** no per-request image CPU on Lambda; first list paint no longer waits on N resizes.

### Phase 5 — Upload straight to storage with real progress (M–L, medium risk)
- Reuse the staged-upload path (`STAGED_UPLOADS=on`, presigned PUT, already built for other uploads and **not yet tried by a signed-in browser** — prove it first): the browser PUTs to S3 with `XMLHttpRequest` (real byte progress, Cancel aborts the PUT), then `POST /attachments {key}` finalises (hash, duplicate check, scan, thumbnails).
- Client compression target reviewed (2000 px / q0.8 today): measure 1600 px / q0.75 on real receipts for size vs OCR accuracy before changing.
- Replaces the time-based 45 s guess with a stall detector (no progress for N s).

### Phase 6 — Fewer bytes over the wire, fewer refetches (S–M, low risk)
- Slim **list row type** (`ListRow`) separate from the detail view: no `reminders`, no per-row `approvalChips` text the browser can build from fields it has, shortened keys only if measurement shows JSON size still matters. gzip/br is already on at the edge — confirm.
- `ETag` / `If-None-Match` on the list and waiting routes (304 when nothing changed), and a small in-memory **last-good list per scope** in the client so returning to a tab shows data instantly and refreshes in the background (stale-while-revalidate).
- Socket/`customer_update`-style event carrying the changed expense id → patch that row (`place` already exists) instead of re-downloading the month.

### Phase 7 — Other tabs and the shell (measure first)
- **Statements tab:** not benchmarked here. Measure the response size of `GET /statements`, `/tie-out`, `/months` at a real month; likely wants line paging and lazy loading of the charge list.
- **Cards, Receipt Categories, bulk/audit/PDF/Excel code:** confirm each is a lazy chunk so the first open pays only for Expenses (CardReceiptsPage chunk is 257 KB / 73 KB gz today).
- Warm concurrency for the module that serves `/api/card-receipts` if phase 0 shows cold starts on the first screen.

## 4. Database changes (all additive; each needs a drizzle migration applied on Render **before** the push)
| Change | For | Notes |
|---|---|---|
| `card_expenses_day_idx` | ranges | **Done (0064)** |
| partial index on waiting / todo statuses | phase 2 | small, cheap to build |
| `pg_trgm` + GIN on merchant / holder name | phase 3 search | extension must be allowed on RDS |
| `thumb_key` (or a `receipt_files` side table) | phase 4 | schema line + `src/db/copy/` line + migration |
| optional stored approver columns | phase 2 alt. | only if the owner chooses it; recompute job needed |

## 5. Targets (to be confirmed against phase 0's real numbers)
| Measure | Today (synthetic) | Target |
|---|---|---|
| Round trips before the Expenses tab is usable | 6 sequential | 1–2 parallel |
| List payload, company-wide month, 557 rows | ≈ 482 KB | ≤ 80 KB (one page) |
| Waiting list at 20 000 rows | 338 ms / 7.7 MB | ≤ 100 ms / ≤ 100 KB for a normal approver |
| Custom 12-month range | 544 ms / 13.4 MB (seq scan, now indexed) | page of 50, ≤ 150 ms |
| Search keystroke | client filter of the whole list | one debounced request ≤ 150 ms |
| Thumbnail request | `sharp` on the fly | stored file, no CPU |
| Upload feedback | elapsed time only | real bytes, Cancel aborts the PUT |

## 6. Risks that apply to the whole plan
- **Never opened with real logins / data**: every phase must be rehearsed on a copy with synthetic role fixtures, then once by the owner.
- **Two clients out of step:** the app updates the front end separately (`site:release`) from the Lambdas; keep the old route shapes working until the new front end is live (as PR #29 did).
- **Every phase is its own PR**, with before/after numbers from the same bench and capture scripts, and `CC_RECEIPTS_RULES.md` updated in the same commit.
- Coverage ≥ 90 % on every new source file; the Dashboard and any other shared component (`Pagination`, `DashboardSearch`, `RowMenu`, `LocationFilter`) re-audited before any rendering change.

## 7. Decisions needed from the owner
1. Approve **phase 0 (measuring) first**, so the rest is ordered by real numbers.
2. Waiting for me: **"SQL narrows, the one rule decides"** (recommended) or stored approver columns?
3. Phase 3 changes how Search, Filters counts and Select-all work behind the scenes (same screens): OK to build with the old client filter kept as a fallback for one release?
4. Phase 5 depends on staged uploads working in a signed-in browser — can that be tried on your side?


---

## What was built, what changed in the plan (2026-12-23)

**Corrections to the plan above, found while building:**
- **Phase 0 already exists.** Every API request already carries a `Server-Timing` header (`src/server/requestTiming.ts`) and, on Lambda,
  one JSON log line (`t: "req"`, route, `ms`, `db`, `q`, `conn`, `cold`) and one per cold start (`t: "init"`) — `src/lambda/handler.ts`. No code was needed; the queries below read them.
- **Phase 1 was wrong as written.** "Fire the lists in parallel" contradicts the 2026-12-11 finding (the code comment in `useCardReceipts`): parallel reads each started their own Lambda instance, about 4 s per cold start. It was built as **one call that does every read on one instance** instead.
- **Phase 4's lazy thumbnail cache** would leave derived files behind when a receipt is deleted (a retention/privacy question); it needs its own delete path, so it was not started.

**Built (phases 1 and 2):** `GET /bootstrap` and the page's use of it with a fallback; `waitingScopeOf` + the Postgres hint; tests for every part (server parity with the separate routes for three kinds of login, the hook's seeding / fallback, a page-level test that opening makes one request, a randomized proof that the hint never drops what `waitingReason` picks, and PGlite tests of the SQL). **No migration** (the existing `(status, user_id)` index already covers `status = 'waiting'`).

**Not built, and what each is waiting for:**
| Phase | Why it waits |
|---|---|
| 3 server-side filter / search / paging / totals | Large change to the screen that shows money and approvals, with no measured need yet; build it when the query below shows the list read or payload is the slow part at real volume |
| 4 thumbnails made at upload (+ backfill) | A new column, a backfill on live S3, and the delete / retention path for derived files; the owner's go-ahead for the backfill |
| 5 upload straight to storage with byte progress | Staged uploads are untried in a signed-in browser, and a 3-request upload (presign, S3, finalise) is slower than one request for a ~1 MB photo on a good network |
| 6 ETag / slim rows / refetch changes | Gains unproven; do after the numbers |

## Measuring (CloudWatch Logs Insights; the jobs / sales API module log groups)
Which routes are slow and cold: `filter t = "req" and route like /card-receipts/ | stats count(), avg(ms), pct(ms, 95), avg(db), sum(cold) by route`.
How often the first screen hits a cold start: `filter t = "init" | stats count(), avg(total), pct(total, 95) by module`.
Compare `GET /api/card-receipts/bootstrap` against the old open (`/me` + `/expenses` ×3 + `/cardholders` + `/add-for-holders`) after a day of use. In a browser: Network → the request → Timing shows `db` and `app`.

## Phase 3: what was built (2026-12-23, `feat/cc-receipts-server-list`)

- **Built:** `src/utils/receiptListQuery.ts` (the filter rules, moved out of `cardReceiptsView.ts`, which re-exports them so the page
  and the server share one copy), `GET /expenses/page` (same reading and walls as `GET /expenses`, then filter / count / page in JS), tests: a
  randomized "pages join back into the filtered list, totals and counts match" proof, and route tests that compare the page with the
  whole list run through the screen's own `visibleExpenses` / `facetCounts` / `waitCounts` for several filters, the walls, and the
  Waiting queue. **No migration, no index.**
- **Changed from the plan:** filtering is **not** in SQL and there is no `pg_trgm`: the derived rules (`waitingReason`, the holder's
  kind, the statement match) are per-row JS rules that must never be re-implemented in SQL, so the server still reads the month's
  rows and cuts them in memory. What it saves is the **response size** (one page, ~50 rows, instead of the month) and the browser's
  work, not the database read. The query param for the card's bank is `cardBank` because `bank` already means the statement scope.
- **Not done (the page still reads the whole list):** switching `CardReceiptsPage` over. Select all, Export this view, Send reminder,
  bulk void / delete, the opened receipt's arrows, the People options, the To-do dedupe and the in-place updates (`place()`) all read the
  whole filtered list in the browser today; moving them means `ids` + a rows-by-id read and a refetch after every write. It is the
  riskiest step (money totals and approvals) and the payload it saves is only large for a very big month, so it waits for the
  CloudWatch numbers in "Measuring".

## Phase 4: what was built (2026-12-23, `feat/cc-receipts-thumbnails`)

- **Built:** `src/services/receiptThumbs.ts`. The 240 px picture is made **once**: at upload (background, tracked, after the answer is
  built) and, for receipts from before, **the first time one is shown** (write-through in `GET /files/:name?w=240`). `?w=240` then reads
  the stored file instead of downloading and resizing the 2000 px photo. Tests: the route (stored file served and the access rules
  unchanged, write-through, a refused write changes nothing, a PDF gets none, an upload makes it with the uploader) and the service.
- **Changed from the plan:** **no column and no migration** — the key is derived from the file's own name
  (`private/CardReceiptThumbs/240/<name>`). **No backfill script and no S3 backfill to approve** — old receipts fill themselves in as they
  are shown. Kept under a **different prefix** from `private/CardReceipts/` so the audit's listing, the archive and the scripts never see a
  derived file. No delete path: the app never deletes receipt files. Cache header unchanged (`private, max-age=3600`).
- **Not done:** removing `sharp` from the cold path (the on-the-fly fallback still imports it, lazily, when a copy is missing); other widths are not kept.
- **Not verified:** a real S3 write from the Lambda role into `private/CardReceiptThumbs/` (it writes `private/CardReceipts/` the same way, but
  the role was not checked), `sharp` on Lambda, real timings. Check one thumbnail after deploy: open Expenses, then look in the bucket.
