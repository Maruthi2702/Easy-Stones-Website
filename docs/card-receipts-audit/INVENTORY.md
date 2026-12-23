# CC Receipts — screen inventory and workflow map

Source of truth for behaviour is `docs/CC_RECEIPTS_RULES.md`; this page only maps what exists. "Existing" = in the app today. "Proposed" is listed separately in `PLAN.md` and the canvas.

## Screens (existing)
| Screen | Where | Code | Notes |
|---|---|---|---|
| Expenses | Sales → Credit Card Receipts | `CardReceiptsPage.tsx`, `components/ExpenseList.tsx`, `PhoneRows.tsx` | Search, Filters (shared `LocationFilter`), month stepper, table (desktop) / cards by day (phone), pager (shared `Pagination`), round camera FAB on phone |
| Waiting for me | tab | same page, `scope=waiting` + `todo` | Approve / Send back inline; count badge |
| Statements | tab | `statements/*` | One bank at a time; upload, month pick, tie-out, matches |
| Cards | tab | `components/Cards*` | Cardholders and cards |
| Receipt Categories | Admin | `categories/*` | Category list |
| Expense drawer | dialog | `components/ExpenseDrawer.tsx` | Receipt image, history, actions |
| Full-size viewer | dialog | shared viewer (`components/shared/viewer/`) | Zoom, pinch, pages, ‹ › |
| Add / Edit receipt | FormModal | `components/ExpenseForm.tsx` | Pick/take photo → scan → fill → category → Send for approval; "I lost it"; Add another file (≤ 5) |
| Add choice, More menu, Filters panel, Export / Audit | menus & dialogs | page + `bulk/*` | |

## Workflow map
1. **Create** — pick photo → `POST /attachments` (private S3) → scan (`cardReceiptScan`) fills merchant/date/total/category → Send → `POST /expenses` with client id (`alreadySaved` on repeat).
2. **View / search / filter** — `GET /expenses?scope&month` (whole period; pagination client-side), filters in the page.
3. **Approve / send back** — server-side `receiptApproval.ts` rules; screen mirrors the per-viewer `actions`.
4. **Match** — Statements upload → same bank, same card, exact amount, ≤ 3 days.
5. **Void / delete / No receipt** — row ⋯ menu (`RowMenu`).

## Roles and switches (by switch, never by role name)
`use_card_receipts` (own receipts) · Approve · Accounting approval · Second approval (own branches / any receipt) · Own receipts are private · statement, card and category switches. See rules file §Permissions. Verified from code/docs only — not exercised with real logins.

## API (`/api/card-receipts`, ~67 routes) — the ones this audit touched
`GET /me`, `/expenses`, `/expenses?scope=waiting|todo`, `/cardholders`, `/add-for-holders`, `POST /attachments`, `POST /expenses`, `PATCH/PUT /expenses/:id`, `GET /files/:name`, scan, statements, reminders.

## Shared with the Dashboard (reuse, keep module behaviour)
`DashboardSearch`, `LocationFilter`, `Pagination`, `RowMenu`, `PeopleField` are already shared. Not shared but should be: the round + button (`DashboardAddButton`), loading / error / empty blocks, and the upload-with-progress control (new).
