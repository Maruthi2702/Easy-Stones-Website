# CC Receipts module audit — phase 1 (review only)

Status: **awaiting owner approval. No application code was changed.** Only files under this folder were added.

Review canvas (screens, findings, proposed designs, clickable prototype, performance, plan): https://claude.ai/artifact/MPXJaCVFJpJrhyYPfRaZey

| Part | File |
|---|---|
| 1 Inventory and workflow map | [INVENTORY.md](INVENTORY.md) |
| 2 Findings (15, prioritised, with evidence and files) | [ISSUES.md](ISSUES.md) |
| 3 Current-state screenshots (≈100, six widths) | `screenshots/current/` |
| 4–5 Proposed designs and prototype | the canvas above; source in `prototype/` |
| 6 Performance baseline and plan | [PERFORMANCE.md](PERFORMANCE.md) |
| 7 Structure, phases, acceptance | [PLAN.md](PLAN.md) |

## Highest-impact recommendations
1. Upload that survives weak signal: progress, timeout, Cancel, Retry that keeps the photo (R-03, R-04, R-05).
2. A failed load must never read as "No receipts" (R-01).
3. Fix the 768 px tablet table (R-02).
4. Real thumbnails and a lighter list payload (R-06, R-07).
5. Accessibility and keyboard focus pass (R-12, R-13).

## Reproduce
Synthetic data only (`capture/fixture.mjs`). `npm run build` (empty maps key) → `vite preview --port 4181` → `node capture/capture.mjs screenshots/current http://127.0.0.1:4181 <axe.min.js>` and `node capture/probe.mjs …`; DB bench: `npx tsx capture/bench-receipt-queries.ts`.

## Tested vs not
Tested: layout at 320/375/390/768/1024/1440 (accounting and plain-holder personas), loading/empty/error/slow/upload-fail/save-fail states, axe, Tab order, Esc, hung upload, tab-switch refetches, 20 000-row query bench, cold-open asset sizes.
Not tested / not measured: see the last section of [ISSUES.md](ISSUES.md) (real logins, real phones, real file sizes, RDS/Lambda/S3, dark mode, zoom, offline save, double-tap Send, admin Categories, statement upload and export dialogs).
