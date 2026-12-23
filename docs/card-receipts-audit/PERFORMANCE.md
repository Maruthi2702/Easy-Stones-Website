# CC Receipts — performance baseline and optimisation plan

**Caveat first:** database numbers are from PGlite (in-process Postgres) with 20 000 synthetic expenses — they show *relative* cost and payload size, not RDS or Lambda latency. Browser numbers are a production build on localhost, no throttling, mocked API. No RDS, Lambda, S3 or CloudFront timing was measured.

## Baseline
### Database (`capture/bench-20000-result.txt`, 60 holders, 24 months, 80 000 history lines, median of 7)
| Query | Median | Rows | JSON |
|---|---|---|---|
| Month list, everyone | 35 ms | 557 | 745 KB (482 KB without `history`) |
| Month list, one holder | 1.5 ms | 9 | 10 KB |
| Month list, team of 10 | 7 ms | 95 | 124 KB |
| Waiting, any month | 338 ms | 5 715 | 7.7 MB (stress mix) |
| Todo, one holder | 5.7 ms | 95 | 101 KB |
| Custom range, 12 months, everyone | 544 ms | 10 032 | 13.4 MB (seq scan, no `day` index) |
| File / hash / id lookups | 1–1.6 ms | 1 | — |
No N+1: history is grouped once. Indexes present: `(month,day)`, `(user_id,month)`, `(status,user_id)`, `receipt_hash`, `receipt_url`, GIN on `more_receipts`.

### Browser (`capture/assets-result.txt`, `capture-results.json`)
- Cold open: 86 JS files 1 860 KB raw / 589 KB gzip; 11 CSS 551 KB / 103 KB gzip; one 47 KB font. CardReceipts chunk 257 KB / 73 KB; a shared chunk with SheetJS is 497 KB / 160 KB gzip.
- Open-time waterfall on the tab: `/me` → `/expenses?scope&month` → `?scope=waiting` → `?scope=todo` → `/cardholders`, `/add-for-holders`; plus ~8–9 unrelated Sales-shell reads.
- 60 rows = 93 KB list (≈ 1.5 KB/row); 49 thumbnail requests at open. Tab switches: 0 refetches.

## Plan (evidence-based, smallest safe step first)
1. **Drop `history` + `reminders` from list rows** (≈ −35 % payload); drawer fetches one expense. Safe: additive endpoint, then remove fields.
2. **Thumbnails**: 240 px variant generated at upload; lazy backfill; same private cache. Biggest likely win on phones — *measure real file sizes first*.
3. **Server pagination** (`limit/offset/total`) for waiting and ranges; push approver scope into SQL for `waiting`.
4. **Index** `card_expenses(day desc, created_at desc)` via a drizzle migration (applied on Render before the push).
5. **Parallelise / merge the open waterfall**: one `GET /bootstrap` (me, cardholders, add-for-holders) or fire them together.
6. **Load Dashboard data only on the Dashboard tab** (shell change — audit both screens).
7. **Trace the xlsx static import** and move it behind the dynamic one.
Not recommended without evidence: caching list responses (data changes with approvals; 30 s return-refresh already exists), batching beyond #5.

## Acceptance (before / after, same bench + capture scripts)
Month list JSON ≤ 60 % of baseline · open-time image bytes down by the thumbnail ratio measured on real files · waiting query p95 ≤ 100 ms at 20 000 rows (PGlite) · cold-open JS gzip not larger · all 6 widths still free of horizontal overflow.


## After (2026-12-23, same scripts, `screenshots/after/`)
| Measure | Before | After |
|---|---|---|
| Cold-open JS, 86 files | 1 860 KB raw / 589 KB gzip | 1 379 KB raw / **435 KB gzip** (−26 %) |
| Cold-open CSS | 551 KB / 103 KB gzip | 553 KB / 104 KB gzip |
| Shared chunk with SheetJS in first load | 497 KB / 160 KB gzip | 16 KB (xlsx 492 KB, only on screens that need it) |
| API requests when the tab opens (Waiting scene, 390 / 1440) | 21 / 64 | 16 / 59 (Dashboard reads gone) |
| Axe nodes (all scenes) | label mismatch 17, aria-prohibited 9, nested 1, required-children 1, scroll-region 1, contrast 9 | label mismatch 18, contrast 10, **rest 0** |
| Keyboard stops with no focus ring (first 30) | 26 | **0** |
| Document overflow at 320–1440 | 0 | 0 |
| List payload, month list | history on every row | history omitted (bench: 745 → 482 KB at 557 rows, ≈ −35 %) |
| `day` index | none | built, **migration 0064 not applied** |

**Not measured:** thumbnail byte savings (the synthetic receipt is 1 KB), RDS / Lambda / S3 timings, `sharp` on Lambda, low-end phones.
The waiting query (R-08) and server paging are unchanged, so the 338 ms / 7.7 MB waiting figure and the 544 ms / 13.4 MB range figure still stand (the `day` index should help the range once applied; not re-benchmarked).
