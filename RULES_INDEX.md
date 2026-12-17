# Rules index: check this before adding, changing or removing anything

`CLAUDE.md` holds the full rules for every module (one section each). This file is the
short route into it: **what to check, per area, before and after a change.** It does not
repeat the rules; if the two ever disagree, `CLAUDE.md` wins and this file is fixed.

## The routine (every add / change / remove)

1. **Find the area** below and read its `CLAUDE.md` section in full (grep the heading).
   A change spanning two areas follows both.
2. **Find the shared piece** the area says to use (component, rules file, route, hook)
   and use it. Never hand-roll what one of them already does.
3. **Removing** something: grep every user of it first (`grep -rn "<Name" src/`),
   including other modules, CSS, tests, scripts, the Excel / PDF exports and the phone
   layouts. A rule that names it in `CLAUDE.md` is edited in the same change.
4. **Server code?** Check the permission (no route answers "any login"), the migration
   (Postgres tables / columns reach RDS only via `npm run pg:migrate -- --apply`, before
   the push) and the Lambda deploy (a push to `main` deploys Render only).
5. **A rule changed or a module added / removed?** Update its `CLAUDE.md` section (and this
   index) in the same commit, and move anything superseded out instead of stacking a
   second paragraph on top.
6. **Say it in the answer**: which rules were checked, and which part could not be
   verified (nothing here has been opened in a real browser or on a real phone unless the
   section says so).
7. Standing owner rules: push to `main` only when told; no reminder emails until told;
   ≥ 90 % coverage for every source file pushed; never keep a live-site login;
   `KNOWN_ISSUES.md` entries are not fixed unless asked.

## Rules that apply to every change

| If the change touches… | Check (CLAUDE.md section) |
|---|---|
| A shared component (`src/components/shared/**`): render, position, z-index, overflow, portal, click-outside | Shared components: audit every usage; CustomSelect incident |
| Any list with pages | Pagination |
| Any form or pop-up | Forms: one template (`FORM_TEMPLATE.md`); Phones: pop-ups, sheets and the iPhone keyboard |
| A date / month / year field, a week | Dates: one calendar |
| A location field or filter | Locations: one dropdown |
| A customer dropdown, a rep dropdown or filter | Customers; Sales reps |
| A staff screen's top offset | No site header on the staff screens (`--app-header-h`) |
| A new route | No route answers "any login"; Deploying server code |
| A new table or column | Postgres on AWS RDS (schema + `src/db/copy/` line + drizzle migration) |
| An upload or delete of a file | File storage (`fileStore.ts`) |
| An email | Email (`sendEmail` only) |
| A password or sign-in | Passwords; Staff sign-in |
| A server `.ts` file or import | TypeScript and Node 24 (`.ts` in every import, erasable syntax only) |
| A new screen or file | Code layout: one folder per module |

## By module

| Area | Section(s) in CLAUDE.md | The one thing to reuse |
|---|---|---|
| Customers (list, Add / Edit, drawer, profile tabs Visits · Resources · Contacts · Network · Sales Report · Details, imports) | **`docs/CUSTOMERS_RULES.md`: one heading per screen / tab** (read it first); dated history in CLAUDE.md → Customers; Customer profile header and tabs; Network; Details tab; Sales Report tab; SPS customer import | `/api/customers` only, `useCustomerOptions`, `customerRecord.ts`, `customerAccess.ts`, shared `Pagination` |
| Dashboard (Visits, Resources, Follow-ups, Calendar) | **`docs/DASHBOARD_RULES.md`: one heading per tab** (read it first); history and owner quotes in `docs/DASHBOARD_HISTORY.md`; short summary in CLAUDE.md → Dashboard | `DashboardHeader`, `DashboardAddButton`, `DashboardSearch`, `followUpList.ts`, `teamScope.ts`, `visitCadence.ts`, `salesGoals.ts` |
| Visits, resources, comments, location stamp | `docs/DASHBOARD_RULES.md` (location stamp, comments, goals, schedule; history in `docs/DASHBOARD_HISTORY.md`); CLAUDE.md → Saving a visit; Visit types and Resource types; Moda counts; Resources and Team Files | `routes/visits.ts`, `useLocationReading` (+ `loggedFrom`), `visitComments.ts`, `useVisitTypes`, `recountModa` on every resource write |
| Calendar / scheduling | Scheduling; Sales Planner on a phone | `ScheduleActivityForm`, `visitSlots.ts` |
| Route Planner (map, rail, Filter, Plan day, Customers, Schedule, Leads, the open customer, the phone leads screen) | **`docs/ROUTE_PLANNER_RULES.md`: one heading per panel** (read it first); dated text in CLAUDE.md → Route Planner: scoped reps; Route Planner on a phone: Find new leads | `routePlannerScope.ts`, `RepFilterPicker`, shared `CustomerDrawer`, `ScheduleActivityForm`, `visitSlots.ts` |
| Check In (staff page, self check-in kiosk, Check-In Log, Selection Sheet print / email) | **`docs/CHECK_IN_RULES.md`: one heading per screen** (read it first); dated text in CLAUDE.md → Check In permissions; Selection Sheet | `checkInAccess.ts`, `checkInClock.ts`, `sheetDoc` (print and email change together) |
| Users, roles, locations, team access, presence | Users, Roles & Permissions; Who is online; Send Notification | `usersAccess.ts` (one switch per action), `teamAccess.ts` |
| Location tracking, iOS / Android / RN app | iOS app and Team Location; Location tracking v2; Phones | `locationTracking.ts`, `CONSENT_VERSION`, `mobile/README.md` |
| Credit Card Receipts (Expenses, Waiting for me, **Statements**, Cards, Receipt Categories, approvals, reminders, audit) | **`docs/CC_RECEIPTS_RULES.md`: one heading per tab** (read it first); history and owner quotes in `docs/CC_RECEIPTS_HISTORY.md`; short summary in CLAUDE.md → Credit Card Receipts; Card receipt reminders as one digest | `cardReceipts.ts`, `receiptApproval.ts`, `chargeChange.ts`, `statementMonth.ts`, `statementFile.ts`, `amexStatement.ts`; reminder emails stay off |
| Payments (Operations → Payments: one page, by screen and flow) | **`docs/PAYMENTS_RULES.md`** (read it first); dated text in CLAUDE.md → Payments: one entry per payment | `paymentsReceived.ts`, `dailyReportPayments.ts` |
| Daily Report | Daily Report (log, More menu); Incident: Daily Work Report; no by-screen file yet | `dailyReportLog.ts`, `dailyReportPayments.ts` |
| Deliveries / transfers | Resources and Team Files (incoming transfers); `src/features/delivery/README.md`; `KNOWN_ISSUES.md` | `transferAccess.ts`, `transferDirection.ts` |
| Cart & Holds, Inventory, Purchasing | Cart ticks are instant; Inventory stock imports; Supplier POs and the supplier portal | `cartStore.ts`, `inventoryStockImport.ts`, `supplierBlocks.ts`, `supplierAccess.ts` |
| Permits | Permits: sources and the accuracy rules | one rules file + one reader per source, `rules.test.js` contract |
| Multifamily Leads | Multifamily Leads | `projectLeads.ts`, `projectLeadAccess.ts` |
| Voice assistant | Voice assistant | `assistantContract.ts` first, then the rest |
| Deploy / infra | Deploying server code; Postgres on AWS RDS; File storage; Email | `lambda:verify`, then `lambda-deploy.ts --all` from a clean checkout |

## Checking what a change did to these rules

Before saying a change is done: re-read the area's section, confirm each "never / always /
one …" line in it still holds for the diff, and run `npm run typecheck` plus the area's tests.
If the diff makes a sentence in `CLAUDE.md` false, fix the sentence in the same commit.
