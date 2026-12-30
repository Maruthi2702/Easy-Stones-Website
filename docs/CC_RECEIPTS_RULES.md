# Credit Card Receipts: rules and guidelines, by tab

Sales → **Credit Card Receipts** (`src/features/cardReceipts/`, nav `card_receipts`), plus Admin →
**Receipt Categories** (`receipt_categories`, `src/features/cardReceipts/categories/`).
Tabs on the page, in order: **Expenses · Waiting for me · Statements · Cards**
(`Tab = 'expenses' | 'waiting' | 'statements' | 'cards'` in `CardReceiptsPage.tsx`).

**How to use this file.** Before adding, changing or removing anything in this module, read
"All tabs" and the heading of the tab you are touching, and every window or flow it opens
(last section). Then check the change against each "never / always / only" line. If the diff
makes a line false, change the line in the same commit.

**Source of truth.** This file holds the rules. `docs/CC_RECEIPTS_HISTORY.md` is the long form
(dates, owner quotes, migration notes, the former Credit Card Receipts text of `CLAUDE.md`, unchanged);
search it for the names in backticks. `CLAUDE.md` keeps only a short section pointing here. If this file
and the history disagree, the newer dated paragraph in the history wins and this file is fixed. Design
canvases (claude.ai artifacts) are listed at the end.

---

## All tabs

**Standing owner rules**
- **No reminder emails or pushes are sent, or switched on, until the owner says.** Everything that
  sends (48 / 72 h reminders, "statement made you a Missing receipt", "charge changed") runs only
  while the automatic-reminders switch (`cardReceiptAutoReminders`) is on; it is off. Never throws:
  an upload or save never fails because a notice could not go.
- Push to `main` only when told; a migration is applied on Render **before** the push; the
  Lambdas are deployed after (`CLAUDE.md` → Deploying server code).
- Every source file pushed needs ≥ 90 % coverage.
- Nothing here has been opened in a real browser with real logins, or on a real iPhone, unless a
  line says so. Say that in the answer.

**What a receipt is**
- **One card per person per bank** (`CompanyCard`; unique active per user and issuer). Card ID =
  first 4 letters of the name + last digits (`MARU92069` Amex, `PATH3992` Encore). A card may have
  **no holder yet**; its charges read Missing receipt, and the openable row is made once Cards →
  Assign gives it a holder.
- **The cardholder uploads the receipt right after paying, and that upload is the expense.** It
  belongs to the uploader and their card, never to a name or digits printed on the receipt. Branch =
  their home location, saved on the expense.
- **No drafts** (2026-11-26): `POST` / `PUT /expenses` answer 400 `incomplete` with `problems`;
  the button is always **Send for approval**. Exception: a receipt already waiting / approved with no
  receipt on it (statement refund / fee row, an Admin's own charge, a "no receipt needed" row). Old
  `draft` rows stay readable with **Finish it**; nothing makes a new one.
- **Complete** = a receipt file or a **lost-receipt reason**, a category, and the category's own
  required fields (Customer, Note: the only two ticks).
- **Statuses**: Missing receipt → (uploaded) Waiting → Approved; or Sent back; Voided (reason, never
  deleted). Total is what was charged to the card; subtotal / fees / tax / tip are information only.
- A save sends `expectedUpdatedAt`; the server answers 409 `changed` if the receipt moved.
  A new add carries its own `_id`, so a repeat answers `alreadySaved`.

**Who edits**
- **The cardholder edits only until anyone has approved it** (Accounting's, the second one's or an
  answer to a question: `holderMayEdit`); the holder's void follows the same rule. After that, Send back.
- **Edit any** (`edit_any_card_receipt`): anyone's receipt, approved ones too, never voided; a
  waiting / approved one **keeps its status and approvals** — **except** an approved one with no
  second approval whose total is edited to **$150 or more** (`secondNeeded`): it goes back to **waiting** for the
  second approval, Accounting's approval kept (2026-12-17; before, a $40 receipt could be raised to any amount
  and stay Approved). The other way round: a **waiting**
  receipt that already has Accounting's approval and whose total is edited **under $150** is **Approved** at once
  (the second approval is no longer needed, so nobody was left to approve it); an edit that doesn't change the
  total never does this. **Void any** (`void_any_card_receipt`,
  reason required), **Delete** (`delete_card_receipts`, reason 5+ characters; the record is saved to
  `card_expense_deletions` first). A receipt that answers a bank charge can't be voided or deleted by
  the holder; a **Missing receipt row** can be voided / deleted by Void any / Delete.
- An expense that answers a statement charge keeps the **bank's date and total**
  (`matchedChangeProblem`); the rest stays editable. Every line of words about a matched charge **names its own
  bank** (2026-12-18): the 409 says "…on the Encore statement" and `Matched to Encore` for an Encore charge
  (`statementBankOf`), and the history lines a changed charge writes ("The Encore charge R changed…", the void
  reason) use `issuerLabel`. Never type "Amex" into text that can be about either bank.
- **Add receipts for others** (`add_receipts_for_others`): the receipt is the cardholder's; only the
  history says who typed it. **The person who added it can't approve it** (`addedById`).

**Approval** (every rule is `src/utils/receiptApproval.ts`; never re-implement one, **never check a role name anywhere** —
owner, 2026-12-18: "I don't want any of my code to have hard-coded values or permissions")
- **Who does what is four switches on the role, on top of Approve** (Users & Roles → Credit Card Receipts → **Approvals**): **Accounting
  approval** (`approve_receipts_accounting`: the Accounting approval, Ask, Send back, Reopen, fill in a receipt nobody uploaded, sees
  private receipts, reminds anyone, reads the automatic-reminders switch, downloads the audit with Export all), **Second approval · own
  branches** (`approve_receipts_second_branch`: the $150+ second approval of someone at one of their own branches — a branch manager /
  director), **Second approval · any receipt** (`approve_receipts_second_any`: the second approval of any receipt, an Admin) and **Own
  receipts are private** (`own_card_receipts_private`: this role's cardholders' receipts are seen only by the cardholder and people with the
  Accounting approval, need no second approval and are never "Missing receipt"). The words Accounting / manager / Admin below are only what
  those switches were first given to: `startupSeeds.ts` handed them **once** to the roles of those names (recorded in `seededPermissions`,
  so an admin's later change sticks) and nothing reads a role name after that. A new role becomes an approver by ticking switches alone.
- **What a cardholder is** to the rules (`holderKind`: staff / manager / accounting / admin) is worked out by the server from the
  cardholder's own role's switches (`holderKindOf`, `holderKindsOf` in `cardReceipts.ts`; lists of people carry theirs through
  `src/services/rolePermissions.ts`; the statements read them in SQL by joining `roles`). The view sends `holderKind`, never a role.
- Every receipt needs the **Accounting approval** (a role with the Accounting approval switch, or an Admin standing in).
  A receipt **at or above its second-approval limit** (`needsSecondApproval`, `secondNeeded`) also needs a **second approval**, in parallel, by a
  different person: for staff, their branch's manager / director or an Admin; for a manager's /
  director's / Accounting member's, an Admin; an **Admin's own** receipt needs Accounting only.
  Nobody approves their own. A lost receipt needs the approver's comment.
- **The limit is per role** (2026-12-26, owner: "change the limit depending on the access level"; every rule in
  `src/utils/secondApprovalLimit.ts`, tested). Roles & Permissions → Credit Card Receipts → **Second approval limit** (shown for a
  role with My receipts whose receipts aren't private): whole dollars, $0 to $100,000, **$150 for every role to start**; $0 = every
  receipt. The **cardholder's** role decides, never the approver's. The limit is **saved on the receipt** (`card_expenses.second_limit_cents`)
  the first time it waits for approval — in `addExpense` / `changeExpense` of `src/db/cardReceipts/`, so every way in (the form, a statement
  match, Accounting's edit) saves it alike — and **never changes after**: a later change to the role, or the person moving roles, leaves it
  (a sent-back receipt sent again keeps it). Until it is sent it follows the role as it is now (`effectiveLimitCents`). Receipts sent before
  this were given $150 by the migration. **No per-person limit** (owner, 2026-12-23): someone who needs another limit gets their own role
  (Duplicate role copies the limit). The server refuses anything but whole dollars in range (`cleanSecondApprovalCents`, 400), so does the
  database (`roles_second_approval_cents_range`). The view sends `secondLimitCents`; the screens' gold mark and "$150 or more also needs a
  second approval" read it (`isBigReceipt(cents, limit)`, `secondApprovalLine`). Changing it isn't logged anywhere yet.
  **Migration `0066_second_approval_limit` must reach the database BEFORE the code** (it adds `roles.second_approval_cents` and
  `card_expenses.second_limit_cents`, and the code reads both: every role read and every receipt read fails without them). Extra columns
  don't bother the code that runs now, so: deploy only the jobs function from the branch, run `LAMBDA_ENV=prod node scripts/lambda-seeds.ts
  --migrations apply`, then merge. Never run on real data; never opened in a real browser with real logins.
- **Every receipt needs a category to be approved**, statement rows too (`CATEGORY_BEFORE_APPROVING`).
- **Ask**: Accounting / an Admin asks an eligible approver; their comment approves; asking takes back
  Accounting's approval; while a question is open nobody else approves. The person asked may
  **Return to Accounting** (comment required). Open asks show how long they've waited.
- **Send back** takes a quick reason (`SEND_BACK_REASONS`) and / or a comment; Other or no pick needs
  the comment; it clears both approvals and the question. **Reopen** (reason) puts an approved receipt
  back to Waiting.
- The screens read the server's per-viewer `actions` / `chips` / `waitingReason`, not the rules.
- **An Admin's own receipts are seen only by Accounting, Admins and that Admin**
  (`mayViewHolderReceipts`): list, Export, the Cardholder filter, the receipt file and Cards (for View
  all without Manage cards). The Statements tab is not filtered. **Writes by id too** (2026-12-18): Edit,
  Merge, Approve, Send back, Ask, Withdraw, Answer, Reopen, Details, No receipt (and undo), Charge-change
  verify, Void, Delete and Send reminder (send and preview) answer **404, the same body as an id that doesn't
  exist**, to anyone `mayViewHolderReceipts` rules out — asked **before** any 409 about its state or a
  "changed" check, which would confirm it exists. (`holderHidden` in `cardReceipts.ts`; the reminder route
  uses `mayViewHolderReceipts` on the staff list.) Holding Edit any / Void any / Delete does not widen this.
  A new write route by id must call it. **Merge** (an upload that repeats a receipt) also asks who may touch
  the receipt (Edit any, Manage cards for someone else's, else the holder's own) **before** its 409 about the
  receipt's state, so a cardholder can't probe another person's id (`approved` / `voided`).

**Switches** (Users & Roles → Credit Card Receipts; Admin has all through `ALL_ACCOUNTING_PERMISSIONS`; nobody else until ticked)
My receipts · View all (given once to Director) · View branch (team by where the person works) ·
Approve · Export · Export all · Manage cards · Check Amex statements (`check_amex_statements`) ·
Edit any · Void any · Delete · Mark no receipt (`mark_no_receipt`) · Add receipts for others ·
Add several · Send receipt reminders · the four **Approvals** switches above · Reminders switch (shown only on a role holding the
Accounting approval). Receipt
Categories: add / edit / reorder / delete. **The server checks every switch; a menu item is only its
mirror.** A new switch goes in the card's definition, not a hand-typed string.

**Files**
- A receipt file is stored **private** in S3 (`private/CardReceipts/`); the expense saves the app's
  own address `/api/card-receipts/files/<name>`, never a CDN link. It streams only to who may see
  the expense (holder, View all, View branch over the holder, an approver of that holder); before it
  is on an expense, only to its uploader. Everyone else gets 404. Receipts are **kept 5 years**; the
  app never deletes files.
- Photos / PDFs only. A photo up to 25 MB (the phone shrinks it to 2000 px JPEG first, saved as
  JPEG); a PDF up to 20 MB, must start `%PDF-`, never recompressed. Up to **5 files per payment**
  (`MAX_RECEIPT_FILES`): the first in `receiptUrl` / `receiptHash`, the rest in `moreReceipts`.
  Anything that finds a receipt by its file looks at **all** its files.
- **Same photo twice**: each upload carries a SHA-256 fingerprint; a live receipt that already has it
  is a **warning**, never a block, and shows details only if the uploader may see that receipt. The check
  is **company-wide** (not per cardholder) and asks for **both** fingerprints (2026-12-18): the browser's, taken
  from the file as picked, and the server's own of the bytes that arrived (a receipt saved by a browser that
  couldn't hash holds the second kind). It finds the **same file only** — a re-photographed or screenshot copy of
  the same paper is a different file and is not caught (a look-alike check would be a new design, not built).
- Limits (counted in **Postgres**, shared by every Lambda): uploads 100 / 10 min, AI scan 40 / 10 min
  and 200 / day. A new limit that guards money uses that store, never an in-memory one.
- A public receipt link another person's expense holds is refused (`receiptLinkProblem`).

**Reading the receipt** (`POST /scan`, Claude, `src/utils/receiptScan.ts`)
- Fills **only empty fields** (and a new form's untouched date), never what was typed; a date that
  isn't real / is in the future / over 400 days back, non-money amounts and unknown categories
  become blank, never guessed. The card and person never come from the receipt. Several files are
  read as **one payment** and may replace only values an earlier reading filled; `onePayment: false`
  is a warning. Off without `ANTHROPIC_API_KEY`. A guess, not a calculation: the line says "Check them".
- **Read while it uploads** (2026-12-21, `features/cardReceipts/readWhileUploading.ts`): a lone file is sent to
  `/scan` as `{ data }` (the photo the phone just shrunk, or a small PDF; `scanDataOf`, under
  `MAX_SCAN_DATA_CHARS`, a PDF must start `%PDF-`) at the same time as `/attachments` stores it. Its answer is used only
  once the file is stored; a failed upload drops it. When the early reading fails in a way a second try could fix
  (400, 404, 413, 500, network) the stored file is read by its address as before; 422, 429, 502 and 503 are not
  tried again. Several files of one payment are still stored first and read together by address. Add several reads
  early inside its two-at-a-time line. The `{ data }` bytes are the caller's own, so only `/scan`'s switch and limits apply.
- **The reader is woken** when Add receipt opens (`GET /scan/warm`, at most every `WARM_READER_EVERY_MS`, from
  `CardReceiptsPage` with `wakesReader`): loads the AI client and the category list on the heavy function, reads
  nothing, always 204.
- **The model** is `RECEIPT_SCAN_MODEL` (default `claude-opus-5-5`). Choose it with
  `scripts/receipt-scan-saved.ts`, which reads receipts people already saved with each model and says how fast each
  was and how often it agreed with what was saved (`src/utils/receiptScanCompare.ts`). Every reading logs its time
  (`[receipt-scan] … in N ms`).

**Rules and data live here, not in screens**
`src/utils/cardReceipts.ts` (+ `receiptApproval.ts`, `receiptReminders.ts`, `noReceipt.ts`,
`receiptScan.ts`, `receiptFile.ts`, `receiptBatch.ts`, `cardReceiptsExport.ts`, `receiptAudit.ts`),
API `src/routes/cardReceipts.ts` at `/api/card-receipts` (+ `cardReceiptScan.ts`,
`cardReceiptReminders.ts`, `cardReceiptStatements.ts`), data `src/db/cardReceipts/` and
`src/db/cardStatements/` (**Postgres**; MongoDB is a stale copy for this area). Tables carrying a
new field need their column in `src/db/schema/`, the copy line in `src/db/copy/`, and a drizzle
migration.

---

## The page header, Filters and Period (shared by Expenses, Waiting for me and Statements)

- Layout is the **Customers look** (`CustomerList.css`): 22px title with a gold count, 44px tabs with
  icons, 42px table header, 60px rows, 44px checkbox, 48px ⋯ column.
- **Add receipt is the round gold camera button, bottom right, on every screen size.**
- **Every filter is in the one round Filters button in the header, on every size**: Queue
  (approvers, Waiting for me), Card (Amex and Encore / Amex / Encore), People (shared `PeopleField`,
  labelled Cardholder), Status, Statement, Category; each choice shows its count given the others;
  Clear all; a gold dot / count when one narrows the list. An empty filtered list says "Nothing
  matches", never "No receipts for <month>".
- **Period** is the first field in Filters (`PeriodField.tsx`): the shared month calendar with a
  **Custom range…** and a **Statement month…** button in its footer. A range replaces the field with
  From / To (shared `DatePicker`, at most a year, both ends included, nothing changes until **Apply**).
  The calendar's `min` / `max` are **days**, never `YYYY-MM`. A month other than this one, or a
  range, counts as a filter; Clear all goes back to this month. Server: `GET /expenses?scope=…&from=&to=`.
- **Statement month in Period** (`check_amex_statements` only; the server answers 403 otherwise):
  shows the receipts **a statement answers**, whatever their own day. **No bank is asked for** (owner,
  2026-12-18): the list holds each month once, with a line per bank that has a statement ("Amex · Oct 30 –
  Nov 27", "Encore · Oct 14 – Nov 14"), and a pick shows both banks' receipts; the **Card filter** (All /
  Amex / Encore) narrows it, as everywhere else. "Not on a statement yet" is both banks' receipts that no
  line answers, each from its own start day. Off until picked; kept for the browser session; a calendar
  month / range / Clear all leaves it. A receipt's statement month is its **linked line's** month, never
  copied onto the expense. `GET /expenses?statementMonth=[&bank=]` (`scope=all|mine|waiting`; no `bank` =
  both, a bad bank or month is 400, 503 on MongoDB); `GET /statements/months[?bank=]` ("Not on a statement" is a database count, `countExpenses`) lists the months
  with `banks` per month. **The tie-out stays one bank's file**: Waiting for me shows one strip per bank
  (the Card filter's bank, else both). Export's Card is the pop-up's own unless a pick names a bank.
  Choosing a statement also moves the Statements tab to that month (its own bank switch is its own).
- **⋯ menu**: Export…, Download receipts for audit…, bulk Void / Delete / Mark no receipt for ticked
  rows, Upload statement (Statements), Send reminder.
- **Waiting for me and To do read again** when the page comes back into view, at most every 30 s
  (`REFRESH_GAP_MS`); the month's list does not. **So do the Period field's statement-month list and the
  Statements tab's month** (2026-12-18, `useRefreshOnReturn.ts`): same 30 s gap, only while that list is on
  screen, no spinner (the lines stay), and a failed re-read keeps what is shown. A new list on this page that
  other people's uploads change uses the same hook.
- **File lookups are indexed** (2026-12-18, migration `0055`): `card_expenses.receipt_url` (btree) and
  `more_receipts` (GIN `jsonb_path_ops`, for the `@>` containment). "Which receipt holds this file" runs on every
  receipt opened (`GET /files/:name`) and every save naming a file; a new lookup by file keeps those two shapes
  (`receipt_url = $1 OR more_receipts @> '[{"url":…}]'`) or it scans the table.
- Phone and Filters sheet: see "On a phone" below.

---

## Tab: Expenses

- The month's receipts, for **My receipts** (own), **View branch** (the caller's team, by where the
  person works), **View all** (everyone); View all wins. Admin-own receipts follow the rule above.
- Columns: **Cardholder & card** (avatar, branch pill), **Status** as dot + word with approvals /
  what's owed under it (`ExpenseStatus`), category, amount, tags. The status tiles are gone: each
  status's money and the month's total are in the pager's bar (`.ccr-pg-totals`). Shared `Pagination`.
- **Row colour (the only one on the page)**: **green** when a bank statement line answers the
  expense (`onStatement` true; a Missing receipt row too, since it is made from a report line);
  **plain** for everything else, including "not known" (`null`: earlier days, another bank, MongoDB,
  lookup failed: never claim anything). The **Statement** filter: **Matched = exactly the green
  rows; Not matched = everything else.**
- Tags: Refund / Fee / Refunded charge (statement rows), "No receipt · reason", "Charge changed".
- **To do** (above the list, every size): the cardholder's own Missing receipt / Draft / Sent back
  of **every month** (`scope=todo`, `TODO_STATUSES`), plus any receipt carrying a changed-charge
  flag whatever its status. On a phone it is the **Needs you** card (Upload receipt / Finish it per row).
- **Row ⋯** (desktop; a last column, shared `RowMenu`): Void receipt, Delete receipt…, No receipt
  needed… by the switches. Phone cards have no row ⋯; a tap opens the receipt, whose ⋯ has them.
- **Ticking rows**: header ⋯ gets "Void N selected…", "Delete N selected…", "Mark N as no receipt
  needed…" (one reason for all; each goes through the single route; a refused one is listed, the rest
  still go) and Send reminder.
- **Near matches**: a Missing receipt row offers its holder their own receipts within a week and $5 /
  10 % (`isNearMatch`) and **"This is my receipt"** (`use-receipt`): holder only, never automatic;
  the receipt takes the bank's day, total and card; a changed total takes back approvals; the Missing
  row is voided.
- **Looks already saved → Update the saved one** (`POST /expenses/:id/merge`): the saved receipt
  takes the new photo, total and category and keeps the bank's merchant, day, note and card; an
  **approved or voided** receipt is refused for everyone; Save anyway still adds a second one.
- The receipt's Activity says when a statement line answered it ("Matched to Amex charge …"), **in
  Activity only**: no Statement row in the drawer and no link to the Statements tab.

## Tab: Waiting for me

Shown to approvers, or while anything waits for the viewer (`showWaiting`).
- The receipts waiting on **this viewer** (Accounting, the second approver, or the person asked).
  The subtitle is "$ waiting" (+ the statement). Filters as above, plus **Queue**; the Statement
  month field only narrows to a statement.
- A slim tie-out line (see Statements) shows when a statement is picked.
- After approving or sending back, the opened receipt moves to the next one in the queue.
- Approve / Send back / Ask / Answer / Return to Accounting follow the Approval rules; Approve
  re-checks the category's required customer / note (`incompleteNow`) and sends `expectedUpdatedAt`.
- **Edit receipt** is in the opened receipt's ⋯ when Approve / Answer is the main button (so an
  approver with Edit any can fix a category or fee first).
- **Phone**: each row has **Send back / Approve** buttons; Approve approves in one tap only when
  nothing more is asked for (`approveButton` runs the drawer's own `approveProblem`); a lost receipt
  ("Approve with comment"), an Admin's own receipt with no category ("Review") and a question to
  answer ("Answer") open the receipt. $150+ says "Approve · 1 of 2" or "Final approval". Send back opens
  `SendBackForm`; a question the viewer asked has Withdraw question.

## Tab: Statements

Needs `check_amex_statements` ("Amex check"). Accounting uploads the bank's export; the **check**
matches charges to receipts. Never re-implement a rule; they are in `src/utils/amexStatement.ts`,
`encoreStatement.ts`, `statementRows.ts`, `statementStage.ts`, `statementMonth.ts`,
`statementTieOut.ts`, `chargeChange.ts`, `statementFile.ts`; data in `src/db/cardStatements/`; route
`/api/card-receipts/statements`.

**Banks (one at a time)**
- **Amex | Encore** is a **Bank** dropdown (remembered on the device, default Amex, **no "All"**);
  tiles, lines, last upload, the missing count and the uploads log are that bank's alone.
- An upload's check looks **only at the uploaded bank's charges**; a charge matches a receipt of the
  same holder **at the same bank** (`holderOf` = `userId:issuer`). An Encore upload never reads,
  matches or makes anything at Amex. The only way across is a **person's click** (near receipts /
  "This is my receipt").
- Amex's file: sheet "Transaction Details"; the card is the **last 5 digits** (Account #); line id =
  Amex's **Reference**. Encore's: one sheet; the card is **last 4**; the day is **Occurred**; its
  Reference Number is not unique, so the key is `ENC-<reference>-<last4>-<cents>` or an
  `ENC-h-<hash>`. Amex's "Receipt" `*` is ignored.

**Matching**
- **Same bank, same card, exact amount, at most 3 days apart** (`MATCH_DAYS = 3`), automatic. No
  hand-linking except the holder's "This is my receipt".
- **Credits / payments / refunds and interest / fees need no receipt** (`kindOf`); freight and
  subscriptions do.
- A charge with no receipt becomes a real **Missing receipt** expense for its holder, **only from the
  bank's start day** (`MISSING_FROM_BY_BANK`: Amex 2026-10-26, Encore 2026-10-13); earlier charges
  are listed and matched only. A receipt saved later claims its charge and voids that Missing row.
- A charge on a card **nobody holds** reads **Missing receipt** (never `unassigned`), counts in
  "still missing", and gets its openable row once Cards → Assign gives it a holder.
- A **refund** pairs with its charge (same bank and card, the exact amount back, up to 30 days after,
  never a card payment); that charge reads **Refunded**. Nothing is stored: it's worked out each time.
- A removed Missing row (voided / deleted by a person) reads **Removed** and is **not made again**
  (`isDismissed`); the check's own voids (`SYSTEM_VOID_REASONS`) are not removals.
- A **marked "no receipt needed"** row is never a charge placeholder: an upload or re-check never
  replaces it.
- A preview takes no global lock and gives up after 2 s on a row a real upload is writing (409);
  only a real upload takes `card_statement_check`.

**Statement rows are expenses too** (what accounting downloads must equal the bank report)
- The check makes a row for the holder for a **refund** (saved negative), a **fee** (interest,
  annual, card delivery, foreign transaction) and a **refunded charge**; **card payments get no row**.
  Each is **Waiting for Accounting**, no receipt asked, no reminder, no second approval at any amount;
  it needs a **category** to be approved (Accounting / an Admin fills it in the opened receipt). A
  statement row never answers a charge as a receipt.

**Statement month**
- **The month is the person's pick, nothing more.** The Upload statement window's **Statement month
  starts empty** and Upload waits for it; one quiet line says the days the file's lines are dated.
  **Last upload wins**: every line of the file is stored on the picked month, a line already on
  another month simply moves, and the answer says how many. `POST /import` needs `statementMonth`;
  `POST /preview` needs none. Nothing warns if the month picked isn't the file's statement.
- Encore's "Statement Cycle" column is read and saved (`summary.cycles`) for the badge and the month
  picker's period, **never to choose a month**.
- Only this tab goes by statement month; Expenses and every other tab go by the receipt's own day.
  A line dated before the statement's first day sits under **one band** ("Dated before Oct 30 · billed
  on this statement").

**The ledger card** (`StatementLedger.tsx`, `ledgerOf` in `statementsView.ts`)
- Charges, + Interest, **Total (= charges + interest)**, then Refunds & credits and Card payments
  (muted, "Not in the P&L"). Beside it: "Last uploaded … by …", a badge, a red
  "N receipts missing · $X ›" pill that sets Status to Missing, and **Download <month> statement**
  (Export switches only; `GET …/statements/export?month=&bank=`).
- **Amex badge**: Matches / Doesn't match Amex's own "Transaction Summary"; clicking it opens the
  figures; "less $X of adjustments" (amber) only when Charges + interest agree and exactly one group
  of adjustment credits explains the gap (`explainByAdjustments`), else red. **Encore badge** is its
  statement cycle ("all 575 lines here" / "560 of 575 lines here"), never a dollar match.
- **The missing pill counts the statement month on screen** (`missingMonthByBank`); other months'
  missing is a quiet line under it.
- On a phone the card opens **folded** (Total, match, the pill, Show ledger); the choice is remembered.

**The lines table**
- Columns: **Date · Cardholder & card · Merchant · Category · Amount · Status**. **No row colour**
  (every row is a statement line; the Status column is the signal). Lines needing no receipt fade.
- **Status** is worked out on the server (`statementStage.ts`) and sent as `stage`: the matched
  receipt's approval stage, "No receipt · N days", "Waiting for Accounting" (an Admin charge), "Card
  not set up", "Charge changed · <first name> to verify".
- Not built: checkboxes / bulk actions and a row ⋯ on Statements.

**Header and filters**: search, the round Filters icon (Cardholder, Status, Category; Card as a
segmented control on a phone only) and ⋯ (**Upload statement** is its only item); only **Bank** stays
on the tab row (under 1024px, Bank and the month stepper get a row under the tabs). Month stepper
"‹ November 2026 statement ›" with its period under it. There is **no Statement filter** here (it
would repeat Status).

**Uploads log** (under the lines): the selected bank's uploads **on that statement month**
(`monthImports`); a **This statement | All months** switch; a month with no uploads says so and
offers Show all months, never other months' rows; an upload that added nothing stays listed, faded.

**The uploaded file is kept and can be downloaded** (2026-12-17, owner: "download the report"; BUILT)
- A **real** upload saves the `.xlsx` exactly as it came, **privately**, at `private/CardStatements/<upload id>.xlsx`
  (`statementFile.ts`; the CDN refuses `private/`) and records the key in `card_statement_imports.file_key`
  (migration `0054`; **run `npm run pg:migrate -- --apply` on Render before this reaches `main`**, then redeploy
  the Lambdas). A **preview keeps nothing.** The key never leaves the server: screens get `hasFile`.
- Kept **only when the file store is S3** (`backend === 's3'`); on Cloudinary a "private" file would be public, so none
  is kept. A copy that can't be saved never undoes the upload (it just has no Download; the answer says `fileKept`).
- **Uploads from before 2026-12-17 have no file** and are never backfilled: their row says "Not kept".
- **Download** is a button on each uploads-log row (computer table and phone rows) and
  `GET /api/card-receipts/statements/uploads/:id/file`. It needs the Amex check **and** an Export switch
  (`export_card_receipts` or `export_all_card_receipts`), the same as "Download <month> statement", because the file holds every
  cardholder's charges. No file, unknown or malformed id, or a vanished object are all the same 404. Served as an attachment named
  after the uploaded file (`statementDownloadName`: cleaned, always `.xlsx`), `Cache-Control: private, no-store`; each download
  writes a server log line (who, which upload).
- This is **not** the month download: "Download <month> statement" is built from the stored lines plus each receipt's details and
  can differ from any one file (a later upload overwrites a shared line); the upload's Download is the bank's file untouched.
- Files are kept as long as the upload row (a delete of a report, below, is the only thing that removes one). Not built: a
  retention limit, and re-checking a kept file against the lines.

**Deleting a report and removing its expenses (AGREED 2026-12-17, NOT BUILT: the screen, the route and the switch do not exist yet)**
Owner's ask: when a report is deleted, take its expenses off Statements and Expenses. The owner accepted all four open choices as
written below (whole statement month for one bank; approved or categorised rows block the delete; the uploads-log row is kept and
marked deleted; Admin only until ticked) and said **build later, not now**: do not start it unless asked.
1. **What is deleted: a whole statement month for one bank** (accounting thinks in statement months), not one upload. An upload
   can't be undone alone, because a line two uploads carry holds only the latest values and month.
2. **What goes**: that month's statement lines; the **untouched Missing receipt rows** the check made for them; and the check's
   own **statement rows** (refund / fee / refunded charge, `Waiting for Accounting`) that nobody has opened or categorised. Each
   expense is saved whole to `card_expense_deletions` first and its line unlinked (the logic of `removeBefore.ts` / `purge.ts`).
3. **What never goes**: a **real receipt** (one with a file or a lost-receipt reason) is **unlinked, never deleted**: it stays on
   Expenses and reads "Not on a statement". A row a person edited, approved or categorised **blocks the delete** until it is
   reopened (default; owner may choose to delete them), and the answer names each one.
4. **Preview first, then a typed confirmation of the count** ("will remove 214 lines and 37 Missing rows, keep 12 receipts").
   Takes the same `card_statement_check` lock as an upload; both banks are never touched together.
5. The uploads-log rows are **kept and marked "Deleted by <name> on <date>"** (their kept files too, for the audit trail); a
   removed Missing row made this way is **not** a person's removal (`isDismissed` stays false), so uploading the file again makes
   it again. Undo = upload the file again (lines are not backed up; expenses are, in `card_expense_deletions`).
6. **Who**: a new server-checked switch, Admin only until ticked; a menu item only mirrors it.
7. Emails and pushes already sent for Missing rows can't be unsent. A delete never sends anything.

**Tie-out strip** (`statementTieOut.ts`; `GET …/statements/tie-out`, `…/months`): the statement's
non-payment lines = the ones an expense answers + the ones left out, with a reason each; card
payments are counted apart. **Statements** shows the full strip (four tiles, "Why N?" with each
left-out line, oldest first, up to 50), **Waiting for me** a slim line, **Expenses none**. A left-out
line gets its action: card nobody holds → **Assign cardholder**; no card set up → **Set up card**;
else Show in Statements →. A line whose card has a holder but no Missing row is a bug, not a to-do.

**Cards not set up / held by nobody**
- Cards the statement names that nobody set up are listed on the **Cards** tab (both banks), with
  a one-line notice and an orange dot on Statements. A login with the Amex check but **no Cards tab**
  still gets the box on Statements. **Setting up a card from Statements needs Manage cards.**
- A set-up card with **no holder** is flagged at the upload ("are on cards nobody holds yet") and on
  the tab ("Cards nobody holds · N": Show, Assign cardholder with the closest staff match).
- A **replaced card** (new digits, same cardholder): the old one is deactivated only when the
  screen confirmed (`replace: true`) and the login manages company cards.

**A re-uploaded file that changes a matched charge — "Charge changed, please verify"**
(`src/utils/chargeChange.ts`; `card_expenses.charge_change`)
- A **Missing receipt row** is voided and remade. A **real receipt** whose amount differs, or whose
  day is more than `MATCH_DAYS` away, **stays linked** and is flagged (`was` never moves; `now` is
  the newest upload's word); the same file again writes nothing; a later file that puts it back
  clears the flag; a charge that moves to **another card** lets the receipt go, with a line saying why.
- Two decisions, under the check's lock, on the line's *current* values: **Accept**
  (`…/charge-change/accept`: the receipt takes the bank's day, total and card; a changed **total**
  takes back both approvals, an Approved one waits again; a day alone keeps them) and **"This isn't
  that charge"** (`…/release`: the line is let go, the check re-runs, the charge is a Missing row
  again). Who: the cardholder (My receipts) or anyone with **Edit any**; no new switch.
- Shows: on the holder's To do, a "Charge changed" tag, a banner with the two buttons on the opened
  receipt, the Status text above, and a first-listed line in the upload preview. Notification only
  while the reminders switch is on.
- Not built: a preview of what accepting would clear, bulk accept, a flag for a merchant-only
  change, a line that disappears from a later file.

**Notices**: a real upload (never a preview) tells each holder of a **newly made** Missing row, by
one email and one push, **only while the reminders switch is on**.

**Statements on a phone**: the last upload is a card with "N receipts missing · Show them"; the
uploads are behind one row; Filters sheet holds Bank (segmented), Status, Cardholder.

## Tab: Cards

Needs View all or Manage cards (View branch does **not** open it).
- One entry **per person**, their Amex / Encore cards listed inside, **sorted by location A–Z, then
  name A–Z, people with no holder last** (`cardsView.ts`). Shared `Pagination` pages by person.
- Header: "Company cards · N active", "N not assigned yet" shortcut, search, round Filters (Bank,
  Status, opens on Active, and Location), Add card. Customers look.
- **Set up card / Assign to a person / Deactivate** need **Manage cards** (`manage_company_cards`:
  a role holding it). **One active card per person per bank.** Assigning a holder re-runs the check
  for that bank. A card's rename updates the expenses' own `cardLabel`.
- **Cards not set up** (both banks) are listed here with a badge each; set up as `FIRS12345`-style
  IDs in the same transaction as the check.
- **The automatic-reminders switch is not here**: it is in Users & Roles → Roles → Credit Card
  Receipts → Reminders, and only a role holding the Accounting approval shows it and only a login holding
  that switch can read or change it.
- Not built: swipe actions and the tap-a-row sheet on a phone, "Replace card…", "Change cardholder".

## Admin → Receipt Categories (not a tab)

- **Categories are a list in the database** (seeded once, `STARTING_CATEGORIES`); `name` is stored
  and never changes, `label` is shown. A hidden category can't start an expense but stays valid on old
  ones. One in use is deleted only by **moving its expenses to a shown one**; deleting into a
  category that asks for more hides it if a **waiting** receipt would fail (`finishedInCategory`).
- Each category ticks **Customer** and / or **Note** as required on every receipt.
- **No-receipt reasons** (section under the categories; `no_receipt_reasons`, Postgres only): an
  editable list (add / edit / reorder / hide), **never deleted**, because a mark keeps the reason's
  name and label. Same four switches as the categories.

---

## Windows and flows opened from the tabs

**Add receipt** (round camera → `AddReceiptChoice`)
- Rows: **Open Camera**, one **Upload** (photo or PDF; several files read as one payment, up to 5,
  paste and drop too), **Lost Receipt**, **Add several** (needs both `add_several_card_receipts` and
  `add_receipts_for_others`), and for Accounting **No receipt needed**. A chosen file reaches the form
  as `initialFile`, uploads and is read as it opens. Anything wrong stops the whole pick and names
  the file (`receiptFileProblem`).
- Camera: back camera, corner guides, Retake / Use photo; blocked → says so and offers the phone's
  own camera. A phone's camera fills the screen and the shot is cut to what showed; a desktop's stays
  whole.

**Add / Edit receipt form** (`ExpenseForm`; deliberately not FORM_TEMPLATE's field layout)
- A **Bill details** card (`BillCard.tsx`): tall photo + "View receipt" on the left; merchant (name
  with a pencil), **Date** (shared `DatePicker`, never after today and never more than a year back —
  `OLDEST_DAYS` = 366, `cleanExpense`, the server's rule too; my default, owner unanswered. A saved receipt's own
  day is never refused (`currentDate`), so old receipts and statement rows stay editable; only a new or changed day is checked), a **Total** row that opens to
  Total / Subtotal / **Fees** / Tax / Tip, all edited **in place**. Then Category (with what it
  asks for) and a Note. Replace photo, Add another file, I lost it, and a chip per extra file are the
  card's `children`.
- A save missing merchant / date / total shows the error on that field and opens it. On a **Missing
  receipt** row the date and total are read-only ("come from the bank's statement").
- **Bill mismatch warns, never blocks**: subtotal + fees + tax + tip ≠ total (nothing is checked
  without a subtotal). Fees is typed as one sum.
- The same photo twice, "These files look like different payments" and "Looks already saved" are
  warnings with a choice, never a block.
- **A known merchant starts on its usual category** (2026-12-18, `src/utils/merchantCategory.ts`, tested): a **new**
  receipt, for the person's own card, once the merchant has settled (typed, or read off the photo; 0.4 s), fills the category the
  person's **own earlier receipts** from that merchant went under (the one used most, the newest on a tie; waiting or approved,
  not voided) and says "Filled in from your earlier Shell receipts." It fills only an **empty** category: never one the reader
  or the person chose, never on Edit, never one that is hidden or gone (a sub-category only if still shown). Changing the merchant to
  one with no history takes its own suggestion back. Nothing is saved by it; the person can change it. A merchant is matched
  by `merchantKey` (case, punctuation and store numbers ignored: "SHELL #1234" = "Shell"). Source: `GET /usual-categories`,
  the caller's receipts only, so another person's (an Admin's included) never shows through it. Add several (`bulk/`) doesn't use it yet.

**Add several** (`bulk/`): one **cardholder and one card per batch** (locked once files are in), up
to 25 files; each row uploads / is read as picked; **Save all** sends one ordinary `POST /expenses`
per row with its own id; incomplete rows stay open with the missing fields marked; a row that looks
like a repeat waits for its own Save anyway; a save carries `batch: {n, of}`.

**The opened receipt** (`ExpenseDrawer`)
- Shows status band and reminder pill directly above Activity, the approvals, the asks, "Added by",
  and a card saying who marked "no receipt needed" and why. **View full size stays in the window**
  (`ReceiptPreview variant="viewer"`: Back to receipt, − / + / fit, pinch; ✕ and Esc go back, not
  close); a PDF is drawn by pdf.js; "View all N files" steps ‹ 1 of 3 ›. Never a new tab, except when
  a file can't be fetched.
- Send back / Ask / Answer use the shared forms (`SendBackForm`, `AskForm`). Void and Delete ask for
  a reason.

**No receipt needed** (`src/utils/noReceipt.ts`; `mark_no_receipt`)
- **Accounting's decision, not the cardholder's excuse** (that is a lost receipt). Takes a **reason**
  from the list (+ detail when asked) and the category's fields. Works on Missing / Draft / Sent back,
  and on Waiting with nothing attached; **never** on an approved or voided one, one with a file or lost
  reason, a bank-statement row, or the cardholder's own (nor the person who added it, unless
  Accounting / Admin). Sets **Waiting** and clears earlier approvals. Approval is the ordinary one
  (the person who marked it may give the Accounting approval; $150+ still needs a second).
  **Require a receipt again** works until anyone approves. A file or lost reason added later clears
  the mark. **No automatic rules** ("always for this merchant" was declined).

**Send reminder** (`POST /expenses/remind`, `/remind/preview`; `send_receipt_reminders`)
- Accounting / Admins for anyone, managers for their team; **once per receipt per Pacific day**; one
  shared email per cardholder's receipts to everyone picked, the sender copied once. The form names
  who each group means and the button says "Send to N people". The server sends **before** answering;
  someone with neither email nor phone is never counted as reminded; if nothing got through the day's
  stamp is cleared.
- Email (owner's design, 2026-12-10 / 11): subject `Pending CC Receipts from <oldest> to <newest>`;
  **To = the people who have to act, Cc = everyone else plus the sender**; "Hi <first name>,"; the
  list **grouped by bank** (Amex, Encore, "Other cards"), each receipt merchant and amount, date and
  days, and what it still needs; a button "Review receipts" when only approvers. Push is iPhone only.
  **A push or email about ONE receipt opens that receipt** (2026-12-17, see *A link that opens one receipt*
  below); one about several opens the page.
- **Automatic reminders** (48 h and 72 h, hourly job): behind the reminders switch (off).
  The daily **digest** (`receiptDigest.ts`) has rules and data only; **nothing sends yet**.

**A link that opens one receipt** (2026-12-17, uncommitted at writing)
- Every push or email about **one** receipt goes to `/sales?tab=card_receipts&receipt=<24-hex id>`: sent back,
  reopened, a question asked, an answer / declined answer, a single-receipt reminder, a statement notice with one
  new Missing receipt, a changed-charge notice with one change. Several receipts, the audit-ready push and
  anything else stay on `/sales?tab=card_receipts`. The whole rule is `src/utils/receiptLink.ts`
  (`receiptPath` / `receiptUrl` / `receiptIdIn`, tested); an id that isn't 24 hex is never put in or read from
  an address. Never hand-build the path again.
- The page (`useReceiptLink`) reads `receipt` at mount, on a tapped push (`OPEN_SALES_TAB_EVENT`) and on back.
  The receipt may be on none of the loaded lists (another month, reopened), so it is read on its own:
  `GET /api/card-receipts/expenses/:id` (`useCardReceipts.pin`), answering with the same view as the lists.
  **Visibility is `mayViewReceipt`** — holder, View all, branch manager, the person asked, and an Admin's own
  receipts only for Accounting / Admins / that Admin. Anything else is **404, the same body as "not found"**, so a
  link never confirms a receipt exists; the page then says "That receipt isn't available to you."
- Closing the receipt (or stepping to another with ‹ ›) takes `receipt` out of the address, so a reload doesn't
  reopen it. `useSalesNavigation.handleCrmTabChange` keeps `receipt` only for the `card_receipts` tab.
- **Not built / not verified:** the tap from a real iPhone push and from an email on a phone were never tried;
  the new route needs the Lambdas redeployed (no migration); reminder emails stay as the digest plan says.

**Export… and audit**
- **Export…** (`ExportDialog`): **Card** (Amex and Encore / Amex / Encore), **Months** (This month /
  All months; hidden without Export all) and **Format** (Excel / PDF). This month needs **Export**,
  All months needs **Export all**; **a PDF is one month only**. "This month" ignores the other
  filters. The server checks the switch and applies the same people rules as the list; each export
  is logged; a file that would be cut short is **refused**, not written.
- Excel: starts with the card log's six columns (Transaction Date MM-DD-YYYY · Location · C C Holder
  Name · Credit Card Number · Description · Spent Amount), then Bank, then the rest; **Entry type**;
  **More receipt links**; **No receipt reason / Marked no receipt by**; and **Statement month**
  only for a login with the Amex check, so nobody else's file changes. With a statement picked, the
  export follows it (period = that statement, Card = that bank).
- **Download receipts for audit…** (`AuditDialog`): **only logins holding the Accounting approval and Export
  all**; every cardholder's receipts in the period (an Admin's own included); folders by bank then
  month; each ZIP starts with **Receipts index.xlsx** (with bank totals); ZIPs ≤ 500 MB; ready →
  email + push to the asker only; a ZIP is gone after 24 h; only private files are read.

## On a phone (under 640px)

- Header: title **CC Receipts**, gold count, round Filters icon beside the round ⋯; search on its own
  row; underlined tabs that scroll sideways. Filters opens as a **bottom sheet** over a locked page
  (`LocationFilter`'s opt-in `phoneSheet`); Status / Statement / Category / Cardholder open their own
  list as a second sheet.
- Receipts sit **under a heading per day with that day's total** ("Today ·" / "Yesterday ·" on the
  branch's clock). Rows: cardholder + card, merchant, category left; amount, status words and what's
  owed right; **no Select button: press and hold (450 ms) starts selecting**, then a tap ticks.
- Add receipt is a **bottom drawer** (`BottomDrawer.tsx`): one gold **Take a photo** card, one
  **Upload** row, **Lost receipt** under "No receipt?", **Add several** under "For accounting".
- Every phone pop-up follows `CLAUDE.md` → Phones: pop-ups, sheets and the iPhone keyboard (pinned to
  the screen, page locked, 16px text boxes, never sized from `visualViewport`).
- **Never tried on a real iPhone**: press-and-hold, the sideways tabs, the Approve buttons, the camera
  shutter, the Filters sheet (its handle doesn't drag; ✕, the dimmed page and "Show N" close it).

## Audit fixes (2026-12-23, branch `feat/cc-receipts-audit-fixes`; findings in `docs/card-receipts-audit/ISSUES.md`)

- **A list that failed to load never says "No receipts".** The red banner has **Try again**, and the empty block says
  "Couldn't load your receipts" (Expenses and Todo; Waiting already had its own). The page's tab strip is
  `.ccr-tablist` (the only `role="tablist"`, holding only the tabs).
- **List rows carry no activity history.** `GET /expenses` answers each row with `history: []` and
  `historyOmitted: true` (`withoutHistory` in `routes/cardReceipts.ts`); `GET /expenses/:id` still sends the full
  history, and the drawer fetches it for an opened row (`useOpenedHistory`). The Activity section stays hidden while the
  history is not there. A new screen that shows a row's history must go through that hook, never read `history` off a list row.
- **List thumbnails are small copies.** `GET /files/:name?w=<64–600>` answers a JPEG resized by `sharp` (the screens ask for
  `THUMB_WIDTH` = 240 through `thumbUrl`, which only touches our own `/api/card-receipts/files/img_…` links); access checks
  are the same as the full file, and if the resize fails the original is sent. Full-size views still use the plain link.
  **The 240 px copy is made once and kept (speed plan phase 4, 2026-12-23)**: at upload (`POST /attachments`, in the background,
  tracked) and, for a receipt from before that, the first time it is shown. It lives at `private/CardReceiptThumbs/240/<name>`
  (`src/services/receiptThumbs.ts`) — **never inside `private/CardReceipts/`**, so the audit's listing, the 5-year archive and the
  scripts never see a derived file; it is regenerable and not archived. It carries the original's `uploader`, so the same access
  checks give the same answers for either file. **Best-effort everywhere**: no store write, a failed resize or a PDF just means no
  stored copy, and the route shrinks the original live (or sends it whole) as before; nothing here can fail a save. Other widths are
  still made live and not kept. The app never deletes receipt files, so there is no delete path for the copies either.
- **An upload can be stopped and retried.** `uploadGuard.ts`: "Slow connection" line after 12 s, the request is stopped after
  45 s, **Cancel** any time, and a failure keeps the picked photo with **Try again** (it does not clear the file). `fetch`
  has no upload progress, so there is no percentage.
- **Phone rows** are a `div` holding one real button (`.ccr-pr-open`) over the row; Approve / Send back are sibling buttons,
  not nested in a `role="button"`. Press-and-hold selecting is unchanged.
- **Focus and touch**: one `:focus-visible` ring for every control in `.ccr-page`; on a coarse pointer this module's own
  small buttons are 44 px. The shared pager, search box and Filters button are **not** changed (the Dashboard uses them).
- **Index `card_expenses_day_idx` on `day`** (migration `0064`, must be applied on Render before the push). **The Dashboard
  tab's data loads only when the Dashboard is first shown** (`useDashboardData`, `active`), no longer when Credit Card
  Receipts opens. SheetJS (`xlsx`) is its own chunk, loaded by the screens that import or export a workbook.
- **Not changed (open):** the waiting list is still selected wide and filtered in the app (pushing the approvers' scope
  into SQL would copy `receiptApproval.ts`); no server paging for Waiting or a custom range; no byte progress bar.

## Speed (2026-12-23, branch `feat/cc-receipts-speed`; plan and evidence in `docs/card-receipts-audit/SPEED_PLAN.md`)

- **The page opens with ONE call**: `GET /api/card-receipts/bootstrap?month=|from=&to=&statementMonth=&bank=` answers
  `{ me, list, waiting, todo, cardholders, addForHolders }`. Each part is **its own route's handler** (`meHandler`, `listHandler`,
  `cardholdersHandler`, `addForHoldersHandler`, run through `partOf`), so permissions and answers are identical to the separate
  routes (`cardReceipts.test.ts` compares them); a part the login may not read is `null`; a part that fails is
  `{ ok: false, status, message }` and never fails the others; only a failing `me` fails the call. The reads run on **one server
  instance on purpose** (2026-12-11: parallel reads from the page each started their own Lambda, ~4 s per cold start). A new thing
  the page needs at open goes into this call, never as another read after it.
- **The page** (`useCardReceipts`) sends the period and statement kept on this device before the login is known, seeds its
  lists from the answer and skips the first separate reads (`seeded`, `bootSeed`). A server with no such route, an answer that
  isn't one, or a kept period the server's own today moves (so the list brought isn't the one wanted) goes back to the separate
  reads / one extra list read. The old routes stay for everything else.
- **Waiting for me is narrowed for the viewer** by `waitingScopeOf` in `receiptApproval.ts`: no Approve → nothing (no read);
  Accounting approval or a second approval of any receipt → everything; otherwise a question put to them plus (second approval,
  own branches) staff receipts of their branches (the branch as the list shows it: the receipt's own, else its card's). It is a
  **hint that only skips rows; `waitingReason` stays the one rule**, and `receiptApproval.test.ts` proves on random receipts that
  the hint admits everything `waitingReason` picks. Postgres applies it (`waitingScopeWhere`); MongoDB ignores it.
- **The list can be cut on the server (phase 3, built, NOT used by the page yet)**: `GET /api/card-receipts/expenses/page` reads the
  same list as `GET /expenses` (`readList`, so the same walls: View all / View branch, statements refused without the Amex check,
  Waiting narrowed for the viewer, an Admin's receipts hidden) and cuts it with **`src/utils/receiptListQuery.ts`** — the one place
  the filter rules now live (`cardReceiptsView.visibleExpenses`, `facetCounts` and `waitCounts` are re-exports of it; never write a
  second copy). Query: `people` (comma ids), `category`, `cardBank` (the card's bank — `bank` stays the statement scope's),
  `statementState` (on / off), `status`, `q`, `waiting` (accounting / second / asked), `page`, `limit` (25 / 50 / 100, else 50).
  Answer: the page's rows (no history), `page`, `pages`, `rowsPerPage`, `total`, `totals` (before status and search — the tiles),
  `shown` (what matches), `counts` (the number beside every Filters choice), `ids` (every match, in order, so Select all and the
  arrows can reach past the page) and, for Waiting, `waitCounts` of the whole queue. The list keeps the database's order (day,
  entered, id). Filtered in JS over the full views on purpose: `waitingReason`, the holder's kind and the statement match are
  per-row rules that are never re-implemented in SQL; the saving is the payload (one page, not the month). **The page still reads
  the whole list**: switching it over touches Select all, "Export this view", reminders, bulk void / delete, the arrows in an
  opened receipt, the People options, the To-do dedupe and `place()`'s in-place updates, each of which reads the whole filtered list
  today — decide that with real numbers (SPEED_PLAN.md) before doing it.
- **Not built (open, and why in SPEED_PLAN.md):** the page reading that route,
  upload straight to storage with byte progress, ETag / refetch changes. Each waits for real numbers from the Server-Timing and
  CloudWatch lines the app already writes (queries in SPEED_PLAN.md → Measuring).

---

## Not built / open (do not assume)

Weekly Amex PDF check and closing a month; a log of who changed a role's second-approval limit; the daily
digest's sending job; reading a deleted receipt back or restoring one; HEIC conversion for desktop
Chrome / Firefox; a "same payment or different payments" question in the Upload dialog; Add several
for every cardholder; a bank-summary check for Encore; real-reader tests on real receipts.
Deleting a report and its expenses (agreed under Statements, build later). Never opened in a real browser with real logins: the Statements upload Download,  the ledger, the banner, the audit download, the
Statements upload flow, light / dark on the newest screens.

## Design canvases (claude.ai artifacts)

Architecture `64fQdQpmprHrsVuMbnBYDh` · UX `CjnEH4QoPTtBwKt7hWYEvC` · Bill details redesign
`4f4b621e-28b4-49c8-a44e-ad75602e0fca` · Receipt capture flow `XZPwWL45sLa6o2EbQZPKDU` · Add receipt on
a phone `1H3ocgSPHYgeCzKaNBycDK` · Receipt full-size viewer `VFEf8Ffa4RZqTeMNr3b1a1` · Add several
receipts `S2vxNjAb6abdokf1qRtDqJ` · Export pop-up and audit `Kwi3UnW7tYAb7j56F6295p` · Receipt Reminder
Canvas `X8An8cCBgbQVXuHYWqwGsZ` · Card receipt reminder email `BBBJnztQahcHPswJNn3Zh8` · Card Receipts
Expenses / Waiting / Statements (phone) `6Kt9iNsjhiqfCGiWnf4ihe` · Cards tab `T24JF9juv4RC2q4pwXELPZ` ·
Statements by bank `XVMYJJRpHrrxSfTQ2Ey2pD` · Statement row colours `GSbdExUZTArcH7EgsDWQjP` ·
Receipt statement link `B1HKrotnkcYpmsCCg94oTM` · Statements by statement month `M7JCgdnwUYq5UoS6bC9jvy` ·
Statement month filter `2K4zqBnU2PWBmvumg9uXqR` · Card nobody holds `1wxwZgsykkn2JtbsZ1kWk5`. All at
`https://claude.ai/artifact/<id>`.
