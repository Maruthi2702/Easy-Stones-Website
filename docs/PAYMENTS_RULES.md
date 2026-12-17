# Payments: rules and guidelines

Operations → **Payments** (nav `payments`, `src/features/payments/`): **every payment a branch takes, one entry
each, by branch and day**, instead of typing totals into the Daily Report. Payments is **one page with no tabs**,
so this file is organised by **screen and flow**: the page (header, filters, tiles, list), **Add / Edit payment**,
**Void payment**, and **how the Daily Report reads it**. Code: page `PaymentsPage.tsx`, data `usePaymentsData.ts`,
rules `src/utils/paymentsReceived.ts` (+ `dailyReportPayments.ts` for the report side), server
`src/routes/paymentsReceived.ts` at `/api/payments-received`.

**How to use this file.** Before adding, changing or removing anything on Payments, read "Rules that never
change", the heading of the screen or flow you are touching, then check the change against each "never / always /
only" line. If the diff makes a line false, fix the line in the same commit.

**Source of truth.** This file is the by-screen reading of the "Payments: one entry per payment" paragraph of
`CLAUDE.md`, plus `paymentsReceived.ts`, `paymentsReceived.ts` (route) and the feature folder. It also touches
the Daily Report (`dailyReportPayments.ts`) where the report reads Payments. `CLAUDE.md` has the dates and owner
quotes; search it for the names in backticks. If the two disagree, `CLAUDE.md` wins and this file is fixed.
Design canvas at the end.

Standing rules that apply here too: push to `main` only when told; migrations are applied on Render **before** the
push and the Lambdas are deployed after; ≥ 90 % coverage per pushed source file; Payments is on **Postgres**
(operations cut over 2026-11-14; MongoDB is a stale copy); nothing below has been opened in the real app with real
logins or on a real phone unless a line says so: say that in the answer.

---

## Rules that never change

**One entry per payment**
- **Company** (the shared customer list: `useCustomerOptions()`), **date**, **method** and **amount** are required
  (`cleanPayment` in `src/utils/paymentsReceived.ts`, tested, shared by server and screen): "Choose a company",
  "Pick a day", "Choose a method", "Enter an amount above 0". The **date can't be after the branch's own today**
  ("Can't be after today").
- Optional: **Invoice / SO #** (60 characters), **Reference**, **Note** (500 characters).
- **Methods** are the Daily Report's four plus **Return** (`RECEIVED_METHODS`, from `PAYMENT_METHODS`): ACH ·
  Cash · Credit Card · Check · Return. Each method names its own reference field (`ACH reference`, `Receipt #`,
  `Card last 4`, `Check #`, `Return ticket #`).
- **Amounts are whole cents** (`amountCents`). **Return is saved negative whatever is typed** (1000 or -1000 →
  −$1,000.00, the field says "Return amount"); **a minus on any other method is refused** ("Use Return for money
  going back"). A **card reference keeps its last 4 digits only** (`cleanReference`).
- **A payment is voided with a reason, never deleted.** The reason is required (up to 300 characters); a voided
  payment stays in the list, struck through, **out of every total**, and **can't be edited**. **Every add, edit and
  void is kept in its `history`** (`changeSummary` words an edit: "amount $1,200.00 → $1,250.00").
- **A day whose Daily Report is submitted is locked**: every write to it, **or moving a payment into or out of it**,
  answers 409 ("That day's Daily Report is submitted, so its payments are locked. Reopen the report to change
  them."). Reopening the report unlocks it. The 11:59 PM auto-submit locks it too (owner's call).
- **Add carries the screen's own `_id`**, so a repeat POST answers `alreadySaved`; an id that belongs to another
  payment answers 409.

**Permissions** (Users & Roles → **Payments** card; `PAYMENTS` in `paymentsReceived.ts`)
- `view_payments` · `add_payments` · `edit_payments` · `void_payments`. **Given once** to every role holding
  `edit_daily_report` (all four) and to every role holding `view_daily_report` (View only) by `PAYMENTS_MIGRATION`
  (`ACTION_MIGRATIONS`); nothing else grants them.
- **The server checks every one** (`requirePermission`); the screen only mirrors it (no Add button without Add, no
  Edit / Void in the ⋯ without them). A login without `view_payments` gets 403 on the list.
- **Branch access is the Daily Report's** (`assignedLocations`): a branch you aren't assigned answers 403.
- **`GET /summary` is open to anyone who can open this page or the Daily Report** (`view_payments` or
  `view_daily_report`), for the report's comparison line.

**Shared pieces (reuse, never rebuild):** `DashboardSearch` (with its own placeholder), the shared `LocationFilter`,
`LocationPicker`, `RowMenu`, the shared `DatePicker`, FormModal form template (`FORM_TEMPLATE.md`), the shared
customer list, `Pagination` if a list ever pages. Branch day comes from the branch's own clock (`branchNow`), never
the browser's.

---

## Screen: the Payments page (`PaymentsPage.tsx`, `components/PaymentsHeader.tsx`, `PaymentTiles.tsx`, `PaymentList.tsx`)

- **Header**: the title with **branch · day** ("Fri, Oct 30"); the shared `DashboardSearch` (matches company,
  invoice, reference and note: `matchesPayment`) and the shared **Filters** together at the right. **Filters holds
  Day, Location, Method and Show voided**; its gold dot says one is on. **No Add button in the header**: adding is
  the **round gold +** (bottom right). The + says why it is unavailable ("Choose a location to add a payment" /
  "This day is locked").
- **Location**: the Filters' Location field is a `LocationPicker` that opens on the person's home branch (else the
  first assigned). **Writes are always one branch's.** `CLAUDE.md` says there is no "All" choice; **the code
  also has a combined read-only view** (the page's `allLocations`: a person with several branches and no branch
  picked reads every assigned branch's payments with a Location column, `GET /?location=*`). In that view **Add /
  Edit / Void are unavailable** and report locks aren't shown (they belong to individual branches). Check this
  before changing the Location filter.
- **Tiles**: a tile per method that **also filters** (tap to show only that method); phones put the tiles **behind a
  stats button** ("Totals · <day>" in a `FormSheet`). Totals come from `paymentTotals` (taken, returned, net, count;
  **voided never counted**).
- **The list**: a table on a computer (Company, Method, Amount, Invoice / SO #, Reference, Note, Entered by, ⋯), a
  card list on a phone. Shows **who entered it and when** ("9:12 AM"), voided ones struck through with "Voided by
  <name>: <reason>". **Edit / Void are in the row's ⋯ (`RowMenu`), none on a locked day.** The list's **total line
  is for what is shown** (the filtered, non-voided rows) **to check against a deposit slip, card batch or cash
  count**: never change what it adds up.
- **Locked day**: a note says the Daily Report is submitted (who and when, auto-submitted or not) and Add / Edit /
  Void are off. Reopening the report from the Daily Report unlocks it.
- Empty states say what is true ("no payments today"), not an error.

## Flow: Add / Edit payment (`components/PaymentForm.tsx`; FormModal, no Cancel, the ✕ asks about unsaved changes)

- Fields in order: **Company\*** (customer picker), **Date\***, **Method\***, **Amount\*** ("Return amount" for
  Return), **Invoice / SO #**, **Reference** (labelled by method), **Note**. Errors appear on the field (`goToField`).
- **The form's dropdowns use `keepInForm`** (`FormPicker` / `FormSearchPicker`, opt-in): **never the bottom sheet on
  desktop**; the list opens below if it fits, above if it all fits, else the roomier side sized to it and scrolling
  inside, so **the form never moves**. Other forms are unchanged until the owner decides app-wide.
- Saving checks the day's lock first; a failed save keeps what was typed and shows the server's message; the
  date can't be after the branch's today (`today` passed from the page).
- Edit sends the whole payment; the server writes the history line with `changeSummary`; moving the date to
  another day also checks **that** day's lock.

## Flow: Void payment (`components/VoidPaymentForm.tsx`)

- Asks for a **reason** ("Say why it's being voided"); `POST /:id/void` (needs `void_payments`); refused on a
  locked day; once voided it can't be edited, and a second void is not offered.

## Flow: how the Daily Report reads Payments (`src/utils/dailyReportPayments.ts`)

- **From `PAYMENTS_FROM_PAGE_SINCE` (2026-11-02)** the Daily Report's Payments are **read from this page**:
  `deriveFromSystem` reads the day's live entries and `applyDerived` sets the report's Payments from them (every
  method, **Return a fifth method with a negative amount, the total the net**). **Read only on the sheet**; "Nothing
  taken today" (every method 0) stands while there are none; a stored grid with no entries left goes back to not
  recorded. **Never make the sheet writable again** (the entries are the source).
- **Submit and the 11:59 PM auto-submit freeze it like every derived figure**; a day with only payments counts as
  activity for the auto-submit. The PDF, the month view and the CSV (**Return count / amount** columns) follow.
- **Days before the start keep their typed grid** (no Return row) and show "Payments page: $X" under it
  (`usePaymentsSummary`, `GET /summary`): a comparison only, null when it can't be read.
- Tests: `src/routes/dailyReportPaymentsFromPage.test.ts`; the report-side rules are in `dailyReportPayments.test.ts`.
- **Do not change what a submitted day shows.** The Daily Report incident (2026-08-28) and the submit rules are in
  `CLAUDE.md` → Incident: submitting a Daily Work Report; a change to how Payments feed the report must re-check
  Submit, the auto-submit, Reopen (which unlocks Payments) and the View Log.

## On a phone (under 640px)

- Tiles go behind a **stats button**; the list is cards; the round + is above the phone bar (`--app-bottom-h`);
  Filters is the shared panel. Every phone pop-up or sheet follows `CLAUDE.md` → Phones: pop-ups, sheets and the
  iPhone keyboard (pinned to the screen, page locked, 16px text boxes, never sized from `visualViewport`).
- **Never tried on a real iPhone**: the stats sheet, the form's pickers with the keyboard up, the +.

---

## Not built / open (do not assume)

Unlocking a single payment on a submitted day without reopening the report; editing a voided payment; deleting one
(by design); attachments or deposit-slip matching; per-branch cash-count reconciliation beyond the "shown" total.
The Location filter's "All" choice is described two ways (see the page section). Never opened in the real app with
real logins: the combined all-branches read, the lock note after an auto-submit, and Reopen → edit → resubmit
end to end.

## Where the rules live (never re-implement)

`src/utils/paymentsReceived.ts` (methods, `amountCents`, `cleanPayment`, `cleanReference`, `paymentTotals`,
`reportGridFrom`, `changeSummary`, `matchesPayment`, `PAYMENTS`, `PAYMENTS_MIGRATION`),
`src/utils/dailyReportPayments.ts` (`PAYMENT_METHODS`, `PAYMENTS_FROM_PAGE_SINCE`, `paymentsFromPage`,
`withAllPaymentMethods`), `src/routes/paymentsReceived.ts` (`GET /locations`, `GET /`, `GET /summary`, `POST /`,
`PUT /:id`, `POST /:id/void`), `src/db/payments/`, `src/features/payments/` (`paymentsView.ts` for the filter and
"shown" total, `paymentsApi.ts`, `usePaymentsData.ts`, `usePaymentsSummary.ts`).

## Design canvas (claude.ai artifact)

Payments page prototype `4zkVgFWTfDFdtLdfVJjjQh` at `https://claude.ai/artifact/4zkVgFWTfDFdtLdfVJjjQh`.
