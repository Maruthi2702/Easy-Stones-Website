# Daily Report: rules and guidelines

Operations → **Daily Report** (nav `daily_report`, `src/features/dailyReport/`): the **Daily Work Report**, one
sheet per branch per day, signed off (submitted) every evening and emailed as a PDF. It has two views, **Day** and
**Month**, and the Day view has an **All locations** reading and a **sheet** per branch. This file is organised by
**view and section**: the top bar, the Day sheet (one heading per section), All locations, Month, More (PDF, email,
CSV, View Log), and the three flows that change a day's state (Save, Submit, Reopen) plus the 11:59 PM auto-submit.

**How to use this file.** Before adding, changing or removing anything on the Daily Report, read "Rules that never
change", the heading of the view or section you are touching, and **Save, Submit, Reopen** (the 2026-08-28 incident
is about exactly that path). Check each "never / always / only" line against the diff. If the diff makes a line
false, fix the line in the same commit.

**Source of truth.** This is the by-screen reading of `CLAUDE.md` → **Incident: submitting a Daily Work Report
wiped its own slabs/transfers (2026-08-28)**, **Daily Report: More menu and View Log (2026-11-04)**, **Payments:
one entry per payment** (the part where the report reads Payments), the Daily Report bullets in **Automated tests are
narrow**, and the code: `src/routes/dailyReports.ts`, `src/jobs/autoSubmitDailyReports.ts`, `src/utils/dailyReport*.ts`,
`src/utils/transferDirection.ts`. Open and fixed problems are in `KNOWN_ISSUES.md` (**Transfers & Daily Report**,
**Operations tabs review → Daily Report**): don't fix an entry there unless asked. If this file and `CLAUDE.md`
disagree, `CLAUDE.md` wins and this file is fixed. Design canvases: none exist for the sheet itself.

Standing rules that apply here too: push to `main` only when told; server changes need the Lambdas redeployed
(`CLAUDE.md` → Deploying server code); ≥ 90 % coverage per pushed source file; Daily Reports are on **Postgres**
(operations cutover 2026-11-14, read through `src/db/dailyReports/`; MongoDB is a stale copy, and the router still
builds a new report through the `DailyReport` model); nothing below has been opened in the real app with real logins
or on a real phone unless a line says so: say that in the answer.

---

## Rules that never change

**What a report is**
- One report per **branch and day** (unique `{ date, location }`). **A branch's day is its own clock**
  (`branchDayWindow`, `branchNow`, `src/config/branches.ts`), never the viewer's browser or the server's. Check-ins
  are counted in that day window on that date's offset.
- **Half the sheet is the system's** (Visitors → Homeowners, Deliveries / Pick-ups counts, Returns, the transfer
  lines, and Payments from 2026-11-02) and arrives filled in and marked "auto". **Those cells are read-only on
  purpose** (owner, 2026-10-05; memory *daily-report-system-counts-read-only*): **fix the source (check-in log,
  delivery board, Payments page), never the report.** Typed: Fabricators, Designers, Sinks, container lines, the
  slab figures (editable, see below), hand-added transfer lines, Notes. **Never make an auto cell typeable.**
- A figure nobody entered is **`null` ("unsaid"), never 0**; a typed 0 is a real answer (`numOrNull`). "No payments
  recorded" and "no money taken" are different statements (`paymentsSaid`).

**Status and locks**
- A report is a **draft** or **submitted** (a `closed` value is accepted on save and treated as a draft write).
  **A submitted report is never re-derived and never written**: its figures are the record of what was true at
  sign-off. A delivery edited next week must not rewrite last Tuesday.
- **Only the server decides what a save may write on a submitted day**: `PUT` answers **409** ("This day has been
  submitted. Reopen it to make changes.") and the write itself is conditional on `status != 'submitted'`
  (`writeDraft`), so an autosave racing a submit can't un-submit a day.
- **A submit is claimed atomically** (`claimSubmission`, shared by the Submit button and the 11:59 job): only one of
  a racing submit, a second click, another tab or the job flips the day, and **only the winner sends the email**.
- **Reopen needs a reason** (4+ characters), puts the day back to a draft, and is its own permission. Reopening
  **unlocks that day's Payments** too.

**Permissions** (Users & Roles → **Daily Report** card, `pagePermissions.ts`): `view_daily_report` (open the page,
Month, PDF, email, CSV, log), `edit_daily_report` (fill in and save), `submit_daily_report` (sign a day off),
`reopen_daily_report` (unlock). **The server checks each** (`canView` / `canEdit` / `canSubmit` / `canReopen`); the
screen only mirrors them (no Submit button without Submit, read-only sheet and a "Read only" badge without Edit, no
Reopen button without Reopen). A login without View sees "You don't have access to the Daily Report" with the
permission to ask for. **Branch access is `assignedLocations`** (`allowedLocations` / `canSeeLocation`, `'*'` = every
real branch; a name that isn't a real branch is never allowed): another branch answers 403 "That branch is not
assigned to you."

**Shared pieces (reuse, never rebuild):** the shared `LocationFilter` (branch pick), `DatePicker` / `MonthPicker`
(`CLAUDE.md` → Dates: one calendar), `orderLocations` (the transfer route cells put this report's branch first),
`FormModal` (View Log, email), `useLocationFilter('dailyReport', …)` (opens on the person's home branch), the
`transferDirection.ts` rules (never re-implement a line's key, direction or count), `dailyReportPayments.ts`.

---

## Top bar (`ReportTopBar.tsx`, `DailyReportTab.tsx`)

- Title **Daily Work Report**; a **Day | Month** switch; a stepper over **one date both views share** (Day: ‹ date
  picker ›, a **Today** button when not on today; Month: ‹ month picker ›, **This month**); the **branch** picker; **More**;
  **Submit day** or **Reopen**.
- **Branch**: with more than one assigned branch the shared `LocationFilter` is offered and its "All" is the
  sheet's **ALL** (the every-branch reading); with exactly one branch there is no choice and no All, only a label
  with the branch name. The picker opens on the person's **home location**; the branch list is the person's
  **assigned** branches, never every branch the company has.
- **Submit day** shows only on a branch's day, not yet submitted, with Submit; disabled while loading, with no report
  or while saving. **Reopen** shows only on a submitted day with Reopen. Neither shows in Month or All locations.
- **More** holds the exports, then **View Log** under a line (a branch's Day only): see "More".
- The page's one error line sits under the bar (`dr-error`); "NoBranchNote" and the sheet sit under it.

## Day sheet (one branch's day; `DaySheet.tsx`)

Status line: **"<long date> · <branch>"** and a badge: `Draft · saved 4:12 PM` / `Saving…` / `Unsaved changes` /
`Submitted by <name>` / **`Submitted automatically`** (an auto-submit means the figures stand as left at 11:59, not
that anyone checked them: always say which) and **Read only** without Edit. Under it, the **day at a glance**
(`DaySummary`: five tiles, the same five the Month row lists, a Submit shortcut, and a completeness line that is a
nudge, **never a gate**: a branch that took no money has a legitimate zero and the report never refuses a sign-off
over it), then six sections in this order (two columns on a computer):

### Visitors (`VisitorsSection.tsx`) — auto + typed
Homeowners (the check-in log's count, **read-only**), Fabricators, Designers (typed), Total. Source label "N from
the check-in log". Footnote: someone who didn't sign in is checked in on the kiosk (Check In rules own that count).

### Delivery & Pick-Up Summary (`DeliverySection.tsx`) — auto + typed
Deliveries and Pick-ups: **Count read-only** (from the schedule: jobsite deliveries and will-calls, not cancelled,
filed under this branch), **Slabs editable**; Total row; **Returns** (count and slabs) **sit below the Total on
purpose** and are *not* added to what went out; **Sinks** typed. Rules (`deriveFromSystem`):
- Only tickets **filed under this branch** count; **a ticket with no branch counts on no report** and is reported
  (NoBranchNote, below), never on all 13.
- A will call (no truck) and a customer drop-off return (no driver) count although they have no `truckId`; a
  **cancelled** ticket counts nowhere.
- **Returns** fill only when there is a real, non-zero ticket count: blank stays blank (null ≠ 0).
- **Slabs start from what the tickets add up to and stay editable**; once a figure is on the report (auto-filled
  or corrected) later loads leave it alone (`applyDerived`, null-only fill). A figure typed by hand is "touched":
  see Save.

### Transfers (`TransfersSection.tsx`) — auto + typed
- **One line per transfer, each with its own Transfer #** (2026-10-15; a ticket line per ticket). **The count is the
  number of lines, never typed** (the month view, its PDF and the CSV total it). Ticket lines (`auto`) are
  read-only (route and number: **fix the ticket, not the report**) except the **Slabs**; they have no ✕ because
  they come back from the tickets on the next load (cancel the ticket to drop one).
- **Outgoing** = on the sender's **ship day**; **Incoming** = on the receiver's **arrival day**, only once the
  sender has it on a truck (a driverless transfer is still in Pending Deliveries and counts nowhere yet), never
  cancelled. Outgoing / Incoming slab totals at the foot.
- **Add** puts a hand-typed line (Transfer #, From — To, Slabs). **A hand-added line's direction is its route's**
  (`manualTransferDirection`: ending at this branch is Incoming, anything else Outgoing); a transfer number never
  has spaces, commas, semicolons or slashes (`cleanTransferNumber`).
- **A line that looks wrong warns, never blocks** (`manualTransferWarning`): the same number twice on the report,
  From = To, a route that doesn't include this branch (counts Outgoing), or a route already covered by a ticket
  line with no number (may be counted twice).
- A line's typed slabs are kept against **`transferLineKey`** (direction, route and transfer number or ticket), so
  two transfers on one route keep their own figures; a draft saved per route carries over where that's still one
  ticket (`upgradeHandSetKeys`).
- **Shipped earlier note** (`ShippedEarlierNote`): the board draws transfers on their arrival day even when they
  shipped in an earlier week; the note says how many, links to each ship day's report and flags one that is "Not
  filed yet" / "Not submitted yet", because **that** report counts them, not this one.
- **Log arrival** (Delivery Schedule) is the **one place a submitted report gains a line without being reopened**
  (`addTransferToSubmittedReports`): once, on the sender's ship day and the receiver's arrival day, with a log line
  `transfer_added`; a report that already has the ticket's line is left alone.
- **Receiving**: an incoming line mirrors the ticket's received state; **this endpoint never sets receipt itself**
  (Mark received is `PATCH /api/deliveries/:id/receive`, see `src/features/delivery/README.md`).

### Containers (`ContainersSection.tsx`) — typed
PO#, Material, Slabs; Add / ✕ per line; total slabs. **A blank PO# continues the line above** (one container with a
couple of colours), so the **container count is the number of distinct containers** (`groupContainers`), not lines;
a row added but not typed into counts as nothing and is dropped on save. **An odd slab count asks, never refuses**:
checked **per physical container** against the branch's usual (`slabExpectation`: the median of its last 60 days'
container lines once there are 6+, else ~100; the band is `centre/5` to `centre*3`). A figure outside the band is
shown with a warning, saved as typed.

### Payments (`PaymentsSection.tsx`) — auto from 2026-11-02
See **Payments** below.

### Notes (`ReportSection`) — typed, optional
One free-text box, saved with the day (trimmed).

---

## Payments on the report (the cross-module rule; full rules in `docs/PAYMENTS_RULES.md`)

- **From `PAYMENTS_FROM_PAGE_SINCE` (2026-11-02)** the grid is **read from the Payments page** (`paymentFigures`,
  voided entries never count; `applyDerived` sets every method; **Return is a fifth row, negative, and the total is
  the net**). Read-only on the sheet ("Entered on Operations → Payments; change them there. They lock when this day is
  submitted.").
- **"Nothing taken today"** (every method 0) is the one thing typed here and **stands while there are no entries**;
  a stored grid with no entries left goes back to *not recorded*, so a payment voided since doesn't linger.
- **Submit / auto-submit freeze it like every derived figure**; a day with only payments is "activity" for the
  11:59 auto-submit.
- **Days before 2026-11-02 keep their typed grid** (no Return row) and show "Payments page: $X (N entries) — Matches
  the total above / differs by …" under it (`usePaymentsSummary`; shows nothing extra when unreadable).
- The PDF, month view and CSV follow (CSV columns **Return count / Return amount**, **Payments total**).

---

## Flow: Save (autosave of the draft; `useDaySheet.ts`, `savePayload.ts`, `PUT /:date`)

- **Every save is a draft save** (`buildSaveBody` → `buildDraftPayload`): the figures nobody has hand-corrected go
  to the server **blank** (Deliveries / Pick-ups slabs → `null`; auto transfer lines dropped unless their slabs
  were touched) so they keep re-deriving from the schedule until someone corrects them, **instead of freezing at
  whatever they were when an unrelated field was edited.**
- **Touched figures** (`touchedCapacity`, `touchedTransferSlabs`) are the ones typed this visit **plus** what the
  server returns as `handSet` on load (`handSetFigures`): without `handSet`, a correction made yesterday would look
  untouched after a reload and the next save would blank it.
- **Autosave** is debounced (~1.2 s). **Nothing typed is ever dropped**: a pending save is **flushed** when the day,
  branch or view changes or the sheet unmounts (O12), and on the tab closing / reloading / app switch as a
  **keepalive** request (`useFlushOnPageHide`; on desktop the browser also asks "Leave site?" while one is waiting).
- **Numbered loads**: an answer for a day that is no longer on screen is ignored (O14), so tapping Next day twice
  can't mix days up.
- **A save refused as submitted (409)** reloads the day locked and **keeps saying why** (`SUBMITTED_NOTICE`),
  never wiping the message.
- The server's save cleans every field (`num` → 0 for unreadable, `numOrNull` → unsaid, `moneyOrNull`; transfer and
  container lines with nothing in them are dropped; a ticket line keeps up to 5 `ticketIds`; `updatedBy` is the
  signed-in name).
- **While `DAILY_REPORTS_WRITES_PAUSED=true` (a database cutover) every write answers 503 "back in a few minutes"** and
  the 11:59 job skips its pass (`dailyReportsWritesPause.ts`); Payments, Check In and `POST /deliveries/arrivals` are
  held with it. Reads carry on. It is off in normal running.

## Flow: Submit (`POST /:date/submit`)

- The sheet **saves first, waits for any save already in flight, and stops with the error if that save fails**
  (O13): a day is never locked over figures the server doesn't have.
- **The server re-derives before it locks** (`applyDerived(report, await deriveFromSystem(date, location))`, the
  same derive the 11:59 job runs, on the branch's clock): a sheet opened in the morning signs off the evening's
  check-ins, not the morning's, and anything a person typed is kept (it only fills blanks). If the derive throws,
  nothing is locked.
- **Why this is safe, and what to never change** (the 2026-08-28 incident): the strip-untouched-figures rule is for
  **drafts**; a final save would need the real values. It works only because `/submit` re-derives. **If `/submit` ever
  stops re-deriving, or a save before it starts sending placeholder-stripped figures to a day that never fills in
  again, Deliveries / Pick-ups slabs and transfer lines are wiped from the signed-off report.** Re-check
  `applyDerived`'s "at submit" tests, `savePayload.test.ts`, `useDaySheet.test.tsx` before touching any of it.
- A submit writes the log line (`submitLogFor` **before** the submit fields are set, then `claimSubmission`),
  records `submittedBy` / `submittedAt` / `autoSubmitted: false`, writes the activity log, and **emails the
  branch's Daily Report list and sends the iOS push** (not awaited: a failed email never turns a good submit into
  an error). Already submitted → 409 "This day was already submitted."; no saved report → 404 "Save the day before
  submitting it."

## Flow: Reopen (`POST /:date/reopen`, `ReopenDialog.tsx`)

- Needs Reopen, the branch, and a **reason of 4+ characters** (the Reopen button is disabled until it is); the
  reason survives Cancel (it is the page's). Day goes back to **draft**, `autoSubmitted` cleared, and
  `reopenedBy` / `reopenedAt` / `reopenReason` set; the log gets the older submit (if any) then the reopen with its reason.
- **A reopened day is not re-locked within a minute** (O11): it waits for the person who reopened it to submit, else
  it is signed off at the **first 11:59 PM after it was reopened** (owner, 2026-10-05), however old the day is.
  Reopened after 11:59 PM → the next night's cutoff.

## Flow: the 11:59 PM auto-submit (`src/jobs/autoSubmitDailyReports.ts`)

- Every minute; **at 11:59 PM on each branch's own clock** any due draft is signed off as it stands. It **derives and
  applies the day's real figures first** (it cannot just flip `status`: a draft stores untouched figures blank) and
  uses the same `claimSubmission` as the button. Marked **`autoSubmitted`**, submitter "Auto-submitted", log line
  `auto_submitted`. Emails the branch's list like a manual submit.
- Catch-up is bounded: **3 days back** (`LOOKBACK_DAYS`), plus any older reopened day when its own 11:59 has passed;
  an instance asleep at 11:59 finishes the job when it wakes.
- **A day nobody opened is still filed if anything happened** (a check-in, delivery, pick-up, return, transfer or a
  payment on the Payments page; owner, 2026-10-05): built from the system's figures alone, auto-submitted. **A
  day with nothing at all stays "Not started"** (a sheet of automatic zeros would claim someone looked). A quiet
  branch-day is re-checked at most hourly.
- **Open (KNOWN_ISSUES O7):** a driver assigned after the arrival day's 11:59 never reaches that report.
- **Schedules:** the job runs on Render's timer while Lambda schedules stay paused (`CLAUDE.md` → Deploying server code).

---

## All locations (`AllBranchesDay.tsx`, `GET /overview/:date`)

- **Read-only**: one day, one row per assigned branch, each a way into that branch's sheet. **Branches with nothing
  saved are listed as Not started** (and still carry the system's figures), because "nobody came in" and "nobody
  filled it in" are different. No Submit / Reopen / More-log here. **The delivery query runs once and is split by
  branch** (O18). Shows the NoBranchNote count.

## Month (`MonthView.tsx`, `GET /?month=&location=`)

- **One row per day of the month so far, newest first**, with totals at the foot; **days nobody filed are listed too**
  (up to today; a month still running stops at today). Across all branches only filed days are listed. Columns: status,
  visitors, deliveries, pick-ups, transfers out / in (count and slabs), containers (count and slabs), payments.
- **Follows the top bar's branch** (there is no second selector). A row opens that day's sheet.
- **Drafts are re-derived before summarising** (`withDraftsDerived`: PDF, email, month and CSV read the same figures as the sheet);
  **submitted days are left exactly as signed off** (O16).
- `summarise` is the one place a row's figures are worked out: **transfer count / slabs are outgoing only (as they
  always were), incoming has its own pair**; the **container count is distinct containers**; **payments is the net**.

## More menu (`MoreMenu.tsx`, `reportExports.ts`)

- **Download PDF**, **Email as PDF…**, **View as PDF** (a branch's Day, or any Month), **Download CSV — this
  branch** (or "your branches" in All), and **Download CSV — every branch** (only for a login assigned every
  branch: `canExportAll`). Then **View Log** under a line (a branch's Day only).
- **PDF and email share one resolver each** (`resolveDay`, `resolveMonth`), so the file opened and the file mailed
  can't come from different rules. A day nobody saved still prints, as an empty sheet marked draft. A draft's PDF
  and email say so ("(draft)").
- **Email**: up to **20 recipients** (valid addresses only, lower-cased, no repeats), optional message; goes through
  `sendEmail` (SES, Gmail backup; `CLAUDE.md` → Email), as "Easy Surfaces", reply-to the sender; the day's email
  writes a log line `emailed` with who it went to (a day never saved has no record to log on).
- **The branch's own list gets the PDF the moment a day is submitted** (`notifyDailyReportSubmission`): recipients are
  per location (Users & Roles → Locations → Edit → **Daily Report email**: people with a login, by their current
  email, deactivated ones dropped, plus typed addresses; up to 25; `dailyReportRecipients.ts`). A location with nobody
  listed gets no email. Each send is logged (`emailed` / `email_failed`). **No new automatic email or push is added
  without the owner saying.**
- **CSV** = one row per branch-day with every figure (columns listed in `GET /export/:month`); same re-derive rule.

### View Log (`ReportLogDialog.tsx`, `dailyReportLog.ts`)
- `DailyReport.log` is written **only by `$push`**: Submit, the 11:59 job (`claimSubmission(report, log)`, with
  `submitLogFor` built **before** the submit fields are set), Reopen with its reason, both emails and a transfer added
  after submit (Log arrival). **A new way to submit, reopen or change a submitted day writes its line too.**
- Read fresh each time it opens, oldest first. Days from before the log (2026-11-04) show the one submit / reopen
  their fields kept, marked **earlier**, and the next write copies them into the log so nothing overwrites them.
- Why it exists: Seattle, Nov 3 2026 emailed twice (Jeremy reopened five minutes after Scott submitted, nobody
  re-submitted, the job signed it off).

---

## Notes the sheet can show

- **NoBranchNote**: "N tickets on this day have no branch, so they aren't counted on any report. Set the branch on the
  Delivery Schedule." (a day's tickets across every branch with no branch / `*`).
- **Draft state** after a save refused as submitted, a failed load ("Nothing to show for this day"), loading spinner.
- **`GET /submitted-days`** (open to `view_daily_report` or `view_delivery_schedule`): which branch days are
  submitted, by whom and when, up to 10 pairs; the **delivery form warns** that changing a ticket on a submitted day
  won't change that report. Editing or dragging a ticket on a submitted day **warns, never blocks** (owner, 2026-10-07; memory
  *submitted-day-moves-warn-only*; the owner will restrict it later).

## On a phone (under 640px)

- The same sheet at the phone's width (check `DailyReport.css` for its breakpoints before changing them); the transfer route
  cells shorten to branch codes when they don't fit (`useCompactRoutes`); pickers become sheets (shared). **Never opened on a real iPhone**: the sheet with the keyboard
  up, the flush on app switch, the compact routes.

## Not built / open

- Nothing in the code or `CLAUDE.md` provides: an edit lock between two people on one draft, a diff on a reopen, an
  Excel export (the CSV is the export), or a log of edits to a draft (only submit, reopen, email and after-submit
  transfers are logged). Open in `KNOWN_ISSUES.md`: O7 (a driver assigned after the arrival day's 11:59). **Not
  verified in the real app with real logins**: Submit and the 11:59 job on a real branch day, the email list, Reopen →
  edit → resubmit end to end, the combined All locations view, a day with a Log-arrival line.

## Where the rules live (never re-implement)

Server `src/routes/dailyReports.ts` (`deriveFromSystem`, `applyDerived`, `handSetFigures`, `claimSubmission`,
`writeDraft`, `withDraftsDerived`, `summarise`, `transferLineFor`, `addTransferToSubmittedReports`,
`incomingTransferQuery`, `deliveriesOnDate`, `slabExpectation`), `src/jobs/autoSubmitDailyReports.ts`
(`isDueForAutoSubmit`, `hasActivity`, `fileUnopenedDay`, `autoSubmitDueDays`), `src/db/dailyReports/`,
`src/utils/dailyReportPayments.ts`, `dailyReportLog.ts`, `dailyReportContainers.ts`, `dailyReportTransfers.ts`,
`transferDirection.ts`, `dailyReportRecipients.ts`, `dailyReportSubmissionEmail.ts`, `dailyReportPdf.ts`,
`dailyReportsWritesPause.ts`; screen `src/features/dailyReport/` (`DailyReportTab.tsx`, `useDaySheet.ts`,
`savePayload.ts`, `reportFigures.ts`, `summaryFigures.ts`, `sheetEditing.ts`, `reportExports.ts`, `components/`,
`components/sheet/`). Tests: `dailyReports.test.ts`, `dailyReports.simulation.test.ts`,
`dailyReportManualTransfers.test.ts`, `dailyReportLog.test.ts`, `dailyReportPaymentsFromPage.test.ts`,
`autoSubmitDailyReports.test.ts`, `savePayload.test.ts`, `useDaySheet.test.tsx`, `DailyReportTab.behaviour.test.tsx`.
