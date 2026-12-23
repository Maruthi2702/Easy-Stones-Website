# Weekly Report: rules and guidelines

Sales → **Weekly Report** (nav `weekly_report`, `src/features/weeklyReport/`, server `src/routes/weeklyReports.ts` at `/api/weekly-reports`,
rules `src/utils/weeklyReport*.ts`, services `src/services/weeklyReports.ts` / `weeklyReportDraft.ts` / `weeklyReportClaude.ts` /
`weeklyReportPdf.ts`, data `src/db/weeklyReports/`, reminders `src/jobs/weeklyReportReminders.ts`). A rep's week is gathered from the app,
drafted by Claude under Sree's five headings, edited by the rep, then **emailed to their manager and frozen**.

**How to use this file.** Before adding, changing or removing anything on the Weekly Report, read "Rules that never change" and the
heading you are touching, and check each "never / always / only" line against the diff. If the diff makes a line false, fix the line in
the same commit. If this file and `CLAUDE.md` disagree, `CLAUDE.md` wins and this file is fixed.

Standing rules that apply here too: push to `main` only when told; **the migration (`0062_weekly_report`) must be applied right after the
merge** and the Lambdas redeployed; **no reminder push or email until the owner says** (built, OFF); ≥ 90 % coverage per pushed source file;
nothing here has been opened in a real browser, on a phone, with real logins or with a real Claude key.

## Rules that never change

- **Postgres only.** `weekly_reports.user_id` has no foreign key on purpose (like `location_points`): a sent report outlives the account, and the Mongo → Postgres copy truncates `users` in one statement that fails on any table pointing at it.
   New tables (`weekly_reports`, `weekly_report_log`, `weekly_report_ai_usage`, `weekly_report_reminders`) and
  `users.reports_to_id`, no MongoDB copy. A new column needs its schema line and a drizzle migration.
- **Access is three switches, never a role name** (Users & Roles → **Weekly Report**): `write_weekly_report` (write your own),
  `view_team_weekly_reports` (read your team's), `view_all_weekly_reports` (read everyone's). Nobody holds them until an admin ticks them.
  With none of the three **every route answers 404** (`canOpenWeeklyReport`). Switches are per role, so a pilot for one person needs a role
  that holds only that person.
- **A draft is private to its owner.** A reader (team / all) opens only **sent** reports; another person's draft is a 404, never a 403.
  A report you may not read is a 404. "Read" is recorded only when the viewer is the report's `recipients.to`.
- **"Reports to"** (`users.reports_to_id`, Edit user → Reports to; never yourself; deleting the manager clears it) is who the report goes
  to. Without one, or if they have no email, Send answers 400 `no_reports_to` / `no_manager_email` and the page says so.
- **Week = Sunday to Saturday on the branch clock** (`calendarDates.ts`). Due Saturday 11:59 PM; sent after that = **Sent late**. Days of
  Personal Time Off are left out of every count and named on the report; an all-off week is `onLeave`.
- **Numbers come from code, never from Claude** (`numbersLine`, `salesLine`). Month-to-date sales vs goal is from the last SPS upload and says
  which upload (`asOf`); a month with no goal shows no goal.
- **Claude only writes from this week's facts**, as data, no tools. Every point carries the log lines (refs) it came from; a point citing a
  line outside the week, or two customers' lines in one customer point, is dropped (`cleanAiDraft`). Notes are data, not instructions
  (prompt-injection text is ignored). If Claude fails, times out (25 s budget, one retry only if ≥ 6 s remain) or is off (no
  `ANTHROPIC_API_KEY`), the facts are written under the five headings by code (`factsDraft`), the state is `failed`, and the page says so.
  AI usage is logged (tokens, cost, **never text**).
- **The draft runs in the jobs Lambda** (`startBackground('weekly-report-draft')`, the API stops at 29 s); the page polls GET every 2 s.
  It writes only while it holds the report's draft token; a `running` draft older than 90 s is settled by code on the next GET.
  **The editor is read-only while a draft runs** and `PUT` answers 409 `drafting`.
- **A refresh keeps the rep's work**: points they edited or added stay, points they deleted stay deleted (`dismissed`).
- **Concurrency**: every `PUT` carries `expectedUpdatedAt`; stale → 409 and the page asks "Keep what's on this screen / Use the latest".
  The page keeps an offline copy per report on the device and retries when back online.
- **Send** rebuilds the facts, freezes them with the sections, emails the report (HTML body + PDF) from Easy Surfaces with Reply-To = the rep,
  To = Reports to, Cc = the rep, `kind: 'weekly_report'`, and logs it. **A double send is one email** (a claim, `sending_at`, stale after 2 min).
  A PDF that can't be built still sends the email, without it. An email that fails sends nothing and leaves the report a draft (502).
- **A sent report is frozen.** `PUT` answers 409 `sent`. **Reopen needs a reason of 5–200 characters** (400 without), is kept in the log, and
  the next send emails the manager an "Updated" copy that names the reason.
- **The log is append-only** (`weekly_report_log`: draft, send, read, reopen, reminders); nothing edits or deletes a line.
- **Reminders are OFF**: Saturday 9 AM push to the writer if unsent, Monday 9 AM summary to the manager. The hourly job
  (`weekly-report-reminders`) does nothing unless `WEEKLY_REPORT_REMINDERS=on`, and its AWS schedule is paused. Each is claimed in
  `weekly_report_reminders` before it is sent, so two places can't double it.

## The screen (`WeeklyReportPage.tsx`)

- **My report | Team** (only when the person holds both Write and a read switch). Week arrows and a week picker; the future is refused.
- **My report**: due line, banners (last week unsent; no Reports to; changed since the draft → *Refresh from my log*; draft failed → try
  again; offline / conflict), the numbers strip, the five sections, "Not mentioned yet: <customers>" chips that add a point in one tap,
  each point badged *AI draft* / *From your log* / *Edited by you*, with **Why is this here?** listing the log lines it cites, a bin with
  Undo, Ideas in a dashed box (each one a point the rep can write, **Add an idea**, with a switch: only the ones switched on are sent, and
  the card says "Sent / Not sent"). A bar with the save state, who it goes to, Refresh and Send stays in reach (above the tab bar on
  a phone). Send opens a window that names who it goes to, the subject, any empty sections and a late note.
- **Look (2026-12-23, owner's comments on the claude.ai artifact "Weekly Report: refined (same layout)")**: the layout above is unchanged; each
  section shows its point count, points are split by thin lines, and **Why is this here?** reads what the point rests on (`basedOn`: "Based on
  2 visits") and still opens the lines. The numbers strip is six even tiles (3 by 2 on a phone) with the month's sales as a progress bar.
  **Customers visited** sits under section 1 and **Customers to visit next week** (booked, then overdue) under section 2
  (`visitedCustomers` / `nextWeekCustomers` in `weeklyReportView.ts`, tested; `CustomerChips.tsx`): a gold dot when a point speaks of the
  customer, grey when not, red for overdue; more than 8 fold into "+N more". **On a phone the week control is a filter button** beside the
  title that opens a small sheet (previous / next / This week); the title line always names the week. Content shown in a `FormModal` is
  wrapped in `.wr-pop`, which carries the page's colours (a modal is outside `.wr`). Not changed: the Send window and the Team view.
- **Team**: tiles (Everyone, Sent, Sent late, Not sent, Not due yet, On leave) that also filter, search, a table (cards on a phone), the
  shared `Pagination`. A sent report opens read-only; a manager can't reopen someone else's.
- Text boxes are 16px; forms are `FormModal`; the week picker is the shared calendar.

## Where things are (never re-implement)

Week math, switches, standings, section list: `src/utils/weeklyReport.ts`. Points, cleaning, merging, numbers line: `weeklyReportPoints.ts`.
Prompt and draft cleaning: `weeklyReportAi.ts`. Email and PDF text: `weeklyReportEmail.ts`. Facts: `src/db/weeklyReports/facts.ts`. Screen rules:
`src/features/weeklyReport/weeklyReportView.ts`.

## Not built / not verified

Not built: an AI roll-up for managers, voice dictation, a per-user rate limit on drafts (one running draft per report is enforced), reminders on
(off by design). **Not verified:** the screen has not been opened in a real browser or on a phone; no real Claude call, email or PDF viewer;
the migration has not been applied to a real database; the reminder job has never run.
