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
   the push) and the Lambda deploy (a push to `main` deploys Render, and AWS only through `deploy-aws.yml` once `AUTO_DEPLOY` is `on`).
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
| An email | Email (`sendEmail` only, with its `kind`); Email log |
| A password or sign-in | Passwords; Staff sign-in |
| A server `.ts` file or import | TypeScript and Node 24 (`.ts` in every import, erasable syntax only) |
| A new screen or file | Code layout: one folder per module |

## By module

| Area | Section(s) in CLAUDE.md | The one thing to reuse |
|---|---|---|
| Customers (list, Add / Edit, drawer, profile tabs Visits · Resources · Contacts · Network · Sales Report · Details, imports) | **`docs/CUSTOMERS_RULES.md`: one heading per screen / tab** (read it first); dated history in CLAUDE.md → Customers; Customer profile header and tabs; Network; Details tab; Sales Report tab; SPS customer import | `/api/customers` only, `useCustomerOptions`, `customerRecord.ts`, `customerAccess.ts`, shared `Pagination` |
| Dashboard (Visits, Resources, Follow-ups, Calendar) | **`docs/DASHBOARD_RULES.md`: one heading per tab** (read it first); history and owner quotes in `docs/DASHBOARD_HISTORY.md`; short summary in CLAUDE.md → Dashboard | `DashboardHeader`, `DashboardAddButton`, `DashboardSearch`, `followUpList.ts`, `teamScope.ts`, `visitCadence.ts`, `salesGoals.ts` |
| Visits, resources, comments, location stamp | `docs/DASHBOARD_RULES.md` (location stamp, comments, goals, schedule; history in `docs/DASHBOARD_HISTORY.md`); CLAUDE.md → Saving a visit; Visit types and Resource types; Moda counts; Resources and Team Files (**Team Files: `docs/TEAM_FILES_RULES.md`**) | `routes/visits.ts`, `useLocationReading` (+ `loggedFrom`), `visitComments.ts`, `useVisitTypes`, `recountModa` on every resource write |
| Calendar / scheduling | Scheduling; Sales Planner on a phone | `ScheduleActivityForm`, `visitSlots.ts` |
| Route Planner (map, rail, Filter, Plan day, Customers, Schedule, Leads, the open customer, the phone leads screen) | **`docs/ROUTE_PLANNER_RULES.md`: one heading per panel** (read it first); dated text in CLAUDE.md → Route Planner: scoped reps; Route Planner on a phone: Find new leads | `routePlannerScope.ts`, `RepFilterPicker`, shared `CustomerDrawer`, `ScheduleActivityForm`, `visitSlots.ts` |
| Check In (staff page, self check-in kiosk, Check-In Log, Selection Sheet print / email) | **`docs/CHECK_IN_RULES.md`: one heading per screen** (read it first); dated text in CLAUDE.md → Check In permissions; Selection Sheet | `checkInAccess.ts`, `checkInClock.ts`, `sheetDoc` (print and email change together) |
| Users, roles, locations, team access, presence, side nav order | **`docs/USERS_ROLES_RULES.md`: one heading per page / flow** (read it first); CLAUDE.md → Users, Roles & Permissions; Who sees whom; Who is online; Staff sign-in; Passwords | `usersAccess.ts` (one switch per action), `teamAccess.ts`; **never a role's name — `noRoleNames.test.ts` fails on it** |
| Location tracking, Team Location, Send Notification, Locate now, the phone collector (iOS / Android / RN app) | **`docs/LOCATION_TRACKING_RULES.md`: one heading per screen / flow** (read it first); CLAUDE.md → iOS app and Team Location; Location tracking v2; Send Notification; Phones | `locationTracking.ts`, `CONSENT_VERSION`, `mobile/README.md` |
| Credit Card Receipts (Expenses, Waiting for me, **Statements**, Cards, Receipt Categories, approvals, reminders, audit) | **`docs/CC_RECEIPTS_RULES.md`: one heading per tab** (read it first); history and owner quotes in `docs/CC_RECEIPTS_HISTORY.md`; short summary in CLAUDE.md → Credit Card Receipts; Card receipt reminders as one digest | `cardReceipts.ts`, `receiptApproval.ts`, `secondApprovalLimit.ts` (the per-role second-approval limit, saved on each receipt when sent), `chargeChange.ts`, `statementMonth.ts`, `statementFile.ts`, `amexStatement.ts`, `receiptLink.ts` (every push / email link to one receipt), `merchantCategory.ts` (a merchant's usual category, offered on a new receipt), `services/rolePermissions.ts` (a staff list with each role's switches: approval reads switches, never role names); reminder emails stay off |
| Payments (Operations → Payments: one page, by screen and flow) | **`docs/PAYMENTS_RULES.md`** (read it first); dated text in CLAUDE.md → Payments: one entry per payment | `paymentsReceived.ts`, `dailyReportPayments.ts` |
| Daily Report (Day sheet by section, All locations, Month, More / View Log, Save · Submit · Reopen, the 11:59 auto-submit) | **`docs/DAILY_REPORT_RULES.md`** (read it first); dated text in CLAUDE.md → Daily Report: More menu and View Log; Incident: Daily Work Report | `dailyReportLog.ts`, `dailyReportPayments.ts` |
| Deliveries / transfers (office board, read-only board, driver view, Pending / Cancelled, Add / Edit form, ePOD, order search, Incoming transfer, Log arrival) | **`docs/DELIVERIES_RULES.md`** (read it first); `src/features/delivery/README.md` (architecture); CLAUDE.md → Resources and Team Files (incoming transfers); `KNOWN_ISSUES.md` | `transferAccess.ts`, `transferDirection.ts`, `deliveryNumber.ts` (one live ticket per number) |
| Cart & Holds (cart, checkout, list, hold page, forms, letter, expiry job) | **`docs/HOLDS_RULES.md`** (read it first); CLAUDE.md → Cart ticks are instant; Inventory stock imports | `cartStore.ts`, `holdRules.ts`, `permissions.ts` |
| Supplier POs, Incoming Material, the supplier portal | **`docs/SUPPLIERS_RULES.md`: one heading per screen / flow** (read it first); CLAUDE.md → Supplier POs and the supplier portal | `supplierBlocks.ts`, `supplierAccess.ts` |
| Inventory, Purchasing workbench | Inventory stock imports; `docs/purchasing-architecture.md`, `docs/purchasing-workbench.md`; `INVENTORY_MODULE_PLAN.md` (no by-screen file yet) | `inventoryStockImport.ts` | `cartStore.ts`, `inventoryStockImport.ts`, `supplierBlocks.ts`, `supplierAccess.ts` |
| Permits (the page, the daily pull and the accuracy checks, one row per source) | **`docs/PERMITS_RULES.md`** (read it first); CLAUDE.md → Permits: sources and the accuracy rules | one rules file + one reader per source, `rules.test.ts` contract |
| Multifamily Leads (Companies, Projects, drawers, Filters, the three-step import and Undo, Export, Take / Release) | **`docs/PROJECT_LEADS_RULES.md`** (read it first); CLAUDE.md → Multifamily Leads | `projectLeads.ts`, `projectLeadAccess.ts` |
| Team Files (folder tree, Nation Wide and location folders, Pinned / Recent, upload queue, viewer) | **`docs/TEAM_FILES_RULES.md`**; CLAUDE.md → Resources and Team Files | `src/db/teamFiles/` (never the model), `teamFilesScope.ts`, `teamFilesAccess.ts`, `teamFiles.ts` |
| Voice assistant | Voice assistant · [`docs/VOICE_ASSISTANT_RULES.md`](docs/VOICE_ASSISTANT_RULES.md) (by flow: conversation, failure ladder, Admin → Voice Assistant) | `assistantContract.ts` first, then the rest |
| Email log (Admin → Email Log: every email sent, who got it, which feature and server) | CLAUDE.md → Email log; Email: Amazon SES first | `sendEmail` + `kind`, one entry per email (`message_id`; `recordEmails` = one email) (`EMAIL_KINDS` in `utils/emailLog.ts`), `keepBody: false` for a sign-in link, `view_email_log`, shared `Pagination` / `LocationFilter` / `DashboardSearch` / `FormModal` |
| **Whose work someone sees** (any screen or route that shows or changes another person's visits, resources, follow-ups, calendar, goals, location or sends them something; Reports to; the Org chart; a role's level picker) | CLAUDE.md → **Who sees whom**; `docs/USERS_ROLES_RULES.md` → Who sees whom; Dashboard (rep's branch, never the customer's) | **`scopeOf(viewer, '<feature>', staff)`** (`teamScope.ts`) over `accessLevels.ts` `FEATURES`; `orgChart.ts` (`reportsToProblem` for any Reports to write); a level is switches, never a role's name; `accessGuard.test.ts` + `accessParity.test.ts` fail on a hand-built team. Skip rule `SKIP_RULE_ON` stays false until the owner signs it off. Migration `0065` is not applied until the owner says |
| Weekly Report (Sales → Weekly Report: a rep's week drafted by Claude, edited, emailed to their manager; Team view) | CLAUDE.md → Weekly Report; docs/WEEKLY_REPORT_RULES.md; Users, Roles → Reports to | `utils/weeklyReport*.ts`, `canOpenWeeklyReport` + the three `*_weekly_report` switches (never a role name), `sendEmail` + `kind: 'weekly_report'`, `startBackground('weekly-report-draft')`, `FormModal`, shared `Pagination`, calendar pickers; reminders stay OFF |
| Deploy / infra | Deploying server code; Postgres on AWS RDS; File storage; Email | `lambda:verify`, then `lambda-deploy.ts --all` from a clean checkout, or `.github/workflows/deploy-aws.yml` (`docs/AUTO_DEPLOY.md`) |
| Lambda cold start (what loads before the first request) | Deploying server code → Cold start; `src/lambda/README.md` "A smaller cold start" | `scripts/lambdaLazy.ts` + `src/lambda/lazyPackage.ts` (lazy packages), `src/utils/pdfColour.ts`, `scripts/lambda-stack.ts`, `scripts/lambda-coldstart.ts` |
| Front-end release (the site on `app.easystones.com`) | Deploying server code → The site is its own deploy | `npm run site:release` (`--dry-run` first); `src/utils/siteRelease.ts` |
| Retiring Render (its old address) | Deploying server code → Render's old address; `docs/RENDER_RETIREMENT.md` | `RENDER_REDIRECT_TO` (`src/server/renderRedirect.ts`, off unless set) |

## Checking what a change did to these rules

Before saying a change is done: re-read the area's section, confirm each "never / always /
one …" line in it still holds for the diff, and run `npm run typecheck` plus the area's tests.
If the diff makes a sentence in `CLAUDE.md` false, fix the sentence in the same commit.
