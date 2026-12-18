# Credit Card Receipts: full history and owner's calls

This is the long form of the Credit Card Receipts, Statement month in Period and Download receipts for
audit sections of `CLAUDE.md`, moved here verbatim on 2026-12-17 so `CLAUDE.md` stays short. It keeps every
date, owner quote, migration note and "never tried on a real device" caveat. **The rules to follow are in
`docs/CC_RECEIPTS_RULES.md` (one heading per tab); read that first.** Search this file for a name in
backticks when you need the reasoning behind a rule.

## Credit Card Receipts: the upload is the expense (2026-11-05, on `feat/card-receipts`)

**Moved to the Sales module 2026-11-19** (owner's ask): nav `card_receipts` is under Sales, not Accounting; permissions and routes unchanged.

Sales → **Credit Card Receipts** (`src/features/cardReceipts/`, nav
`card_receipts`) and Admin → **Receipt Categories** (`receipt_categories`).
Design and the owner's calls: the claude.ai artifacts **Credit Card Receipts
Architecture** (https://claude.ai/artifact/64fQdQpmprHrsVuMbnBYDh) and **Credit
Card Receipts UX** (https://claude.ai/artifact/CjnEH4QoPTtBwKt7hWYEvC). Rules are
`src/utils/cardReceipts.ts` (tested), shared by the server and the screens; API
`src/routes/cardReceipts.ts` (tested, in-memory MongoDB) at `/api/card-receipts`;
models `src/models/CardReceipts.ts` (`CompanyCard`, `ReceiptCategory`, `CardExpense`).
- **One card per person** (`CompanyCard`, unique active per user and per card
  ID like `MARU92069`: first 4 letters of the name + the last 5 digits).
- **The cardholder uploads the receipt right after paying, and that upload is
  the expense.** It belongs to the uploader and their card — never to a name or
  digits printed on the receipt (Apple Pay prints other digits). The branch is
  their home location, saved on the expense. The photo / PDF uploads when picked
  (`POST /attachments`); the screen makes the `_id`, so a repeat answers
  `alreadySaved`; the same day + total already saved answers 409 `repeat` until
  "Save anyway" (`confirmRepeat`).
- **No drafts since 2026-11-26** (owner: "the user needs to fill everything to submit"; on `feat/receipt-fees`, uncommitted): `POST` / `PUT /expenses`
  answer 400 `incomplete` with `problems` = what is missing (`INCOMPLETE_MESSAGE`, `mayStayIncomplete` in `src/utils/cardReceipts.ts`); the form's button is
  always **Send for approval** and shows what's missing. The one exception is a receipt already waiting / approved with no receipt on it (a statement refund
  or fee row, an Admin's own charge: "admins don't need receipts"). Add several saves only the complete rows; an incomplete one stays open with its
  missing fields marked (`asked`, `saveAll` answers how many were held back). Old `draft` rows stay readable and **Finish it** (To do, Statements,
  reminders still know the status); nothing makes a new one. Not done: sending old drafts back (owner chose to keep them, finish-only).
- **Waiting for approval → Approved**, or **Sent back** with a comment.
  Complete = a receipt or a **lost-receipt reason**, a category, and the
  category's own fields (customer, and a **note** when the category requires one — 2026-11-23: a category's
  "Required on every receipt" ticks are Customer and Note; Who attended and Business purpose were removed, old receipts keep
  theirs and nothing asks for them; Postgres `receipt_categories.needs_note`, migration `0031`); until then it saves
  as a draft. **The cardholder edits only until anyone has approved it** (owner, 2026-11-26: Accounting's, the second one's or an answer to a question — `holderMayEdit` in `cardReceipts.ts`; after that they ask for Send back); someone with **Edit any receipt** (Accounting, Admin) still edits after approval and keeps the approvals. Voided with a reason, never deleted.
- **Approval: Accounting always, a second person from $150** (owner, 2026-11-23, on `feat/receipt-approvals`; replaces the
  old "each role lists the roles whose receipts it approves" — `Role.approvesCardReceiptsOf` and its Roles screen picker are
  gone, nothing reads it). **Every rule is `src/utils/receiptApproval.ts` (tested); never re-implement one, never check a
  role name elsewhere.** Every receipt needs the **Accounting approval** (an Accounting member, or an Admin standing in —
  two Admins cover it when Accounting is away); **$150.00 and above** (`needsSecondApproval`; `isBigReceipt` is the same
  line now) also needs a **second approval, in parallel, by a different person**: for a staff member's receipt their branch's
  manager / director (`isBranchManagerOf`: home or assigned location, an all-locations '*' login is on no branch) **or** an
  Admin; for a manager's, director's or Accounting member's, an Admin; an **Admin's own** receipt needs Accounting only, at any
  amount. Nobody approves their own; a lost receipt needs the approver's comment. **An Admin's own receipts are seen only by Accounting, Admins and that Admin** (owner, 2026-11-25; `mayViewHolderReceipts`): View all / View branch / a branch manager's Approve never show them to a director or manager — the list, Export, the Cardholder filter, the receipt file and the Cards tab (for View all without Manage cards) all check it. The Statements tab is not filtered. Stored on the expense as `approval` (the
  Accounting one, with `as`), `secondApproval`, `ask` and `reminders` (`card_expenses`, migration `0032`, which also moves a
  waiting receipt's old step 1 to the matching approval and turns an Admin's Missing rows into Waiting). The screens read
  the server's per-viewer `actions` / `chips` / `waitingReason`, not the rules. **Ask** (Accounting or an Admin; the target
  must be an active person whose role holds Approve — branch manager / Admin for staff receipts, an Admin otherwise): they
  comment, which **approves** (fills the second approval when theirs); asking takes back an Accounting approval, so
  Accounting gives the final one; while a question is open nobody else approves, and it can be withdrawn. **The person
  asked may instead Return to Accounting** (2026-11-26, owner's ask; `POST /expenses/:id/answer` with `decision: 'return'`,
  a comment required): no approval is given, the ask is kept answered with `declined: true`, the receipt waits for Accounting
  again, who may approve, ask again or send back; the asker gets a push + email ("Receipt returned to you"). Open asks show
  how long they've waited (`askAgeText` in `receiptApproval.ts`: "3 days", nothing under a day) on the list tag, phone row,
  status band and the opened receipt. **Send back** takes a **quick reason** (`SEND_BACK_REASONS`: Wrong category, Missing
  note, Missing customer, Unreadable photo, Wrong card, Other) and/or a comment — a pick alone is enough, Other or no pick
  needs the comment (`sendBackText`); it is stored as the send-back's comment ("Wrong category: …", no new column), and the
  drawer's Send back now opens the same `SendBackForm` as a phone row. Send back clears both approvals and the question; **Reopen** (reason) puts an approved receipt back to Waiting; **a holder
  can't edit once anyone has approved it** (2026-11-26), so only Send back or Reopen clears approvals. An **Admin's charge with no upload** is Waiting, never Missing (Statements shows "Waiting for
  Accounting"); Accounting fills category / type / customer / note (`PUT /expenses/:id/details`) and approves it with no
  receipt. Accounting, Manager and Director roles are given Approve once (`NEW_PERMISSION_GRANTS` in server.ts), which
  chains to **Send receipt reminders** (`send_receipt_reminders`, `ACTION_MIGRATIONS`). **Reminders**
  (`src/utils/receiptReminders.ts`, tested; job `src/jobs/missingReceiptReminders.ts`, hourly): a Missing receipt gets one email
  to the holder and their branch managers (Admins if none) + a phone push to the holder 48 h after its row was made, and one to
  the holder, branch managers, every Accounting member and Admin at 72 h (an older row gets the 72 h one only; stamps in
  `reminders`, set before sending so a crash can't double-send). A person sends more with **Send reminder** on one or several
  receipts (`POST /api/card-receipts/expenses/remind`, `src/routes/cardReceiptReminders.ts`): Accounting / Admins for anyone,
  managers for their team, **once per receipt per Pacific day**, **one shared email per cardholder's receipts to everyone picked at once, the sender copied once** (owner, 2026-12-09: it was a separate email per person; `groupForEmail` / `reminderGroupEmailWords` in `receiptReminders.ts`; receipts of different cardholders never share an email, and the automatic job's day-2 / day-3 receipts, which go to different people, don't either. **Owner's design of 2026-12-10, claude.ai artifact Card receipt reminder email (https://claude.ai/artifact/BBBJnztQahcHPswJNn3Zh8):** subject `Pending CC Receipts from <oldest> to <newest>` (`on <day>` for one day), with `<Cardholder> · ` in front whenever anyone besides the cardholder gets it; **To = the people who have to act** (`actorsOf`: the cardholder while a receipt is missing / draft / sent back, the approvers or the person asked while it is waiting), **Cc = everyone else it goes to, plus the sender**, and when no recipient has to act everyone is To (`audienceOf`); "Hi Sravan," (not bold) greets To by first name, then the opening words as short paragraphs with the count, bank and "CC Receipts" in bold (owner's Draft 2, 2026-12-11: "Karunakar sent you a reminder. / You have **10 CC Receipts** still pending from … to …: 7 on Amex and 3 on Encore. / Please upload them in Credit Card Receipts."; one bank names it once, "**3 Amex CC Receipts**"; `paras` on `EmailWords`, `**…**` marks), the cardholder asked to upload, approvers asked to review (button "Review receipts" when only approvers), and with both a line each; no logo row or headline in the body; **the list is grouped by the bank of each receipt's card** (owner's pick, 2026-12-10, accounting's ask: a heading per bank, "Amex · 7 receipts" with that bank's total, Amex then Encore then "Other cards" for a card of another kind or none; each receipt is merchant and amount, then date and days, then what it still needs; `groups` on `EmailWords`, `issuer` is added by `withIssuers` in `src/db/cardReceipts/reminders.ts`, `bankNameOf` words it; no group at all when no receipt's bank is known; a single-receipt push says "Costco (Encore)"); if the shared send is refused each person is tried alone; push is still one per person), written in the
  receipt's history without moving `updatedAt`. Push is iPhone only (no FCM yet) and a tap opens the Credit Card Receipts page (2026-11-23: an app already open on Sales used to stay where it was — the URL's `?tab=` is only read at load, so `PushRegistrar` also fires `requestSalesTab`, `src/utils/salesTabEvent.ts`, which `useSalesNavigation` answers if they may see the page); it still doesn't open the one receipt.
  **Not tried on a real phone or with real mail**; the owner has not answered whether an Admin's own Missing row should get a
  reminder (it doesn't) or how a receipt with no branch is handled (Admins get the 48 h email).
  **Send reminder redesign (2026-11-23, on `feat/reminder-design`; claude.ai artifact **Receipt Reminder Canvas**,
  https://claude.ai/artifact/X8An8cCBgbQVXuHYWqwGsZ):** the form names who each group means
  (`POST /expenses/remind/preview` → `previewGroups`, never the sender) and the Send button says "Send to N people"; the answer
  lists who was reached, each skipped receipt with its reason and who got only one way (`RemindOutcome`); a receipt whose only
  possible people is the sender is skipped with that reason (`nobodyReason`), not stamped; the email lists each receipt as a row
  with its amount and a total for several (`EmailWords.rows` / `total`, table layout so a forward keeps it). Not built from the
  canvas: the "no phone" warning before sending (it's in the answer after). **What the answer says is true (same day):** the
  server sends *before* answering; someone with neither an email nor a phone is never counted as reminded (the receipt is
  skipped, unstamped, and they're listed in `noContact`); if nothing got through, the day's stamp is cleared (`lastDay: ''`)
  with a "reminder not delivered" history line and the receipt is skipped with "Try again"; the preview leaves out receipts
  the send would skip (`remindProblem`) and returns them with their reasons.
- **Adding a receipt for someone** (2026-11-23, on `feat/receipt-on-behalf`; owner's ask): switch `add_receipts_for_others`
  (Users & Roles → Credit Card Receipts → **Add receipts for others**; Admins hold it, nobody else until ticked). `POST /expenses`
  takes `onBehalfOf` (a cardholder's id): the receipt is **theirs** — their card (their other card by `cardId`), name and home
  location, they edit it, the Amex check matches it as theirs — and only the history says who typed it ("added · on behalf of
  Maria"; `createdBy` is the adder). The photo must be one the adder uploaded. Refused: without the switch (403), an inactive
  person (400), a person with no card (409). The form's "Receipt for" picker (search) comes from `GET /add-for-holders`
  (active people with an active card); the round + shows for someone with the switch even with no card of their own. Editing,
  voiding and the rest stay the cardholder's / Approve's.
  **The person who added it can't approve it** (owner, 2026-11-23): `addedById` on the expense (`card_expenses.added_by_id`,
  migration `0033`; Mongo `addedById`) counts like the cardholder in `receiptApproval.ts`'s `isHolder` — no Approve, Ask, Send back,
  Reopen or Answer, never asked, not a reminder recipient — so someone else does the Accounting approval and the second one. The
  drawer says "Added by". Receipts added before this have no `addedById`. **Run `npm run pg:migrate -- --apply` on Render for 0033.**
- **Categories** are a list in the database, seeded once
  (`STARTING_CATEGORIES`); `name` is stored and never changes, `label` is shown.
  A hidden one can't start an expense but stays valid on old ones; one in use is
  deleted only by moving its expenses to a shown one.
- **Excel** starts with the six columns of the card log accounting keeps today
  (Transaction Date MM-DD-YYYY · Location · C C Holder Name · Credit Card Number ·
  Description · Spent Amount; owner's sample), new fields after (`exportRows`; a **Bank** column right after
  Spent Amount since 2026-11-23). **Download by bank (2026-11-23, on `feat/receipt-categories-list`):** every expense the list
  sends carries its card's `issuer` (`issuersByCard` / `viewOf` in `src/routes/cardReceipts.ts`; a row with none is Amex,
  `onBank`), the Filters panel has a **Card** field (Amex and Encore / Amex / Encore) and "Export this view" follows it
  (switch `export_card_receipts`). **Export all months** is a second switch, `export_all_card_receipts` ("Export all",
  Users & Roles → Credit Card Receipts; nobody holds it until an admin ticks it — admin through
  `ALL_CARD_RECEIPT_PERMISSIONS`): `GET /api/card-receipts/expenses/export?bank=` answers every month for one bank or both,
  only the people the caller may see (View all → everyone, View branch → their team, else their own), capped at
  `EXPENSE_LIST_CAP` with `truncated`. The server checks the switch; the menu item is only its mirror.
- Switches (Users & Roles → Accounting · Credit Card Receipts and Admin ·
  Receipt Categories, `CARD_RECEIPTS`): My receipts, View all, Approve, Export,
  Manage cards; categories add / edit / reorder / delete. Admin gets them through
  `ALL_ACCOUNTING_PERMISSIONS`; nobody else until an admin turns them on — except **View all**, given once to
  the Director role (owner, 2026-11-25: View branch hid managers at branches the director isn't assigned).
- **Reading the receipt** (2026-11-20, on `feat/receipt-scan`): after an upload the
  form asks `POST /api/card-receipts/scan` (`src/routes/cardReceiptScan.ts`, its own
  router; tested with a fake scanner) and Claude reads the photo / PDF
  (`src/services/receiptScan.ts`, `@anthropic-ai/sdk`, structured output, low effort).
  Rules in `src/utils/receiptScan.ts` (tested): the schema and prompt, `cleanScan`
  (a date that isn't real / is in the future / over 400 days back, non-money amounts and
  hidden or unknown categories become blank — never guessed), `fillFromScan` (fills
  **only empty fields**, and a new form's untouched starting date; never what was typed).
  The line under the photo says what was filled ("Check them"). Only files the app stored
  are read (`isFilesCdnUrl` / Cloudinary). Off without `ANTHROPIC_API_KEY` (503, the form
  says nothing); `RECEIPT_SCAN_MODEL` picks the model (default `claude-opus-5-5`, server-side
  fallbacks on). The card and person never come from the receipt. Compare models on real
  receipts with `scripts/receipt-scan-test.ts <folder>` before choosing (Oct 2026 volume:
  ~1,050 charges a month). Not done: a real-receipt test.
- **Add / Edit receipt looks like Splitwise's bill screen** (owner, 2026-11-20, on
  `feat/receipt-bill-screen`; a deliberate step away from FORM_TEMPLATE's field-by-field
  layout for this one form): a **Bill details** card (`components/BillCard.tsx`), then Category (with what that
  category asks for: customer, attendees, purpose) and a Note. **Since 2026-12-09 the card is option D of the
  claude.ai artifact "Bill details redesign"** (https://claude.ai/artifact/4f4b621e-28b4-49c8-a44e-ad75602e0fca; the
  interactive prototype is https://claude.ai/artifact/HGPhDhmTRTHqd2mfozdGdR): a tall photo on the left with
  "View receipt", and on the right the merchant (a name with a pencil; an empty box when blank), the **Date** (the
  shared `DatePicker`, never after today), and a **Total** row that opens (it starts open) to the Total with
  Subtotal / Fees / Tax / Tip. Everything is edited **in place** — there is no separate Edit bill details screen
  any more (`BillDetailsEdit.tsx` is gone, so are "+ Add tip" and ✕-puts-it-back). The receipt's actions — Replace
  photo, Add another file, I lost it, and a chip per extra file — are the card's `children`, a row under the
  details. While a photo uploads or is read the fields are a pulsing skeleton ("Reading your receipt…"). A save
  missing merchant / date / total, or a server answer about them, shows the error on that field and opens it
  (`focusRequest` → `goToField`); after a photo, if the reading left merchant or total blank (or reading
  is off) the merchant box shows and the photo opens large. On a Missing receipt row the date and total are
  read-only ("come from the bank's statement"). Never opened in a real app with real logins; checked in Chromium
  with a harness (desktop 900px, phone 390px, dark only). Total is what was charged to the card;
  subtotal / tax / tip are information only and never change it — but since 2026-11-24 (owner's ask) a **warning** says
  when subtotal + tax + tip (a missing tax / tip is 0; nothing is checked without a subtotal) isn't the total, on the bill
  card (short note on the Total row, the full line when it is open) and the opened receipt (`billMismatch` / `typedBillMismatch` in `cardReceipts.ts`,
  tested). It never blocks a save or an approval (a receipt can carry a discount or fee).
  **Fees (2026-11-26, on `feat/receipt-fees`):** a delivery-app receipt (delivery charge + service fee) used to warn every time, so the
  bill has an optional **Fees** amount beside subtotal / tax / tip (`fees_cents`, migration `0040`; MongoDB `feesCents`) and the check is
  subtotal + fees + tax + tip. Fees is typed as one sum (2.99 + 6.18 → 9.17); the receipt reader fills it the same way
  (`fees` in `receiptScan.ts`'s schema and prompt). Information only, like tax and tip: the total is still what the card was charged,
  and the Excel / PDF exports don't carry it. **Run `npm run pg:migrate -- --apply` on Render for `0040`** before this ships.
- **The same photo twice** (2026-11-24, owner's ask): each upload carries a **fingerprint**, the SHA-256 of the file as
  picked (`receiptFingerprint.ts`; the server hashes the bytes it got when the browser sends none). `POST /attachments`
  keeps it in the stored file's metadata (`sha256`) and answers `duplicate` when a live (not voided) receipt already has it
  (`except` = the receipt being edited): its merchant, total, day and status only if the uploader may see that receipt
  (`mayViewReceipt`), else just "another person's receipt" (`PhotoDuplicate` / `duplicatePhotoLine` in
  `src/utils/receiptFile.ts`, tested). A save copies the fingerprint onto the expense (`receipt_hash`, migration **0036**;
  MongoDB `receiptHash`), a lost reason clears it. A warning only, on the bill card / Edit bill details and on each Add
  several row (which also names a row with the same file earlier in the batch). Only S3 keeps metadata, so locally (no
  `FILE_STORE=s3`) and for receipts saved before this nothing is found. **Run `npm run pg:migrate -- --apply` on Render for 0036.**
- **Two or three invoices for one payment** (2026-11-30, owner's ask: a payment could have only one file): a receipt holds its
  first file in `receiptUrl` / `receiptHash` **as before** (so every "has a receipt?" check, the Amex check, reminders and
  approvals are untouched) plus up to four more in `moreReceipts` (`[{ url, hash }]`, `card_expenses.more_receipts` jsonb,
  migration **0044**; MongoDB `moreReceipts`), five in all (`MAX_RECEIPT_FILES`; `receiptFilesOf`, `storedReceiptFiles` in
  `src/utils/cardReceipts.ts`). The form's **Add another invoice or receipt for this payment** (a multi-select picker; each
  file uploads when picked and is warned about if another receipt has it) and a ✕ on each extra; the opened receipt says
  "View all N files" and `ReceiptPreview` steps ‹ 1 of 3 ›. **Reading them (same day):** the first file is read alone as
  before; once extras are added, `POST /scan { urls }` (up to 5, each the caller's own upload; `sourceOf` in
  `cardReceiptScan.ts`) sends every file to Claude **in one call** (`scan(sources[])`, each labelled "File n of N") with a
  prompt that says they are ONE payment, that total = the grand total or the payment slip's amount, never page totals added
  up, and asks `onePayment`. The form (`readReceipt(urls, …, { replace: true })`) lets that reading **replace only values an
  earlier reading filled** (`readerFilled`, dropped the moment a person changes the field; `replaceable` in `fillFromScan`)
  — typed values and a confirmed category stay — and a `onePayment: false` answer shows "These files look like different
  payments" (a warning, never a block). It writes only the fields it filled (never the whole snapshot). A guess, not a
  calculation: the total is still "Check them", and one 40-per-10-minutes / 200-a-day scan is used per reading.
  **The Upload / Add receipt window takes several files too** (same day; picker, drop and paste, up to 5, `onFiles` in
  `AddReceiptChoice`): several chosen together are read as **one payment** — the first is the receipt, the rest go with it
  (`initialMore` on `ExpenseForm`: uploaded after the first, then one reading of all). Anything wrong (a file type, a size,
  more than 5) stops the whole pick and names the file. The reader's "different payments" warning is the only guard against
  picking files that belong to different charges.
  The server checks each extra like a first file (`moreFilesOf`: the person's own upload, or a public link nobody else
  holds), keeps one the expense already has as stored (so Accounting's Edit any doesn't need to be the uploader), and the
  list a save sends is the whole list. `GET /files/:name`, the same-photo check and "this link is taken" all find an
  expense by **any** of its files (`findExpenseByReceipt`, `expensesWithReceiptHash`), so an extra opens for exactly the
  people the first does. A lost receipt clears the extras; "Update the saved one" keeps the saved receipt's. The Excel gets a
  last **More receipt links** column (one per line); the PDF is unchanged. **Not built:** a "same payment or different
  payments" question when several files are picked in the Upload dialog, Add several for every cardholder (owner, 2026-11-30:
  not yet), deleting a file from storage when it is taken off. **Not tried with the real reader / real multi-page receipts.** **Run `npm run pg:migrate -- --apply` on Render for 0044** before this reaches `main` — every
  expense read fails without the column.
- **Waiting for me and To do read again** when the page comes back into view (tab or app; `visibilitychange` / `focus`),
  at most every 30 s (`REFRESH_GAP_MS` in `useCardReceipts.ts`). The month's list does not.
- **An opened receipt: View full size stays in the window** (2026-11-24, on `feat/receipt-view-fullsize`; claude.ai artifact **Receipt full-size viewer**,
  https://claude.ai/artifact/VFEf8Ffa4RZqTeMNr3b1a1 — boards 1–7 light, 8–11 light and dark; the owner's comments set every rule). The photo
  thumbnail is a button with a "View full size" chip; it swaps `ExpenseDrawer`'s body for `ReceiptPreview variant="viewer"` (Back to receipt, − / + / fit,
  double-tap and pinch; ✕ and Esc go back, not close) — never a new tab. A **PDF** opens the same way, drawn by pdf.js (`receiptPdf.ts`, a copy of the Hold
  letter preview's loader: the receipt file route answers with `sandbox`, which blocks the browser's own PDF viewer in a frame, and iOS frames show page 1 only);
  a file it can't fetch (an old Cloudinary / CDN address with no CORS) says so and links "Open it in a new tab". The Add / Edit form's thumbnail does the same.
  The header carries no amount (the Total row does, gold from $150); the status band and the reminder pill sit directly above Activity (`.ccr-state`).
  Every colour is a token, so light and dark follow the app. Phone: the viewer is the full-screen sheet. Not tried on a real iPhone.
- **Add receipt asks how first** (2026-11-21, on `feat/receipt-capture`; claude.ai artifact **Receipt capture flow**,
  https://claude.ai/artifact/XZPwWL45sLa6o2EbQZPKDU): the round camera opens `AddReceiptChoice` (a size-S form, ✕, no
  footer — `FormModal`'s `hideFooter`): **Open Camera** (`CameraCapture`: `getUserMedia` back camera, corner guides, flash
  where the camera has one, Retake / Use photo; blocked or unavailable → it says so and offers the phone's own camera),
  one **Upload** (a photo or PDF; Upload Photo and Upload File were merged 2026-11-26, owner: one picker already took both), **Lost Receipt** (opens the form on the lost reason), and a drop box with a mouse. A
  chosen file reaches the form as `initialFile`, uploads and is read as it opens. `receiptFileProblem`
  (`src/utils/receiptFile.ts`, tested) turns away anything but a photo / PDF ≤10 MB in the window and in the form. On a phone
  the choice is the form template's full-screen sheet, not the canvas's bottom sheet, now a **bottom drawer** (2026-11-25, owner's pick; claude.ai artifact **Add receipt on a phone**,
  https://claude.ai/artifact/1H3ocgSPHYgeCzKaNBycDK, "A as a drawer", dark and light): `BottomDrawer.tsx` over the dimmed page — a tap there, Esc, ✕ or dragging the
  handle down closes it; one gold **Take a photo** card, one **Upload** row (a photo or PDF), **Lost receipt** under "No receipt?" and **Add several** under
  "For accounting" (`useIsPhone` branch in `AddReceiptChoice.tsx`; the form template's `--fm-*` tokens via `.fm-tokens`, so both themes follow; desktop keeps its
  list). It follows the phone rules below (pinned, page locked, scrim covers the screen). A **phone's camera fills the whole screen** (`object-fit: cover`) and the
  shot is cut to what showed (`src/utils/cameraCrop.ts`, tested); a desktop's stays letterboxed and whole. Not seen on a real iPhone. Not built: the canvas's step list while
  reading. **Never tried on a real iPhone** (camera permission text is in Info.plist; test the shutter there).
- **Review of 2026-11-20 (on `main`, owner's calls):** the **$150 second step stays a fixed limit** (no per-role
  dollar limit yet; since 2026-11-23 it is `needsSecondApproval` in `receiptApproval.ts`, and the old
  `BIG_RECEIPT_APPROVER_ROLES` / `canApprove` / `approvalStep` in `cardReceipts.ts` are left unused — delete them). **View branch** (`view_branch_card_receipts`, Users & Roles →
  Credit Card Receipts) shows the expenses of the caller's **team by where the person works** — the Visits rule, `teamOfRequest`
  (`GET /expenses?scope=all`); View all still wins; the Cards tab stays View all / Manage cards only. An expense that
  answers an Amex charge keeps Amex's **date and total** (`matchedChangeProblem`; the rest is still editable). The
  receipt link must be a file this app stored in the `CardReceipts/` folder (`isReceiptFolderUrl`, both on save and in
  `/scan`, which no longer reads any other CDN file); new file keys are random (`randomBytes`, not `Math.random`);
  `/attachments` has a 10 MB cap and 40 per 10 minutes per person, `/scan` 20 per 10 minutes and 100 a day (in memory,
  per instance); Approve / Send back send `expectedUpdatedAt` and answer 409 `changed` if the cardholder edited it since.
  **Private receipts (2026-11-20):** a new receipt is stored in S3 under `private/CardReceipts/` (uploader kept in the
  object's metadata) and the expense saves the app's own address `/api/card-receipts/files/<name>`, never a CDN link.
  `GET /files/:name` (`src/routes/cardReceipts.ts`) streams it only to who may see the expense — the holder, View all,
  View branch over the holder, or an approver of that holder (or the over-$150 second step) — and before it is on an
  expense only to its uploader; everyone else gets 404. A save only takes a private file the person uploaded.
  `/scan` reads a private file itself (bytes, uploader only). The aws-infra files stack answers 403 for everything
  under `private/` (`PRIVATE_BLOCK_FUNCTION`; **needs `cdk deploy` of the files stack**, order doesn't matter). The
  Excel's Receipt link is the site address (opens only when signed in). Only S3 can keep a private file (Cloudinary /
  disk stay public); receipts saved before 2026-11-20 are still public links until
  `scripts/card-receipts-private.ts` moves them (2026-12-09, Render shell: dry run → `--copy` → check → `--delete-public <run>`
  → `--apply`; `--undo <run>` until then; rules `src/db/cardReceipts/privateFiles.ts` + `src/services/receiptPrivateCopy.ts`, tested;
  backups in `cloudinary_to_s3_backups`, collection `card_expenses`; no history line, `updatedAt` kept; disk / foreign links are
  listed, never fetched). **Run on live 2026-12-09** (run `private-202612091727-a7bf`: 3 old public files moved and their public copies deleted). **Not done:** the Cardholder filter, not the dashboard's People field, narrows the list.
- **Hardening of 2026-11-24 (review S5–S8, on `fix/card-receipts-hardening`):** a PDF sent to `/attachments` must start
  with `%PDF-` (`src/utils/receiptPdf.ts`); **setting up a card from the Statements tab** (`POST /statements/cards`, or card
  picks in a preview / import) needs **Manage cards**, not just the Amex check; `/api/card-receipts` parses JSON up to
  **15 MB** (server.ts, before the global 200 MB parser); the upload and AI-scan limits count in **Postgres**
  (`rate_limit_hits`, migration `0035`, `PostgresRateLimitStore`) so every Lambda instance shares them — if the database
  can't be reached the request passes (`passOnStoreError`). **Run `npm run pg:migrate -- --apply` on Render for `0035`.**
  A new limit that guards money uses that store, never the default in-memory one.
  **Limits raised 2026-11-24 (owner):** uploads 100 per 10 min, AI scan 40 per 10 min and 200 a day; files — a **photo** up to
  25 MB on the phone (`MAX_RECEIPT_PHOTO_BYTES`; the browser shrinks it to 2000px JPEG before sending, so the wire is small), a
  **PDF** up to 20 MB (`MAX_RECEIPT_PDF_BYTES`; sent as it is, never recompressed — a bigger scan should be a photo), JSON for
  `/api/card-receipts` up to 30 MB. **Receipt photos are saved as JPEG** (quality 85, mozjpeg, white behind any transparency —
  `format: 'jpeg'` on `processBase64Image`); visits and resources still save WebP; receipts stored earlier as WebP still open.
  Not built: HEIC conversion for Chrome / Firefox on a desktop (those can't open a HEIC photo; iPhones / Safari can) — add
  `heic2any` if staff hit it. On Lambda a request body is capped at about 6 MB, so uploads will need to go straight to S3.
- **Edit any, Void any, Delete** (2026-11-24, on `feat/receipt-edit-any`; owner's ask — Accounting fixes any receipt, admins delete):
  three switches on the Credit Card Receipts card, nobody holds them until an admin ticks them (Admins hold every key):
  `edit_any_card_receipt` — `PUT /expenses/:id` for anyone's receipt, approved ones too, never a voided one; a waiting or approved
  receipt **keeps its status and approvals** (`statusAfterAnyEdit`: a typo fix isn't approved again), a missing / draft / sent-back one
  follows the usual rule, the card choice is the holder's, history says "edited for <first name>"; an Amex-matched receipt still keeps
  Amex's date and total. `void_any_card_receipt` — `POST /expenses/:id/void` for anyone's, approved ones too, reason required; a charge
  on a bank statement still can't be voided. `delete_card_receipts` — `DELETE /expenses/:id` with a reason of 5+ characters
  (`deleteReasonProblem`): the whole record is saved first to `card_expense_deletions` (Postgres, migration `0034`; MongoDB's
  `cardexpensedeletions`) with who and why, then removed with its history; a bank-statement charge's row can't be deleted. The
  drawer's ⋯ shows Void receipt / Delete receipt… by these switches. **Run `npm run pg:migrate -- --apply` on Render for `0034`.**
  **Edit receipt is in the opened receipt's ⋯ too** (2026-11-26) when Approve / Answer is the main button, so an approver with Edit any can fix a category or fee before approving; with nothing to approve Edit stays the main button.
  Void and Delete are also in each desktop row's ⋯ (a last column in `ExpenseList`, the shared `RowMenu`) and, for **ticked**
  receipts, in the header ⋯ under Export… ("Void 3 selected…" / "Delete 3 selected…", `BulkReasonForm`: one reason, each goes through
  the single route, a refused one is listed and the rest still go). Phone cards have no row ⋯ — a tap opens the receipt, whose ⋯ has them.
  Not built: reading a deleted receipt back in the app (an admin reads the table), restoring one.
- **No receipt needed** (2026-12-11, on `feat/lambda-api-hardening`, owner's ask: Accounting marks recurring / automatic charges and **nobody else sees
  the option**). Rules `src/utils/noReceipt.ts` (tested), who may `canMarkNoReceipt` in `receiptApproval.ts`. Switch `mark_no_receipt`
  (Users & Roles → Credit Card Receipts → Receipts; Admins hold it, nobody else until ticked); the server checks it on every route and
  sends `actions.markNoReceipt` / `unmarkNoReceipt` per viewer, which is all the screens read. **It is Accounting's decision, not the
  cardholder's excuse** (that is a lost receipt, which makes the approver comment). `POST /expenses/:id/no-receipt` takes a **reason** from
  the list, its **detail** when the reason asks, and the **category** fields the receipt would have asked for (the same pickers as the details
  form; a category that asks for a customer is one receipt at a time). It works on Missing / Draft / Sent back, and on Waiting with nothing
  attached; never on an approved or voided one, one with a file or lost reason, a bank-statement row or the cardholder's own (nor the person
  who added it, unless Accounting / Admin). It sets status **Waiting**, stores `card_expenses.no_receipt` (`{ reason, label, detail, by, byName,
  at }`), clears earlier approvals and writes a history line. **Approval is the ordinary one: the person who marked it may give the Accounting
  approval too** (owner's answer; the $150+ second approval still applies). `POST /expenses/:id/no-receipt/undo` ("Require a receipt again")
  works until anyone approves; a charge the statement made goes back to Missing, anything else to a draft. A file or lost reason added later
  by an edit clears the mark. A marked row is **not a charge placeholder** (`isChargePlaceholder`, `placeholderSql` in `db/cardStatements`), so an upload
  or a statement re-check never replaces it. **No automatic rules** ("always for this merchant" was declined: nobody knows how cardholders
  use these charges yet). **The reasons are an editable list** — `no_receipt_reasons` (Postgres only, `src/db/noReceiptReasons/`, seeded once with
  Recurring subscription / Auto-pay / bank draft / Bank or card fee / Other), managed in Admin → Receipt Categories → **No-receipt reasons**
  with the categories' add / edit / reorder switches; never deleted, only hidden, because a mark keeps the reason's name and label with it.
  Screens: a fourth row in the **Upload receipt** window (`AddReceiptChoice` `onNoReceipt`), ⋯ items in the opened receipt and on each row,
  **Mark N as no receipt needed…** for ticked rows (`NoReceiptForm`, one reason and category for all), a "No receipt · reason" tag on the list and
  phone rows, and a card in the opened receipt saying who marked it and why. The Excel gets **No receipt reason** and **Marked no receipt by**
  as its last columns and Receipt says "Not needed". **Not browser-checked.** **Run `npm run pg:migrate -- --apply` on Render for the new
  migration** (`drizzle/0050_no_receipt.sql`; main's `0049_receipt_audits` comes first, and this branch's snapshot `0050_snapshot.json` still chains from `0048`, so regenerate it with `npx drizzle-kit generate` if drizzle-kit complains after the merge) — every expense
  read fails without the `no_receipt` column.
- **Add several receipts** (2026-11-24, owner's ask — to clear a pile of pending receipts at once; design: claude.ai artifact
  **Add several receipts**, https://claude.ai/artifact/S2vxNjAb6abdokf1qRtDqJ — made after the build, so change one with the other): Add receipt →
  **Add several**, only with the switch `add_several_card_receipts` **and** `add_receipts_for_others` (Users & Roles →
  Credit Card Receipts → Receipts; admins hold it, Accounting is ticked by an admin). One **cardholder and one card per
  batch** (locked once files are in; people with two cards pick one), up to 25 files (`src/utils/receiptBatch.ts`, tested).
  Each file uploads and is read as it's picked; each row has its own category / customer / note; **Save all** sends one
  ordinary `POST /expenses` per row with the row's own id (a retry can't double it, the Amex check still matches each to
  its charge and clears its Missing row), complete rows go to approval, incomplete ones are kept as **drafts** (owner's
  call), a row that looks like a repeat waits for its own Save anyway. A save carries `batch: {n, of}`: the server
  needs both switches for it and the history says "added in a batch (3 of 5)". The one-person rule is the screen's (the
  server can't see across requests). Screen `src/features/cardReceipts/bulk/` (`useReceiptBatch`, `BulkReceiptsForm`).
  **"Looks already saved" → Update the saved one** (2026-11-25, owner; also in the single Add receipt form): the 409 `repeat` now carries
  the saved receipt's `id`, `status`, `canMerge` and `clearsApprovals` (`repeatInfoOf`), and `POST /expenses/:id/merge` (same body as an add)
  gives the saved receipt the new **photo, total and category** (`mergeIntoSaved`, tested) while it **keeps the merchant** the bank's report gave it,
  its day, note and card; a subtotal / tax / tip read from the new photo come with it, a note only fills a blank one, and the old photo is replaced.
  It is an ordinary edit (`editExpense`, history "updated from a new upload"): the holder can no longer update one anyone has approved (2026-11-26), Edit any
  keeps them. **An approved or voided receipt is refused for everyone** (`mergeableRepeat`, owner: no updating approved ones), and the button shows
  only to someone who may edit that receipt (so Accounting adding for others needs Edit any to update a waiting one). Save anyway still adds a second one.
- **Custom date range** (2026-11-24; moved 2026-11-25): the Expenses period is one **Period** field at the top of the Filters panel
  (`components/PeriodField.tsx`, owner: "move this to filter icon, match it with the dashboard custom filter", then "show custom button
  inside the dropdown so that we don't consume a lot of space" — no Month | Custom toggle). The field is the shared month calendar (the
  picked month checked, nothing after this month) with a **Custom range…** button in its footer (`extra` on `MonthPicker` /
  `CalendarPanel`, a shared-component addition used only here); that **replaces the field** with From / To (shared `DatePicker`, at most a
  year, both ends included; the month field is not shown beside them, owner 2026-11-25) which change nothing until **Apply**, like the
  dashboard's. "Pick a month" in the label row goes back to months. A month other than this one, or a range, counts as a filter (gold dot, the count) and Clear all
  goes back to this month. The tab row keeps no period on Expenses; Statements still has its ‹ month › there.
  A shared month calendar's `min` / `max` are **days**, never `YYYY-MM` (a month string crashes the panel). The server
  answers `GET /expenses?scope=…&from=&to=` (rules `rangeProblem` / `inRange` / `rangeLabel` in `src/utils/cardReceipts.ts`;
  filter kind `range` in `src/db/cardReceipts`, Mongo and Postgres, parity-tested) with the same people rules as a month.
  Waiting for me, To do, Statements and Export… are unchanged (Export still asks for a month or all months).
- **Not built yet** (owner's plan, in this order): the weekly **Amex
  PDF** check (a line with no upload → `missing` "Missing receipt"; needs a
  sample statement), the daily reminder email, closing a month.
  The `missing` status and `approvesCardReceiptsOf` already exist for them.
- **Export… (2026-11-23, claude.ai artifact **Card Receipts Export Pop-up**, https://claude.ai/artifact/Kwi3UnW7tYAb7j56F6295p):**
  the ⋯ menu has one item that opens `components/ExportDialog.tsx` — **Card** (Amex and Encore / Amex / Encore, starts on the
  Filters panel's Card), **Months** (This month / All months; hidden without Export all) and **Format** (Excel / PDF). Rules in
  `src/utils/cardReceiptsExport.ts` (tested): This month needs Export, All months needs Export all, and **a PDF is one month
  only** (PDF and All months grey each other out). "This month" is the month's receipts for the bank, ignoring the other
  filters (the old "Export this view" is gone, my call — owner unanswered). The PDF (`src/utils/cardReceiptsPdf.ts`, pdf-lib in
  the browser, same rows as the Excel minus the link / approver / notes columns, 2,000-line cap, total of the whole month) is
  written by `exportFiles.ts`. Never opened in a real PDF reader yet.

**The phone's receipt list (2026-11-26, on `feat/receipts-phone-design`; claude.ai artifact **Card Receipts — Expenses, Waiting,
Statements**, https://claude.ai/artifact/6Kt9iNsjhiqfCGiWnf4ihe — boards "Phone 390 · proposed" and **variant B**; the owner's comments on it
set every rule here).** Under 640px (`useIsPhone`) only; desktop and tablet are unchanged. The header is the Customers phone look: title +
gold count + a square ⋯ (`.ccr-more-sq`), the search on its own row (`.ccr-psearch`), underlined tabs that scroll sideways, then a labelled
**Filters** button with the period beside it (`.ccr-fbar`; the shared `LocationFilter` is restyled by CSS scoped to `.ccr`, its markup is
untouched — the "Filters" word is a `::after`). The Statements month is its own row under the tabs and its Upload sits beside the title.
Receipts are **under a heading per day with that day's total** (`groupByDay` / `dayHeading` in `phoneList.ts`, tested; "Today ·" and
"Yesterday ·" on the branch's clock), each row (`components/PhoneRows.tsx`, Statements' lines too) **cardholder + card ID, merchant, category
on the left; amount, the status as coloured words and what's still owed on the right**, no avatar and **no Select button**: **press and hold a
row (450 ms) starts selecting** with that row ticked (`ListSelection.onStart`), then a tap ticks. The missing-receipt banner and To do grid
are one **Needs you** card with Upload receipt / Finish it per row (`components/NeedsYou.tsx`); there is no month summary. **In Waiting for
me a row has Send back / Approve buttons:** Approve approves in one tap only when nothing more is asked for — `approveButton` in
`phoneList.ts` runs the drawer's own `approveProblem` with an empty comment, so a lost receipt ("Approve with comment"), an Admin's own
receipt with no category ("Review") and a question to answer ("Answer") open the receipt instead; $150+ says "Approve · 1 of 2" or "Final
approval". Send back opens a short comment form (`SendBackForm`), a question the viewer asked has Withdraw question. Statements, phone: the
last upload is a card with "N receipts missing · Show them" (sets Status to Missing) and the uploads are behind one row (`<details>`).
**Not changed:** the Filters panel itself (the canvas drew a chip sheet; the existing panel is kept), the round camera button (the canvas drew
a rounded square), Cards tab on a phone. Checked in Chromium at 390px in dark and light with a stubbed API; **never on a real iPhone** —
check press-and-hold (it also blocks the iOS callout and text selection on rows), the sideways tabs and the Approve buttons there.

**Phone Filters (2026-12-09, on `feat/ccr-phone-filters`; claude.ai artifact **Credit Card Receipts — Final Designs**, the phone Filters boards; the owner's canvas comments set every rule).**
Under 640px the title reads **CC Receipts** and Filters is a **round 44px icon beside the round ⋯** in the header on Expenses, Waiting for me and
Statements (beside Upload there) — no Filters row under the tabs; the period / "$ waiting" stays as a quiet line (`.ccr-fbar`). It opens as a **bottom
sheet** over a dimmed, locked page (`LocationFilter`'s opt-in `phoneSheet` prop: `.lf-pop--sheet`, `lf-scrim`, `lockPage`; every other screen's
filter is unchanged and still a floating panel): handle, Filters + count badge, red ✕, the fields scrolling, a pinned **Clear all** / **Show N receipts**.
Statements' sheet holds Bank (segmented, Clear all leaves it), Status and Cardholder; the old dropdown row is desktop only. Status / Statement / Category /
Cardholder open their own list as a second sheet (`keepInForm`'s fallback). Checked in Chromium at Pixel 7 (light, stubbed API); **not in dark, not on a
real iPhone, and the sheet's handle doesn't drag** (✕, the dimmed page and Show N close it). Desktop and tablet are unchanged.

**Cards tab, in the Customers look** (2026-11-25, owner; claude.ai artifact **Cards tab redesign canvas**,
https://claude.ai/artifact/T24JF9juv4RC2q4pwXELPZ): one entry per person with their Amex / Encore cards listed inside it, **sorted by
location A–Z, then name A–Z, people with no holder last** (`src/features/cardReceipts/cardsView.ts`, tested). The page header holds
"Company cards · N active", the "N not assigned yet" shortcut, search, the round **Filters** button (Bank, Status — opens on Active —
and Location) and Add card (`CardsPanel` portals them into the header's `ccr-tools` slot on a computer); shared `Pagination` pages by
person. **The automatic-reminders switch moved off this tab into Users & Roles → Roles → Credit Card Receipts → Reminders**
(`AutoRemindersSwitch`, exported from the module's index; one setting for everyone). **Only the Accounting and Admin roles show it and only an Accounting or Admin login can read or change it** (owner, 2026-11-25: `isAccountingSide` on the role, in the Roles card's `PagePermissionDialog` and in `GET / PUT /auto-reminders`; it used to be any login with Manage cards).
**Not built from the canvas:** swipe actions and the tap-a-row details sheet on a phone, "Replace card…" and "Change cardholder"
(the cards API has no such operations; a replaced card still goes through Statements' set-up), and a dark-mode check.

**The Amex check** (2026-11-20, on `feat/amex-check`; owner's answers that day — it replaces the
weekly PDF plan): Credit Card Receipts → **Statements** tab (switch `check_amex_statements`,
"Amex check" on the Users & Roles card; admin gets it with the other Accounting keys). Accounting
uploads Amex's activity export (.xlsx, sheet "Transaction Details"); rules
`src/utils/amexStatement.ts` (tested), read in the parse worker (`amex-activity`), API
`src/routes/cardReceiptStatements.ts` at `/api/card-receipts/statements` (tested on PGlite, with
the receipts router), data `src/db/cardStatements/`, tables `card_statement_lines` (id = Amex's
**Reference**, so a re-upload or overlapping week adds nothing) and `card_statement_imports`,
migration `0023_card_statements` — **Postgres only** (the area was cut over and locked 2026-11-14).
A charge's card is its **last 5 digits** (Amex's Account #), never the name; a match is the **same
card, exact amount, at most 3 days apart** (`MATCH_DAYS`; was 2 until 2026-12-16, owner's call), automatic (the cardholder enters the total with the
tip — no hand-linking). **Credits / payments / refunds and interest / fees need no receipt**
(`kindOf`); freight and subscriptions do. A charge with no upload becomes a real `missing`
expense for its holder (Amex's day, merchant, amount), which they finish like a draft; only charges
from the bank's start (`MISSING_FROM_BY_BANK` / `missingFromFor`: **Amex 2026-10-26, Encore 2026-10-14**, owner, 2026-11-25; Amex was 2026-11-01) do — earlier ones are listed and matched only. A receipt saved
later claims its charge and voids that Missing row (`afterReceiptSaved` in `POST /expenses`, which
no longer calls a Missing row a repeat); a **receipt** that answers a charge can't be voided or deleted. **A Missing receipt row can be (2026-11-25, owner)**:
Void any receipt voids it and Delete receipts deletes it (never the holder's own void rule), from the row's ⋯, the opened receipt's ⋯ or the ticked rows.
The charge then reads **Removed** on Statements (`dismissed`, `isDismissed` in `amexStatement.ts`, tested) and the check makes **no new row**: a voided
row stays linked, a deleted one is recognised by its copy in `card_expense_deletions`; the check's own voids (`SYSTEM_VOID_REASONS`) are not removals.
An exact receipt uploaded later still answers the charge. Cards
Amex names that nobody set up are listed (only cards with a charge), picked in the upload or the
tab, and set up as `FIRS12345` in the same transaction as the check. Amex's "Receipt" `*` is
ignored (merchant e-receipts; staff don't use the Amex app). **A card may have no holder yet**
(2026-11-20, migration `0024`: `company_cards.user_id` nullable; owner's call so every card from the
card-holder sheet exists before each holder has a login): `scripts/card-holders-setup.ts <sheet>
[--unassigned] [--leave=ID,ID] [--apply]` (dry run by default; matches by email, never a mailbox shared
by several holders, then name) — the sheet itself stays out of the repo, it's public. Charges on such a
card link to it and show **Missing receipt** (owner, 2026-11-20: the card is enough to identify the charge; counted in the still-missing total); the openable Missing row is made only once Cards →
**Assign to a person** gives it a holder, which re-runs the check (`afterCardSaved`). **A replaced card** (lost / reissued: new digits, same Card Member name; owner 2026-11-20): Set up card / the upload's picks accept a person who already has a card; the old card is deactivated (history kept) only when the screen confirmed it (`replace: true`), the login manages company cards (`manage_company_cards`: accounting / admin) and Amex's name on the new digits is that person's — else the usual "deactivate it under Cards first" refusal. Not built: the daily reminder email.
**Told when a statement makes them a Missing receipt** (2026-11-26, owner): a real upload (never a preview) returns the Missing rows its check just made (`newlyMissing`, kept out of the answer), and after answering the route calls `notifyNewMissingReceipts` (`src/services/statementNotice.ts`, tested): one email and one push per active holder listing their charges (`statementNoticeWords`). **Only while the automatic-reminders switch (`cardReceiptAutoReminders`) is on** — the same one as the 48 / 72 h reminders, off by default, so nothing goes out until it's turned on. Never throws; an upload never fails because of it. Not tried with real mail or a real phone.

**To do and near matches** (2026-11-24, on `fix/card-receipts-todo-match`; review B1–B3): a cardholder's **To do** is
every month's own Missing receipt / Draft / Sent back (`GET /expenses?scope=todo`, `TODO_STATUSES`), shown above the list on every
screen size — a charge from last month found by this month's statement used to sit only in last month. The automatic match stays
**exact** (owner's rule), but a Missing receipt row offers its holder their own receipts **close** to the charge (`isNearMatch` in
`amexStatement.ts`: a week either side, within $5 or 10%; `GET /expenses/:id/near-receipts`) and **"This is my receipt"**
(`POST /expenses/:id/use-receipt`, `matchReceiptToCharge` in `db/cardStatements`, under the check's lock) links the charge to it: the
receipt takes the bank's day, total and card (what a matched receipt keeps), a changed total takes back its approvals, and the
Missing row is voided. Holder only; never automatic. A PUT that corrects the day or total looks for the charge again (3fdf09b9), and
the screen drops the Missing row it replaced.

**Refunds, previews and replacements** (2026-11-24; review B7–B9): a refund pairs with its charge (`pairRefunds`: same bank and card,
the exact amount back, up to 30 days after, never a card payment) and that charge reads **Refunded** — no receipt is asked for. Since
2026-11-25 it is no longer voided: see "Statement rows" below. Nothing is stored: the pairing is worked out each check and each view. A **preview**
takes no global lock (it rolls back anyway) and gives up after 2 s on a row a real upload is writing (409 "try again"); only a real
upload takes `card_statement_check`. An upload sends `replace` only for the cards the person confirmed in the dialog.
Not done: a refunded charge on a card nobody holds yet still counts in "still missing".

**Statement rows: refunds, fees and refunded charges are expenses too** (2026-11-25, owner: the bank report is final, so what accounting
downloads at month end must have the same rows and totals as it, for both Amex and Encore). Besides a charge's receipt or Missing row, the
check (`src/db/cardStatements/index.ts`, rules `src/utils/statementRows.ts`, tested) makes a row for the card's holder for: a **refund**
(a credit that isn't a card payment — saved **negative**), a **fee** (interest, annual, card delivery, foreign transaction — positive) and a
**refunded charge** (a charge a later credit returned; it used to lose its Missing row, now its row becomes this one, so the charge and
its refund net to zero as in the report). **Card payments** (`isPaymentLine`: "AUTO PAYMENT DEDUCTION", "ONLINE PAYMENT - THANK YOU") get
no row. Each is **Waiting for Accounting** (owner's pick), no receipt asked, no reminder, no second approval at any amount
(`secondNeeded` ignores a `statementKind`). **Every receipt needs a category to be approved, these rows too** (owner, 2026-12-11: `approveProblem` → `CATEGORY_BEFORE_APPROVING`, also on the Answer & approve route; a statement row needs nothing else); Accounting / an Admin picks it in the opened receipt's details form (`canFillDetails` now covers any statement row, not only an Admin's own). They sit in `card_expenses.statement_kind`
(`'' | refund | fee | refunded_charge`, migration 0038; cardDocs / cardsSuppliersRows carry it, expenseView sends it), show a Refund / Fee /
Refunded charge tag in the Expenses list, and the Excel has an **Entry type** column. A statement row never answers a charge as a receipt
(the check's candidates require `statement_kind = ''`). A row a person voided or deleted isn't made again (`isDismissed`); a card with no
holder waits; days before the bank's start day get none. `check` returns `statementRows` beside `created`. **The Missing-row start day is
per bank**: Amex 2026-10-26, Encore **2026-10-13** (`MISSING_FROM_BY_BANK`; Encore was 2026-10-14 for a few hours the same day).
`scripts/card-statement-rows.ts` (dry run, then `--apply`) runs the same check for both banks to make the rows for lines already loaded;
read-only helpers: `card-statement-reconcile.ts` (lines vs expenses per day / card), `card-receipt-counts.ts`, `card-expense-duplicates.ts`,
and `amex-before-remove.ts` (removed the Amex report before 2026-10-26 and the Oct'26 backfill, 2026-11-25). A refund row's category and note are filled
in through the same details form (2026-11-30: `PUT /expenses/:id/details` checks the total's size, since the validator only takes a
positive amount and the route never writes it; tested). Not built: a statement-row figure in the upload preview. **Run `npm run pg:migrate -- --apply` on Render
for 0038.**

**Review fixes of 2026-11-30 (on `fix/card-receipts-review`, from an outside review of this module; tests beside each):**
the holder's void follows the edit rule (`holderMayEdit`: once anyone has approved it, even Accounting's first approval, only Void any
can); **edit and void send the version the screen opened** (`expectedUpdatedAt` — the edit form sends `open.expense.updatedAt`, and the
server answers 409 `changed` if it moved; a call without one, the merge route's own body, keeps the server's own read); the edit's
write passes `keepsMatch`, so under the row lock a day or total change is refused once a statement line answers the receipt (Postgres);
`claimUpload` reads the receipt again under its row lock and matches on what it is now; approving checks the category's customer / note
again (`incompleteNow`, never the type, which a category change clears on purpose) and deleting a category into one that asks for more
hides it if a **waiting** receipt would fail (`finishedInCategory`: waiting + approved, was approved only); a private receipt file can't
go onto a second cardholder's receipt and opens for whoever may see **any** receipt holding it (`expensesByReceipt`); Add for others
alone may upload and scan; the exports read up to `EXPENSE_EXPORT_CAP` and **refuse to write a file that was cut short** rather than
saying so after; a reminder push counts only when `sendPushToUsers` answers `sent > 0`; Statements ignores a late answer for another month.

**Export and public links** (2026-11-24; review S2 / S3): both exports read `GET /expenses/export` — `?month=` needs Export (or
Export all), no month needs Export all; the same people rules as the list apply and each export is logged (who, scope, count). The
screen no longer builds a month's file from the list it already holds. A **public** receipt link (an old one, or a store that can't
keep it private) is refused when another person's expense already holds it (`receiptLinkProblem`).

**The Encore check** (2026-11-21, on `feat/encore-statements`; owner's answers that day: Encore cards are **additional**
to Amex, a person may hold one of each, and some holders are new): Statements → **Upload statement** has a **Bank** choice
(Amex | Encore). Encore's export is one sheet, one row per transaction (`src/utils/encoreStatement.ts`, tested; worker kind
`encore-activity`): the card is only **…last 4** (`448462******3992`), the holder's name is a column, the day is **Occurred**
(same `MATCH_DAYS` / exact-amount match), Debit/Credit `C` rows are credits, and its **Reference Number is not unique** (a fee
shares its charge's, the annual fee and the auto payment have none), so a line's key is `ENC-<reference>-<last4>-<cents>`,
or `ENC-h-<hash of day, merchant, card, amount>` with no reference. The auto payment has no card and is stored with no
digits. Everything else is shared with Amex through `issuer` (`amex` | `encore`) on `card_statement_lines` /
`card_statement_imports` / `company_cards` (migration `0028`): `cardForDigits(cards, digits, issuer)` (an Encore line only
fits an Encore card; an Amex line never does), `unknownCards` per bank, card IDs like `PATH3992` (4 letters + 4 digits).
**One active card per person per bank** (`company_cards_active_user_issuer_key`; `activeCardClash` takes the issuer).
**Until 2026-11-24 a charge matched a receipt of the same holder on either bank** (and moved the receipt to that card); that is
**gone — see "One bank at a time" below.** A new receipt is saved on the card the person picks (the first card, Amex, by default).
New tables/columns reach RDS with `npm run pg:migrate -- --apply` on Render.

**One bank at a time** (2026-11-24, owner: "if the transactions are with Encore don't run that check — match with that report
only"): `check(tx, by, missingFrom, bank)` in `src/db/cardStatements/index.ts` looks only at the **uploaded bank's** charges
(`importStatement` passes its issuer; `recheck` after a card is set up or changed passes that card's bank; `afterCardSaved(by,
issuer)`), and a charge matches a receipt of the same holder **at the same bank** (`holderOf` is `userId:issuer`, so a card
replaced at that bank still matches and its receipts move to the new card). `claimUpload` (a receipt saved) looks at the holder's
cards at the receipt's own bank only. So an Encore upload never reads, matches or makes anything at Amex, and an Amex receipt is
never matched to an Encore charge by the check. The one way across is a **person's click**: a Missing receipt row's near
receipts (`openReceiptsNear`, any of the holder's cards) and "This is my receipt" move it to the charge's card. Tests:
`cardReceiptStatementsBanks.test.ts` (fails on the old check).

**Statements are kept apart by bank** (2026-11-23, on `feat/receipt-categories-list`; claude.ai artifact **Statements by bank**,
https://claude.ai/artifact/XVMYJJRpHrrxSfTQ2Ey2pD; the owner's calls on it): the Statements tab has an **Amex | Encore** switch (remembered
on the device, default Amex, **no "All" tab** — my default, owner unanswered) and everything under it — tiles, lines, last upload, the
still-missing count (`missingByBank` from `statementView`, uploads carry `issuer`), the uploads log — is that bank's alone; Upload statement
opens on the chosen bank. **Cards not set up moved to the Cards tab** (`statements/UnknownCards.tsx`, both banks, each with its badge,
needs the Amex-check switch); Statements keeps a one-line "2 Encore cards not set up · Set up in Cards" notice and an orange dot on the
tab. A login with the Amex check but **no Cards tab** (`canCards` false) still gets the box on Statements, so nobody is stranded.

**The whole page in the Customers tab's look; Statements rows have NO colour since 2026-11-24 (owner: every row there is a statement line, so green / fade says nothing — the Status column is the only signal; the green below is Expenses' only)** (2026-11-24, on `feat/ccr-customers-look`; claude.ai
artifact **Statement row colours**, https://claude.ai/artifact/GSbdExUZTArcH7EgsDWQjP, board C — the owner's comments on it set every
rule here). Every tab uses the Customers spacing (`CustomerList.css`): the title 22px / 750 with a gold count (`.ccr-hcount`), 44px tabs
with icons and Customers' count pill, a 42px table header and 60px rows (`.ccr-table th/td`), a 44px checkbox and 48px ⋯ column, 12px
between sections. **Add receipt is the round gold camera button, bottom right, on every screen size** (a gold header button was tried on a computer
2026-11-24 and taken back the same day, owner: the icon is what they want). **Statements:** the bank is a **Bank** dropdown (Amex / Encore, still one at a time, remembered), beside
**Status** and **Cardholder** dropdowns on the tab row after the month (`statements/FilterMenu.tsx`, the Customers `.cl-dd` look; the
panel portals them into the page's `ccr-tab-tools` and its search + **Upload statement** into the header's `ccr-tools`, so nothing floats
outside the page); the tiles are gone. Columns (owner's order): **Date · Cardholder & card** (initial avatar, name, branch pill in the
Customers location-badge colours, card ID) **· Merchant** (bank's line bold, city under) **· Category · Amount · Status**. A **matched**
line's row is **green**; one waiting for its receipt has **no colour** (red removed 2026-11-24, owner: "only green"); lines needing no
receipt fade. **Status** is the Customers dot + word with a grey line under it, worked out on the server by `src/utils/statementStage.ts`
(tested) and sent as each line's `stage` (with the holder's `branch`) from `linesWhere`: a matched line's approval stage from
`receiptApproval.ts` — Waiting for Accounting / for Manager or Admin / for Admin / for both ("$150+ · needs both"), Asked …, Sent back,
Draft, Approved (last approver · day) — else "No receipt · N days", "Waiting for Accounting" (an Admin charge), Card not set up, etc.
Not built: checkboxes / bulk actions and a row ⋯ on Statements (reminder emails stay off until the owner says). Phone: one list box
with dividers, the same row colours.

**Expenses / Waiting for me follow it** (2026-11-24, same branch, owner: "build it to match"): the status tiles are gone, and
**every filter is in the one round Filters button in the header, on every screen size** (owner, 2026-11-24, taking back the same day's
tab-row dropdowns): **Queue** (approvers, Waiting for me), **Card**, then **People** (the shared
`PeopleField`, the dashboard's — branch headings with All / None, "Me", "My team"; labelled Cardholder; second so its list has room below it), **Status**, **Statement** and **Category**, each choice with its count
given the others, Clear all in the panel, a gold dot / count when one narrows the list. The tab row holds only the Month / Custom
period. What the tiles held — each status's money and the month's total — sits in the pager's bar (`.ccr-pg-totals`). Statements still has its Bank / Status /
Cardholder dropdowns on the tab row (`components/FilterMenu.tsx`). Rows: Cardholder & card (avatar, branch pill), Status as the dot + word with the approvals / what's
owed under it (`ExpenseStatus`), a Missing receipt row is green like any row on the report (its red dot in Status stays). Dropped
`StatusTiles.tsx`. An empty list with a filter on says "Nothing matches", never "No receipts for <month>".

**Expenses say whether a bank statement line answers them** (2026-11-24, owner: "show if they are matched with the Amex report or not in
expenses as well"). The server adds `onStatement` to every expense it sends (`viewsOf` in `routes/cardReceipts.ts`, from
`linkedExpenseIds` in `db/cardStatements`, through `statementMatches` in its hooks): **true** when a statement line points at the expense
(an upload matched to its charge, or the Missing receipt row made for it), **false** when none does and the expense is on an Amex / Encore
card dated on or after its bank's start (`missingFromFor`: Amex 2026-10-26, Encore 2026-10-14; the same start as the check), **null** otherwise (earlier days, another bank, or
Credit Card Receipts still on MongoDB / the lookup failed — nothing is claimed). The row's background says it (`rowTone` in
`ExpenseList.tsx`): **green** on the statement — a Missing receipt row too, since it is made from a report line (owner, 2026-11-24: green is the only row colour; "missing receipt also, if matched with the report, has the green background") — and **plain for everything
else** (a receipt not on a report yet, or not known) — not matched (owner, same day:
"which are not matched don't keep any color", so the amber and its tag were removed) or not known; a hover `title` says what green means.
A **Statement** dropdown (All / Matched / Not matched, with counts; a field in the phone's Filters panel too) filters them
(`ReceiptFilters.statement`, `statementState`): **Matched is exactly the green rows; Not matched is everything else** (owner: "everything
apart from what matched with reports") — a receipt no statement line answers, and one from before the check began or on another kind of card
(a Missing receipt row is Matched: it is made from a report line). The MongoDB / Postgres parity test leaves `onStatement` out (Postgres-only data).
**The receipt says so itself** (2026-11-29, on `feat/receipt-statement-link`; claude.ai artifact **Receipt statement link**,
https://claude.ai/artifact/B1HKrotnkcYpmsCCg94oTM): a receipt saved before its statement used to be linked only on the statement
line, so its Activity never said so (a Missing receipt row did: "Missing receipt: Amex charge …"). Now every new match — an
upload's `check()` or a receipt saved after the statement (`claimUpload`) — adds one history line, action `matched`,
"Matched to Amex charge R (statement day 11-26-2026) from the statement upload" / "… on the statement"
(`statementMatchWords`, `noteStatementMatch` in `src/db/cardStatements/index.ts`; **`updatedAt` is not moved**, like a reminder's).
**Activity only** (owner, 2026-11-30): the drawer has no Statement row and no link to the Statements tab, and the API sends no
statement details; the row's colour is the only other sign. Receipts matched before this have no line until
`scripts/card-statement-match-notes.ts` (dry run, then `--apply`; `src/db/cardStatements/matchNotes.ts`, tested) writes it: for a
receipt a line answers whose history never mentions that line's reference, dated the later of its creation and the line's first
upload, by "<bank> check", placed in time order, `updatedAt` untouched, safe to run twice. **Not run on live yet.**
The drawer's fixed "<cardholder> added the receipt" Activity line now shows only for a record whose history has no `added` entry
(every expense has one: a person's upload, or the statement check's "Missing receipt: … charge …" under the uploader's name) —
it used to name the cardholder on rows the statement upload made, before they had done anything, and doubled every other first line.

**Statements go by statement month** (2026-12-11, on `feat/statement-month`; claude.ai artifact **Statements by statement month**,
https://claude.ai/artifact/M7JCgdnwUYq5UoS6bC9jvy; owner: accounting does the P&L by bank statement). **Only the Statements tab changed — Expenses
and every other tab still go by the receipt's own day.** Upload statement asks for a **Statement month** (the shared `MonthPicker`; what it starts as
and what happens to a line already on another month is the 2026-12-16 paragraph below); **every line of the file is stored on it**
(`card_statement_lines.statement_month`, `card_statement_imports.statement_month`, migration **0051**), whatever its own day, so the 50 lines Amex
dated Oct 26 – 29 in the November file are November's ("Before Oct 30" tag on the row / day heading). The
preview also shows what the file adds up to against **Amex's own "Transaction Summary" sheet** (`readBankSummary`, read in the parse worker;
Charges / Interest / Payments & credits; `matches` when money in and out agree; Encore's export has no summary), kept on the upload's `summary`
(`totals`, `bank`). The tab: "‹ November 2026 statement ›" with the period under it, a card with the uploads ("Uploaded Nov 28 by … · again Dec 11
(+4 new)"), **Matches Amex's summary**, and tiles Charges · Interest · Refunds & credits · Card payments · **For the P&L (expenses only)** = every line
but card payments (owner's option 1: both totals kept, card payments are rows marked Payment). **Download <month> statement** (needs Export or
Export all beside the Amex check; phone: in the ⋯) is `GET /api/card-receipts/statements/export?month=&bank=` → `writeStatementExcel`: sheet
Lines (Statement, the card log's columns, Entry type, Category, Status, … , Reference; two total rows) and sheet Summary. Every rule is
`src/utils/statementMonth.ts` (tested); data `statementView` / `statementExport` in `src/db/cardStatements/` (tested on PGlite,
`cardReceiptStatementsMonth.test.ts`). A line with no month yet is shown by its day until `scripts/card-statement-months.ts` (dry run, then
`--apply`; `src/db/cardStatements/statementMonths.ts`, tested) puts each on the month of the **last upload that held it**. **Run `npm run pg:migrate --
--apply` on Render for 0051 before this reaches `main`** (every statement read selects the column), then the script, and redeploy the Lambdas.
The 0050 snapshot was re-chained to 0049 on this branch so drizzle-kit could generate 0051. **Never opened in a real browser** (jsdom tests only):
check the upload's month field, the statement card at 390px, dark and light, and a downloaded file in Excel.
**The month is the person's pick, nothing more (2026-12-16, owner: "just upload the expenses to the month the user selected instead of making it too
complex"; it replaced a default taken from the file's last day, a move / keep question and an Encore cycle warning, all removed).** The Upload statement window's Statement month **starts empty** and Upload waits for it; one
quiet line under it says the days the file's lines are dated (`datesOf`, `.ccr-st-hint`). Picking a month doesn't read the file again. **Last upload wins**:
every line of the file is stored on the picked month, a line already on another month simply moves, and the answer / toast says how many ("3 lines were on
the October 2026 statement and moved to November 2026", `movedWords`, `moved` on the upload and in its `summary`) so a wrong-month upload is seen at once.
`POST /import` needs `statementMonth` (400 "Pick the statement month."); `POST /preview` needs none. The server still accepts and ignores an older cached
app's `elsewhere` / `byCycle`; there is no `month_conflict` answer any more.
**Encore's Statement Cycle** (2026-12-11; column "Statement Cycle", the statement's closing day, text or an Excel day number; read as `AmexLine.cycle`,
optional — an export without it reads as before; Amex's export has none) **is still read and saved** (`summary.cycles`, `cyclesOf` in `statementMonth.ts`) for the
Statements tab's badge and the month picker's period, never to choose a month: a file on the statement closing Dec 14 filed under November goes on November. **Not built / the risk:** nothing warns when the month picked isn't the
file's statement (an Encore file whose cycle closes Dec 14, filed under November, gets no hint beyond the dates line).
**Charge changed, please verify (2026-12-17, on `main` 6c8b5ab3, Render and every Lambda; owner: "while updating old expenses it needs to request the user to verify and get
their approval").** A bank file uploaded again can change a charge a receipt already answers. Before this, a changed amount, day or card let the link go in
silence and the charge got a new Missing row beside the old receipt. **Every rule is `src/utils/chargeChange.ts` (tested); never re-implement one.** In
`importStatement` (`src/db/cardStatements/index.ts`), for each line already matched: a **Missing receipt row** is still voided and remade (it only ever stood for
the charge as it was); a **real receipt** whose amount differs, or whose day is more than `MATCH_DAYS` away, **stays linked** and gets `card_expenses.charge_change`
(`{ reference, issuer, at, by, was, now }`, migration **`0053_charge_change`**, Postgres only; `was` is the charge when it was matched and never moves, `now` is the
newest upload's word) plus a history line ("… changed in a later upload: $45.00 on 12-03-2026 → $48.50 on 12-04-2026 — please verify"); the same file again writes nothing;
a later file that puts it back clears the flag; a charge that moves to **another card** lets the receipt go with a line saying why (`outcome: 'released'`). The upload's
answer carries `changed` (first 200) and `changedCount`; the preview lists them first ("N charges changed since the last upload…"). **Two decisions**, both under the check's
lock and on what the statement line says *now*: `POST /api/card-receipts/expenses/:id/charge-change/accept` (the receipt takes the bank's day and total and its card; a changed
**total** takes back every approval, so an Approved receipt waits for Accounting again, a day alone keeps them) and `…/release` ("This isn't that charge": the line is let go and the
check runs for that bank at once, so the charge is a Missing row for its holder again). Who: the cardholder with My receipts, or anyone with **Edit any receipt**
(`mayVerifyChange`; sent per viewer as `actions.verifyChange`); no new switch. A flagged receipt is on its holder's **To do** whatever its status (`scope=todo`,
`isTodo`), shows a "Charge changed" tag on its row, a banner with the two buttons at the top of the opened receipt, and "Charge changed · <first name> to verify" in the
Statements tab's Status column (`statementStage.ts`). **The notification** (`notifyChangedCharges`, one email + one push per holder, `changedChargesNoticeWords`) goes out
**only while the automatic-reminders switch is on**, the same one as every other reminder (off by default; owner's standing rule: no reminder emails until told).
Migration `0053` is applied on Render (every expense read selects its column). **Never opened in a real
browser or with real logins** (jsdom + PGlite tests only): check the banner at 390px and on a laptop, Accept on an Approved receipt, "This isn't that charge", and a real re-upload
where one amount changed. Not built: a preview of what accepting would clear, bulk accept, a flag for a change to the merchant or description alone, and a line that disappears
from a later file (nothing flags it).
**The uploads log follows the month** (2026-12-11, on `feat/statement-month-uploads`; owner: "when month is selected show that months uploads only"):
the table under the lines (a single row on a phone) lists the selected bank's uploads **on that statement month** (`monthImports` from the server, which
places an upload with no month by the month its period ends); heading "Amex uploads · November 2026 statement · 6". A **This statement | All months** switch
in its header shows the whole log (with a Statement column) and goes back to This statement whenever the month or bank changes. A month with no uploads says
so and offers Show all months — it never fills with other months' rows. An upload that added nothing (the same file again) stays listed, faded, with "No new
lines". A server that sends no `monthImports` shows everything with no switch. Frontend only. **Needs `feat/statement-month` (0051 + the Lambda) live first** or the month list is empty.
**Statements redesign: the ledger, the Expenses header and filters (2026-12-11, on `feat/statements-redesign`; claude.ai artifact **Statements by statement month**,
boards 7–11, 13, 15, 15a / 15b and 18, https://claude.ai/artifact/M7JCgdnwUYq5UoS6bC9jvy; the owner's comments set every rule).** The statement's figures are **option B,
the ledger** (`StatementLedger.tsx`, rules `ledgerOf` in `statementsView.ts`, tested): Charges, + Interest, **Total (= charges + interest, what the bank's summary
calls its total)**, then Refunds & credits and Card payments (muted, "Not in the P&L"). The old tiles and the "For the P&L" tile are gone. Beside it (above it under 760px, a
container query): "Last uploaded Dec 11 by <who>", the Matches / Doesn't match the bank's summary badge, a red "12 receipts missing · $987.65 ›" pill that turns Status to
Missing, and Download November statement (Export switches only). **On a phone** the card opens **folded** (Total, match, the missing pill, Show ledger); Show ledger opens the
rows, the upload line and Download, and the choice is remembered on the device (`ccr-statements-ledger`). The header is Expenses': search, the round Filters icon (Cardholder,
Status, Category; **Card** as a segmented control on a phone only) and ⋯, whose only item is **Upload statement** at every size; only the **Bank** dropdown stays on the tab row,
and under 1024px Bank and the month stepper go on a row of their own under the tabs (`.ccr-tabs.has-month`). A line dated before the statement's first day sits under **one
band** ("Dated before Oct 30 · billed on this statement", `bandIndex`) instead of a chip on every row. Not built from the canvas: a **Statement** filter (it would repeat
Status). **Checked in Chromium at 1440 / 1100 / 820 / 390, dark and light, with a stubbed API; never opened in the real app with real logins.** Frontend only.
**The missing pill counts the statement month on screen** (2026-12-11, on `fix/statements-missing-month`): `statementView` sends
`missingMonthByBank` (the Missing receipts and holder-less charges whose line is on that statement month, `inStatementMonth`) beside
`missingByBank` / `missingNow`, which stay the all-months totals (Expenses' banner and the tests read them). The ledger's red pill shows the
month's count and money; what is missing on other months is a quiet line under it ("+ N more on other statement months · $X",
`elsewhere`), shown only when it isn't zero. Before this the pill said 569 under a November statement, which was every month since the
bank's start day. "Show them" still sets Status to Missing for the month on screen. An older server sends no month figure and the pill falls back to the total.

**Encore's badge is its statement cycle, not a summary** (2026-12-12, on `feat/encore-cycle-badge`, owner's pick): Encore's export is one sheet of
transactions with no summary sheet and no totals (checked on a real file), so there is no bank figure to match and the ledger never says "Matches
Encore's summary". `cycleBadge` (`statementMonth.ts`, tested) reads `summary.cycles` that the upload already saved, for the statement month on
screen: "Encore statement closing Nov 16 · all 575 lines here" (green), or "560 of 575 lines here" (not green) when fewer lines are here than the file
put on that statement; a statement counts once across re-uploads (the largest file's count). It checks that the lines are all here, never their
dollars. An Encore upload from before 2026-12-11 saved no cycles, so it shows no badge until the file is uploaded again; Amex has none (its badge is
the Transaction Summary one). If Encore ever offers a summary or statement file, read it into `summary.bank` and the existing check takes over.
**The Amex badge opens its figures, and names adjustments the bank's total leaves out** (2026-12-16): clicking "Doesn't match Amex's summary" shows
Charges / Interest / Charges + interest / Payments & credits as lines, Amex and difference, plus which upload the summary came from
(`summaryBreakdown`, `StatementLedger.tsx`). On the Dec 2026 Amex statement the only gap was −$11.26 = the −$1.26 "ADJ PURCHASE FIN CHG" and the −$10.00
"AMEX Wireless Credit": Amex's Payments & Credits total left them out although its file lists them. `explainByAdjustments` (`statementMonth.ts`,
`ADJUSTMENT_PATTERN`) shows an amber "Matches Amex's summary, less $11.26 of adjustments" with those lines named when Charges + interest agree and exactly
ONE group of adjustment credits adds up to the gap; anything else stays a red mismatch. My inference from one statement, not confirmed against
Amex's file. `scripts/statement-credits.ts YYYY-MM [amex]` (read-only, Render shell) lists a month's credits with the uploads that held them.


## Statement month in Period, and the tie-out strip (2026-12-11, on `feat/statement-month-filter`)

Design and the owner's calls: claude.ai artifact **Statement month filter — Expenses, Waiting for me, Statements**
(https://claude.ai/artifact/2K4zqBnU2PWBmvumg9uXqR). Accounting closes a month against the bank's statement, so Expenses and Waiting
for me can show **only the receipts one bank's statement answers**, whatever their own day (Amex's Oct 30 – Nov 27 statement is
"November"; the Oct 27 receipt on it is in). **One bank at a time** (owner). It lives **inside the Period calendar**: the footer has
**Statement month…** beside Custom range… (`PeriodField.tsx`; the shared calendar's `extra` now takes one button or several, only
Credit Card Receipts passes any); it swaps the field for Amex | Encore and the statements that have an upload, newest first, with
their line counts, plus **Not on a statement yet** (the bank's receipts from its start day that no statement line answers). On Waiting
for me the field is only "narrow to a statement". Only for **`check_amex_statements`** (the server checks it: 403 otherwise), off
until picked, kept for the browser session (`sessionStorage`), and a calendar month / custom range / Clear all leaves it.
- **A receipt's statement month is its linked line's month** (`card_statement_lines.expense_id` + `inStatementMonth`), never copied onto
  the expense, so moving a line to another statement moves its receipt. No migration. Rules `src/utils/statementScope.ts` (tested, the
  `none` value, `parseScope`), the filter `onStatement` in `src/db/cardReceipts/postgres.ts` (an exists-subquery), the route
  `GET /expenses?statementMonth=&bank=` (`scope=all|mine|waiting`; 400 on a bad pair, 503 on MongoDB, the usual people rules still apply).
- **The tie-out** (`src/utils/statementTieOut.ts`, tested; `GET /api/card-receipts/statements/tie-out?month=&bank=`; the picker's
  `GET …/statements/months?bank=`): the statement's non-payment lines = the ones an expense answers + the ones left out, with a reason per
  group; **card payments are counted apart** (never in the P&L, never an expense). A line whose Missing row was removed counts as left out.
  Words are `features/cardReceipts/tieOutView.ts` (tested); `components/TieOutStrip.tsx` shows them: **Statements** gets the full strip (four
  tiles, "Why N?" reasons with Show in Statements →, the sum), **Waiting for me** a slim one line, **Expenses none** (owner: "no need of
  stats in expenses" — the pager's own totals are all it has). "Not on a statement yet" is worked from the list on screen.
- **Left-out lines are flagged** (2026-12-11, owner: "left out expense need to be flagged so accounting can assign it"; the first real November
  tie-out was 967 lines with one — a $0.99 Apple charge on a card nobody held): "Why N?" lists each left-out line (oldest first, up to 50,
  `leftOutLines`) under its reason with a button by what accounting can do (`actionFor`): a charge on a card **nobody holds** → **Assign cardholder**
  (opens Cards on that card's Assign form with Manage cards, else just finds it), **no card set up** → **Set up card** (Cards), anything else →
  Show in Statements →. A charge on a card that *has* a holder but no Missing row is its own reason ("no Missing receipt row was made for it yet"):
  that would be a bug, not a to-do. `scripts/statement-tie-out.ts YYYY-MM [amex|encore]` (read-only, Render shell) prints the strip's numbers and
  every left-out line. A card with no holder reads **Missing**, never `unassigned`, on a statement line (`linesWhere` never passes `unassigned`).
- Choosing a real statement also moves the Statements tab to that month and bank (and ‹ › there moves the pick); the Statements tab's
  Bank menu moves the pick's bank.
- **Phase 2 — Export follows the pick** (same day): with a statement picked, Export…'s period is that statement and its Card is that
  bank (locked until "All months"; `exportBank` / `statementPeriodText` / `exportPeriodKey` in `src/utils/cardReceiptsExport.ts`, tested), file
  `card-receipts-statement-2026-11-amex.xlsx` / `…-not-on-a-statement-encore.xlsx`, the PDF line "November 2026 statement · Amex".
  `GET /expenses/export?statementMonth=&bank=` needs the Export switch **and** `check_amex_statements` (403 / 400 / 503 like the list).
  The Excel's last column is **Statement month** ("November 2026"; blank = no line answers it): `exportRows` adds it only when the server
  sent `statementMonth`, which it does **only for a login with the Amex check** (every export of theirs, not just a statement's), so nobody
  else's file changes. A failed lookup leaves the column out rather than blank. The audit ZIP's index has no such column. **Never opened in a real browser or with real logins** — check the calendar's two
  footer buttons, the list at phone width (the Filters sheet), and Accounting's real November Amex numbers against the strip.

**A set-up card nobody holds is flagged at the upload and on the tab (2026-12-12, on `feat/card-no-holder`; owner: "why is it not flagged while we are importing the statement").**
`unknownCards` only sees a card with no card record, and a card set up with no holder (`company_cards.user_id` null) has a `cardId`, so the upload
said nothing while its charges read Missing receipt with no row behind them. `unheldCards` (`src/utils/amexStatement.ts`, tested) lists those cards
(a charge with status `missing`, a card, no holder): `summaryOf` sends it with every upload / preview (`unheldCards`, the upload form's line "are on
cards nobody holds yet · $… (CHRI91608)") and `statementView` sends it for the month on screen (**option B** of the claude.ai artifact **Card nobody holds — notice design**, https://claude.ai/artifact/1wxwZgsykkn2JtbsZ1kWk5, owner's pick
2026-12-12: a "Cards nobody holds · N" card above the lines, one row per card with its charges, the name Amex prints and the closest staff match
(`suggestHolder`), **Show** (Status → Missing, search = the card) and **Assign cardholder**, which opens Cards on that card; the Assign button needs Manage cards; the row stacks under 640px of its own width). The **upload step** names the card too, with an **Assign <card> now** button for Manage cards (it asks first, closes the upload — nothing is saved
from the file yet — and opens Cards on that card; the file is uploaded again afterwards). The lines keep reading **Missing receipt** and still count in "still missing" (owner,
2026-11-20); the `unassigned` line status stays unused (`linesWhere` never passes it) so the Status filter and the pill still agree.

## Download receipts for audit: every file of a period in ZIPs (2026-12-09, live: main ea320061, Render and every prod Lambda)

Design and the owner's calls: claude.ai artifact **Card Receipts Export Pop-up** (https://claude.ai/artifact/Kwi3UnW7tYAb7j56F6295p,
the audit boards). Credit Card Receipts ⋯ → **Download receipts for audit…** (`components/AuditDialog.tsx`, FormModal S): a period
(Tax year, this quarter, or From–To, at most five years), a Card (Amex and Encore / Amex / Encore) and **Include voided receipts**
(off by default), a live count ("2,140 receipts · 2,310 files · About 1.1 GB, in 3 ZIPs"), then **Prepare download**. **Only
Accounting and Admins holding Export all** (`mayDownloadAudit`: `isAccountingSide` + `export_all_card_receipts`), and it holds
**every** cardholder's receipts in the period, an Admin's own included. Every rule is `src/utils/receiptAudit.ts` (tested): inside
the ZIP, folders by **bank, then month** (`Amex/2026-11/`, voided ones under `Voided/`), files named
`2026-11-05 MARU92069 Mayuri Bakery 123.45.jpg` (a payment's other files `(2)`, a name taken twice `[2]`), every ZIP starts with
**Receipts index.xlsx** (the export's columns + Voided, File, ZIP; a charge with no file is listed with why — lost receipt, fee,
refund, missing, not in storage; then a **total row per bank** and one for both banks, in cents, voided receipts listed after
them and not counted — `withBankTotals`, owner 2026-12-09). ZIPs are store-only, at most **500 MB** each (`AUDIT_PART_BYTES`), named
`receipts-2026-amex-encore-part-1-of-3.zip`. Only the private files (`private/CardReceipts/`) are read; an old public link counts as
"not in storage". **How it runs:** `POST /api/card-receipts/audits` plans it at once (the list + one S3 listing for sizes) into
`card_receipt_audits` (migration **0049**, Postgres only, `src/db/cardReceipts/audits.ts`) and starts `startBackground('receipt-audit-zips')`;
`src/services/receiptAudit.ts` writes each ZIP straight to S3 by multipart upload (`zipWriter.ts`, `s3MultipartSink.ts`) under
`private/exports/receipt-audits/<id>/`, which the bucket deletes after a day; a run stops starting ZIPs after 10 minutes and the next
picks up at the next one (a 14-minute lease on the row stops two runners; 4 tries, then failed). Render's timer
(`startReceiptAuditSweep`, every 2 min) and the jobs Lambda's `receipt-audit-zips` (every 15 min; its schedule is deployed to the prod API stack from aws-infra 78f54aa but
DISABLED with the other schedules, so for now Render's timer does it)
pick up what's left. Ready = an email and a push **to the person who asked only**; the pop-up shows progress and, when ready, a
Download per ZIP (`GET /audits/:id/parts/:n/link`, a 5-minute signed S3 link, only for the asker); a ZIP is gone after 24 h. A
file it can't read is listed in `Files that could not be read.txt` inside the ZIP. **Receipts are kept 5 years** (owner) — the
files are never deleted by the app, and (owner's option B) aws-infra's files stack copies every new file under `private/CardReceipts/` into a separate **receipt-archive** bucket by S3 replication (deletes not copied, no version deletable, old versions kept 1827 days; **deployed 2026-12-09** from aws-infra main (1964c98), and the 405 receipts stored before it were copied by Batch Replication job `84510fc1-4373-4a31-8607-136d63bf9ffa`, 405 of 405).
Migration 0049 was applied on Render 2026-12-09. **Never tried with a real download in a browser, a real ZIP in S3, real mail or a
real phone push, or the index opened in Excel.**

## 2026-12-17 — pushes and emails about one receipt open that receipt (working tree, not pushed)

Owner's pick from the module review ("Push notifications that open the specific receipt"). Before, every receipt push opened the
Credit Card Receipts page and the person looked for the receipt. Now a push or email about one receipt carries
`?receipt=<id>` (`src/utils/receiptLink.ts`), the page opens it over whatever it shows — from any month, reading it by
`GET /expenses/:id` when it is on no list — and takes the id out of the address when it is closed. Statement notices needed the
new row's id (`newlyMissing` now selects it). `handleCrmTabChange` keeps `receipt` for the Credit Card Receipts tab only. Tests:
`receiptLink.test.ts`, the push / reminder / ask / statement-notice suites, five route tests for who may open one, and
`cardReceiptsPageLink.test.tsx`. Not sent anywhere: the automatic-reminders switch is still off.

## 2026-12-17 — Edit any receipt can no longer skip the second approval

Found in the module review: `editExpense` kept the status and approvals of a waiting / approved receipt for anyone with Edit any,
so an approved $40 receipt could be edited to $5,000 and stay Approved with one approval. Now an approved receipt with no second
approval whose new total needs one (`secondNeeded`: $150+, not an Admin's own, not a statement row) goes back to waiting; the
history line says "waiting for the second approval at the new total". Test in `cardReceipts.test.ts` (Edit any section).

## 2026-12-18 — a waiting receipt lowered under $150 is no longer stuck

The other half of the Edit any total rule. A $200 receipt Accounting had approved waits for its second approval; if Edit any then
lowered the total to $100, it kept waiting with nobody able to approve it (Accounting's slot was full, the second no longer
needed). Now an Edit any save that changes the total, on a waiting receipt that has Accounting's approval and needs nothing more at
the new total, makes it Approved (`fullyApproved`); the history says "approved at the new total". No notice is sent (a normal
approval sends none either). Test beside the raised-total one in `cardReceipts.test.ts`.

## 2026-12-18 — duplicate-photo check asks for both fingerprints

From the module review. On re-reading, two of its three worries were wrong or by design: the lookup was already company-wide (not per
cardholder; `receipt_hash` is indexed), and trusting the browser's fingerprint only affects a warning. The real gap: a receipt saved
from a browser that couldn't hash (no Web Crypto) holds the fingerprint of the shrunk bytes, while a later upload from a browser that
could carries the fingerprint of the original, so the same file was missed. `POST /attachments` now looks up both (`duplicateOf`,
`bytesHashOf`), counting each receipt once. A forged or random browser fingerprint still can't stop the bytes matching a receipt that
holds the bytes' fingerprint, but a receipt saved WITH a forged one stays missable — closing that needs the server to keep its own
hash beside the browser's (a column and a migration); not built, since the result is only a warning.

## 2026-12-18 — an Admin's own receipt is hidden on the write routes too

From the module review. Reads already hid an Admin's own receipt from everyone but Accounting, Admins and that Admin (2026-11-25), but the
routes that change a receipt by id looked it up and went straight on: a director holding Edit any / Void any / Delete (or a branch
manager with Approve) got a 409 about its status ("Someone has approved it…") — confirming it exists — and an edit / void / delete
could go through. Now every such route answers the same 404 as a missing id before looking at anything else (`holderHidden`), and Send
reminder (send and preview) treats it as "Not found". Tests: `writes to an Admin's own receipt` in `cardReceipts.test.ts` (ten routes,
body equal to a missing id's; both fail on the old code) and a reminder test.

## 2026-12-18 — merge no longer confirms a receipt to someone who may not touch it

From the module review. `POST /expenses/:id/merge` answered its own 409 ("Someone has approved it…" / "A voided expense…") before the
edit it hands over to made its access check, so any cardholder could post a merge to another person's receipt id and learn that it
exists and whether it is approved or voided. It now answers the same 404 as a missing id unless the caller may change that receipt
(Edit any; Manage cards for someone else's; else their own), then keeps the 409 for those who may. Test: `merge does not confirm…`
in `cardReceipts.test.ts` (fails on the old code).

## 2026-12-18 — Encore charges no longer read "Amex"

From the module review. Editing the date or total of a receipt matched to an **Encore** charge answered "This is matched to a charge on
the Amex statement…" with the field note `Matched to Amex`, and a Missing row replaced because its Encore charge changed was voided
with "Amex charge changed" / "The Amex charge (R) changed in a later upload". The route now looks up the charge's bank
(`linkedIssuer` → `statementBankOf`, "Amex" when it can't be read) and `matchedChangeProblem` takes it; the void texts use
`issuerLabel(issuer)`. Old history lines already written keep their words. The card form's "Amex card member" field is Amex's own
name on its statements and is left as it is. Tests: route (both banks), `index.branches` (an Encore replacement), `hooks`.

## 2026-12-18 — Statement month shows both banks (owner)

The Period calendar's Statement month had an Amex | Encore switch and showed one bank's receipts. The owner asked to drop it ("I will
select the statement month and we have the Card filter to show all banks or a particular bank"). `StatementScope.issuer` is now `''`
for both banks; `parseScope` accepts a month with no bank; the months list merges both banks. A saved pick that named a bank is read as
the month alone. Design artboard "6 · Proposal: both banks together" in the Statement month filter canvas was an earlier,
different idea (a Both | Amex | Encore switch) and is NOT what was built.

## 2026-12-18 — a receipt's day can't be more than a year back

From the module review: a day had only an upper limit (not after tomorrow on the branch clock), so a slip like 2016 or 0026 saved. The
limit is now `OLDEST_DAYS` = 366 before the branch's today, checked in `cleanExpense` (server and form share it). It is **my default —
the owner hasn't been asked** (the longest honest delay I could think of is a charge uploaded a few months late; receipts are kept 5
years but nobody uploads one that old). Only a day that is new or changed is checked: the saved receipt's own day (`currentDate`, passed by
the edit and "fill in details" routes and the form) is never refused, so an older receipt or a statement row keeps being editable. The
form's picker starts a year back, or at the receipt's own older day. Statement-made Missing rows aren't touched (the check makes them
without this check). Tests: `cardReceipts.test.ts` (utils and routes). `cardReceiptsBranches` and one `StatementsPanelBranches` test were
already failing on `main` after commit 779fdd75 (bank optional on the statement-month export) — not part of this change.

## 2026-12-18 — two tests brought in line (no behaviour change)

After 779fdd75 made the bank optional on a statement month, `cardReceiptsBranches` still expected a 400 for a month with no bank; it now
expects the both-banks answer (503 on MongoDB), a 400 for a bank with no month and for a bank that doesn't exist.
`StatementsPanelBranches` ("a card not set up…") was a timing race, not stale: it clicked "Set up card" straight after an async save
while the panel reloaded, and failed only on a busy machine (also before 779fdd75); it now waits for the button.

## 2026-12-18 — long lists read faster (review items 9 and 10; no behaviour change except one count)

Measured on an in-memory Postgres with made-up receipts (real timings on RDS were not seen): attaching each receipt's history lines
filtered all lines for every row, so a list grew quadratically (8,000 receipts took 6.1 s, nearly all of it there). `withHistory`
(`src/db/cardReceipts/postgres.ts`) now groups the lines once by receipt: the Waiting list of 2,000 went from 390 ms to 130 ms, the
same list of 8,000 from 6.1 s to 0.56 s. `GET /statements/months` only needed a number for "Not on a statement", so it now asks
`countExpenses` (a `count(*)`, same filter through `whereOf`) instead of loading every receipt: 8 ms. That count is also exact now; the
old one stopped at `EXPENSE_LIST_CAP` (20,000). The Waiting list still loads every waiting receipt and filters by the approval rules in
code (they are `receiptApproval.ts`'s and are not copied into SQL); a SQL pre-filter or an index on `receipt_url` / `more_receipts`
(review item 11, needs a migration) was left for when a real count says it is needed.

## Approval by switches, not role names (2026-12-18)

A code review (finding 8) noted that approval depended on the role names `accounting`, `admin`, `manager` and `director`, so renaming a
role would silently stop approvals. The owner: "I want switches so the approval permission also comes from permissions, not hard coded. I
don't want any of my code to have hard-coded values or permissions at all." Four switches on the Credit Card Receipts card now say who does
what (Accounting approval · Second approval, own branches · Second approval, any receipt · Own receipts are private); a cardholder is
described to the rules by `holderKind`, worked out from their own role's switches. `startupSeeds.ts` hands the switches once to the roles
that did these things by name (the one place a role name remains, as a one-time data migration, recorded in `seededPermissions`).
Changed with it: the automatic-reminders switch and the audit download follow the Accounting approval switch; a reminder's "who was
reached" label comes from the switches (a director now reads "Branch manager"); `receiptApproval.ts`'s role helpers are gone.
Not done: the shared `admin` login is still found by its username, and other modules still read role names (see the answer to the review).

## 2026-12-18 — a known merchant starts on its usual category (review enhancement; owner asked for "3")

From the module review's enhancement list. Chosen defaults (owner not asked): the person's **own** receipts only (no one else's
habits, an Admin's own receipts stay private), waiting and approved ones, one earlier receipt is enough, the most used category wins
and the newest breaks a tie, and it is a visible suggestion, never silent. Not built: Add several, a company-wide default for a
new employee, a Settings switch.
