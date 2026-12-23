# CC Receipts — proposed structure, phases and acceptance criteria

**Status 2026-12-23: phases 1–4 built on `feat/cc-receipts-audit-fixes`, uncommitted, not merged; see `ISSUES.md` for what was left out.** (Original note: Phase 2 starts only on the owner's approval.) Rules to follow when it does: `RULES_INDEX.md`, `docs/CC_RECEIPTS_RULES.md` (edited in the same commit as any rule change), CLAUDE.md shared-component audit for `Pagination`, `RowMenu`, `DashboardAddButton`.

## File structure (justified)
| Change | Why |
|---|---|
| Split `CardReceiptsPage.tsx` (777 lines): `ExpensesTab.tsx`, `WaitingTab.tsx`, `ListStates.tsx` (loading / error-with-retry / empty) | The error-shows-empty bug (R-01) lives in one long conditional; a state component makes it testable. One job per file (owner's rule), not a line limit. |
| New `components/ReceiptUpload.tsx` + `useReceiptUpload.ts` (progress, timeout, cancel, retry, kept `File`) | R-03 / R-04 / R-05 are one control; `ExpenseForm.tsx` only composes it. |
| New `src/components/shared/UploadField` **only if** Visits / Resources adopt it | Share with the Dashboard's photo uploads; otherwise keep it in the module. |
| Server `src/routes/cardReceipts.ts` (1 661 lines): move list/read routes to `cardReceiptsList.ts` | Isolates the paginated list work (R-07–R-09); no path or middleware order changes (route-table snapshot). |
| `Thumb` → `ReceiptThumb.tsx` (alt text, `role="img"`, `?w=240`) | R-06, R-12. |
| Keep as is | `useCardReceipts.ts` (one data hook), `receiptApproval.ts` (never re-implemented). |

## Phases
1. **Safe UX fixes** (frontend only, no API): R-01, R-02, R-05, R-12, R-13, R-14.
2. **Upload resilience** (frontend + small API): R-03, R-04.
3. **Payload and images**: R-07, R-06 (thumbnail endpoint + backfill), R-08, R-09 migration, R-10, R-11.
4. **Verification pass** at the six widths; before/after numbers.

## Acceptance criteria
- R-01: with the list request failing, no "No receipts" text; a Try again button reloads; Playwright test.
- R-02: at 768 px the row ⋯ menu and Receipt are reachable; no horizontal clipping.
- R-03/04: a mocked hung upload shows Cancel after 45 s and keeps typed data; a failed upload offers Try again with the same photo.
- R-05: no overlap at 320 / 375 / 390.
- Axe: zero serious/critical on Expenses, Waiting, Statements, Add receipt at 390 and 1440.
- Keyboard: every control in the first 30 Tab stops shows a visible focus ring.
- Touch targets ≥ 44 px on coarse pointers; Dashboard pagers re-checked.
- Performance figures in `PERFORMANCE.md` met; `npm test`, typecheck, build pass; new source ≥ 90 % coverage.
- **Still to verify by a human:** real logins/permissions, real iPhone and Android camera + keyboard, real receipt sizes, RDS/Lambda timings.
