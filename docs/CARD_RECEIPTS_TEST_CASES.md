# Credit Card Receipts — test cases

Every behaviour of Sales → **Credit Card Receipts** and Admin → **Receipt Categories**, written to be run by hand
on the live site or a copy, and pointing at the automated test that already covers it. The rules behind each case are
in `CLAUDE.md` → "Credit Card Receipts" (and the sections after it); if a case and the rules disagree, the rules win
and this file is out of date.

**Auto** names the Vitest file that checks the rule (`npm test -- <file>`). **Manual** means no automated test reaches
it: a screen's look, a real phone, real mail, a real bank file. A case marked **iPhone** must be run on a real iPhone
in the app, since the browser emulator has no keyboard, camera or push.

Last full automated run: 2026-12-08, 57 files, 678 tests, all passing.

## Logins to prepare

| Login | Role / switches | Used for |
|---|---|---|
| **Holder A** | Sales rep, My receipts, an active Amex card, home Seattle | adding receipts, To do |
| **Holder B** | Sales rep, My receipts, an Amex **and** an Encore card | bank choice, two cards |
| **Manager S** | Manager at Seattle, Approve | second approval at $150+ |
| **Accounting** | Accounting role, Approve, View all, Export, Export all, Amex check, Manage cards, Edit any, Void any | approvals, Statements |
| **Admin** | Admin (holds every switch) | an Admin's own receipts, Delete |
| **Director** | Director, View all, Approve | who sees an Admin's receipts |
| **View-only** | My receipts only, no card | empty states, refusals |

Never turn on the automatic-reminders switch while testing: it emails real people.

---

## 1. Access and permissions

| ID | Case | Steps | Expected | Auto |
|---|---|---|---|---|
| ACC-1 | Page in the nav | Sign in as each login | Credit Card Receipts is under **Sales** for anyone holding a page switch; absent for a login with none | `utils/cardReceipts.test.ts` (canOpenReceipts) |
| ACC-2 | Export alone doesn't open the page | Give a role only Export / Export all | The page doesn't open | `utils/cardReceipts.test.ts` |
| ACC-3 | Every route needs a switch | Call `/api/card-receipts/expenses` with a customer or Kiosk login | 403 | `routes/cardReceipts.test.ts` |
| ACC-4 | Own receipts only | Holder A opens Expenses | Only Holder A's receipts; no Cardholder filter choices beyond themself | `db/cardReceipts/cardReceipts.parity.test.ts` (who sees what) |
| ACC-5 | View branch = team by where people work | A manager with View branch | Their team's receipts, by the person's branch, not the card's | `routes/cardReceipts.test.ts` |
| ACC-6 | An Admin's receipts are private | Director with View all opens Expenses, Export, Cardholder filter, an Admin's file link | The Admin's receipts appear nowhere; the file answers 404 | `utils/receiptApproval.test.ts` (mayViewHolderReceipts), `routes/cardReceipts.test.ts` |
| ACC-7 | Receipt Categories page | Login with no category switch | Admin → Receipt Categories absent | `utils/cardReceipts.test.ts` (canOpenCategories) |
| ACC-8 | Add receipts for others | Admin vs Accounting without the switch | "Receipt for" picker only with `add_receipts_for_others`; 403 from the server without it | `routes/cardReceipts.test.ts` |
| ACC-9 | Auto-reminders switch | Roles → Credit Card Receipts → Reminders as Accounting, Admin, Manager | Shown and changeable only on the Accounting and Admin roles, by an Accounting / Admin login | `routes/cardReceiptReminders.test.ts` |

## 2. Add receipt — the choice window

| ID | Case | Steps | Expected | Auto |
|---|---|---|---|---|
| ADD-1 | Round camera button | Any screen size | Gold round camera bottom right; above the phone tab bar on a phone | Manual |
| ADD-2 | Desktop choice | Click the camera on a computer | Size-S window: Open Camera, Upload, Lost Receipt, a drop box (mouse only) | `components/AddReceiptChoice.test.tsx` |
| ADD-3 | Phone drawer | Tap the camera on a phone | Bottom drawer: gold **Take a photo**, **Upload** row (no cramped text), Lost receipt, Add several (only with both switches) | `components/AddReceiptChoice.test.tsx`; look: Manual |
| ADD-4 | Drawer closes | Tap the dimmed page, ✕, Esc, drag the handle down | Each closes it; the page behind never scrolls | Manual (iPhone for the drag) |
| ADD-5 | Wrong file | Upload a .docx, a 30 MB photo, a 25 MB PDF, six files | Refused in the window with the file named; nothing uploads | `utils/receiptFile.test.ts` |
| ADD-6 | PDF must be a PDF | Rename a .png to .pdf and upload | Server refuses (doesn't start `%PDF-`) | `utils/receiptPdf.test.ts` |
| ADD-7 | Camera | Open Camera, take, Retake, Use photo | Back camera; on a phone it fills the screen and the saved photo is what showed | `utils/cameraCrop.test.ts`; **iPhone** |
| ADD-8 | Camera blocked | Deny camera permission, Open Camera | Says it's blocked and offers the phone's own camera | **iPhone** |
| ADD-9 | Lost receipt | Lost Receipt | Form opens on the lost reason; no photo asked | `components/UploadReceipt.test.tsx` |
| ADD-10 | Several files = one payment | Pick 3 files together | Form opens with the first as the receipt, the rest under "more files"; one reading of all | `components/MoreFiles.test.tsx` |

## 3. The receipt form

| ID | Case | Steps | Expected | Auto |
|---|---|---|---|---|
| FRM-1 | Reading fills empty fields only | Upload a clear receipt with merchant typed first | Merchant kept; date, total, tax, tip filled; line says "Check them" | `utils/receiptScan.test.ts`, `routes/cardReceiptScan.test.ts` |
| FRM-2 | Bad reading values dropped | A receipt dated in the future / 2 years ago | Date left blank, never guessed | `utils/receiptScan.test.ts` (cleanScan) |
| FRM-3 | Reading off | Server without `ANTHROPIC_API_KEY` | No message; Edit bill details opens by itself with the photo large | `routes/cardReceiptScan.test.ts` |
| FRM-4 | Scan limits | 41 scans in 10 minutes | The 41st refused politely; the form still saves | `routes/cardReceiptScan.test.ts` |
| FRM-5 | Bill details screen | Pencil on Bill details; change total; ✕ | ✕ puts back what was there; Save goes back to the form | Manual |
| FRM-6 | Doesn't add up | Subtotal 10, fees 2, tax 1, tip 0, total 15 | Warning on the bill card, Edit bill details and the opened receipt; save and approve still allowed | `utils/cardReceipts.test.ts` (billMismatch) |
| FRM-7 | Required fields | Send with no category / customer (Customer Lunch) / note where required | Button lists what's missing; server answers 400 `incomplete` | `utils/cardReceipts.test.ts`, `parity` (no drafts) |
| FRM-8 | Lost receipt reason | Reason under the minimum length | "Say a little more" | `utils/cardReceipts.test.ts` |
| FRM-9 | Future day | Date = tomorrow (branch clock) | "That day hasn't happened yet" | `utils/cardReceipts.test.ts` |
| FRM-10 | Repeat | Save the same day and total twice | 409 "Looks already saved" with **Save anyway** and (if allowed) **Update the saved one** | `parity` (repeat), `utils/cardReceipts.test.ts` (mergeIntoSaved) |
| FRM-11 | Update the saved one | On a waiting repeat | Saved receipt gets the new photo, total, category; keeps merchant, day, note, card | `utils/cardReceipts.test.ts` |
| FRM-12 | Approved repeat can't be updated | Repeat of an approved receipt | Only Save anyway offered | `utils/cardReceipts.test.ts` (mergeableRepeat) |
| FRM-13 | Same photo twice | Upload a photo another live receipt has | Warning naming it (or "another person's receipt") | `utils/receiptFile.test.ts` (duplicatePhotoLine) |
| FRM-14 | Double tap Save | Tap Send twice fast / retry after a dropped connection | One receipt (`alreadySaved`) | `parity` (repeated save) |
| FRM-15 | Card choice | Holder B adds a receipt | Picks Amex by default; can choose Encore | Manual (`cardChoice.ts` has no test) |
| FRM-16 | On behalf | Admin adds for Holder A | Receipt is Holder A's (card, name, branch); history says "on behalf of"; Admin can't approve it | `routes/cardReceipts.test.ts`, `utils/receiptApproval.test.ts` |
| FRM-17 | Up to 5 files | Add a 6th | Refused | `utils/cardReceipts.test.ts` (MAX_RECEIPT_FILES) |
| FRM-18 | Different payments | 3 files from different shops | "These files look like different payments" warning, save still allowed | `utils/receiptScan.test.ts`; real reader: Manual |
| FRM-19 | Keyboard | Category search with the keyboard up | Form header stays; list visible | **iPhone** |

## 4. Add several

| ID | Case | Steps | Expected | Auto |
|---|---|---|---|---|
| BLK-1 | Needs both switches | Login with Add several but not Add for others | Item absent; server refuses a `batch` save | `routes/cardReceipts.test.ts` |
| BLK-2 | One person, one card | Pick a holder with two cards | Asked which card; locked once files are in | `bulk/bulk.test.tsx` |
| BLK-3 | 25 max | Drop 30 files | 25 kept; "5 files were left out" | `utils/receiptBatch.test.ts` |
| BLK-4 | Row chips | Rows uploading, reading, ready, needing a category, blocked | Chip says what it is; **a blocked row names its real problem** ("Needs total", "Upload it again", "Pick another category"…) | `utils/receiptBatch.test.ts` (blockedLabel — added 2026-12-08) |
| BLK-5 | Save all | 5 rows, 1 incomplete | 4 sent; the incomplete one stays open with its fields marked; summary "4 sent for approval" | `bulk/bulk.test.tsx`, `utils/receiptBatch.test.ts` |
| BLK-6 | A repeat row | One row matches a saved receipt | That row waits for its own Save anyway | `bulk/bulk.test.tsx` |
| BLK-7 | History | Open a batch receipt | "added in a batch (3 of 5)" | `routes/cardReceipts.test.ts` |

## 5. Approval

| ID | Case | Steps | Expected | Auto |
|---|---|---|---|---|
| APR-1 | Under $150 | Accounting approves Holder A's $49 | Approved after one approval | `utils/receiptApproval.test.ts`, `parity` |
| APR-2 | Manager alone can't finish | Manager S approves a $49 | Refused / no Approve button (Accounting's is needed) | `parity` (never a branch manager alone) |
| APR-3 | $150+ needs two | $189 receipt: Accounting approves, then Manager S | Waiting after the first ("Approve · 1 of 2"), Approved after the second; order doesn't matter | `utils/receiptApproval.test.ts` |
| APR-4 | Never your own | Holder A with Approve opens their own | No Approve | `utils/receiptApproval.test.ts` |
| APR-5 | Same person twice | Accounting approves, then tries the second | Refused: a different person | `utils/receiptApproval.test.ts` |
| APR-6 | Manager's / Accounting's receipt | A manager's $200 receipt | Second approval only from an Admin | `utils/receiptApproval.test.ts` |
| APR-7 | Admin's own | Admin's $500 receipt | Accounting alone; "Waiting for Accounting" | `utils/receiptApproval.test.ts` |
| APR-8 | Lost receipt | Approve a lost-receipt one without a comment | Refused: needs the approver's comment | `utils/cardReceipts.test.ts` (decisionProblem) |
| APR-9 | Ask | Accounting asks Manager S | Accounting's approval taken back; nobody else can approve while it's open; age shows ("3 days") | `utils/receiptApproval.test.ts`, `services/receiptAskNotify.test.ts` |
| APR-10 | Answer approves | Manager S answers | Their answer is the second approval; Accounting gives the final one | `parity` ($150+ question) |
| APR-11 | Return to Accounting | Manager S returns with a comment | No approval given; Accounting gets push + email "Receipt returned to you" | `utils/receiptApproval.test.ts`; real push: **iPhone** |
| APR-12 | Withdraw | Accounting withdraws the question | Back to waiting | `routes/cardReceipts.test.ts` |
| APR-13 | Send back | Quick reason only / Other with no comment | Reason alone is enough; Other needs a comment; both approvals cleared | `utils/cardReceipts.test.ts` (sendBackText) |
| APR-14 | Holder can't edit after any approval | Holder A opens a receipt Accounting approved step 1 on | No Edit, no Void | `utils/cardReceipts.test.ts` (holderMayEdit) |
| APR-15 | Reopen | Accounting reopens an approved one with a reason | Back to Waiting | `routes/cardReceipts.test.ts` |
| APR-16 | Edited meanwhile | Holder edits while Accounting has it open; Accounting approves | 409 `changed`; screen asks to reload | `routes/cardReceipts.test.ts` |
| APR-17 | Category rules checked again | Category now needs a note; approve an old receipt without one | Refused until filled | `routes/cardReceipts.test.ts` (incompleteNow) |
| APR-18 | Phone one-tap approve | Waiting for me on a phone, plain receipt | Approve on the row; a lost receipt / question / Admin receipt with no category opens the receipt instead | `features/cardReceipts/phoneList.test.ts`, `PhoneRows.test.tsx` |

## 6. Edit any, Void, Delete

| ID | Case | Steps | Expected | Auto |
|---|---|---|---|---|
| EDT-1 | Edit any keeps approvals | Accounting fixes a typo on an approved receipt | Stays approved; history "edited for Alex" | `routes/cardReceipts.test.ts` (statusAfterAnyEdit) |
| EDT-2 | Matched receipt keeps the bank's date and total | Change the total of a receipt a statement line answers | Refused | `routes/cardReceipts.test.ts` (matchedChangeProblem) |
| EDT-3 | Void own | Holder A voids a waiting receipt with a reason | Voided, never deleted | `parity` (voiding) |
| EDT-4 | Bank charge can't be voided | Void a receipt that answers a statement charge | Refused | `routes/cardReceiptStatements.test.ts` |
| EDT-5 | Missing row can be voided | Accounting voids a Missing receipt row | Statements shows the charge as **Removed**; the next upload doesn't make it again | `utils/amexStatement.test.ts` (isDismissed) |
| EDT-6 | Delete | Admin deletes with a 3-character reason, then 5+ | Refused, then deleted; the whole record kept in `card_expense_deletions` | `utils/cardReceipts.test.ts` (deleteReasonProblem), `routes/cardReceipts.test.ts` |
| EDT-7 | Bulk void / delete | Tick 3, header ⋯ → Void 3 selected | One reason; refusals listed, the rest go | `routes/cardReceipts.test.ts`; screen: Manual |
| EDT-8 | Row ⋯ | Desktop row ⋯ | Void / Delete by switch; **reachable on an 820px tablet** (fixed 2026-12-08) | Manual |

## 7. Lists, filters and the phone list

| ID | Case | Steps | Expected | Auto |
|---|---|---|---|---|
| LST-1 | Period | Filters → Period: pick a month; Custom range…; Apply | Month calendar, nothing after this month; range at most a year, applies only on Apply | `utils/cardReceipts.test.ts` (rangeProblem), `parity` (range) |
| LST-2 | Filters | Queue, Card, People, Status, Statement, Category | Each choice with its count; gold dot and count on the button; Clear all returns to this month | `features/cardReceipts/savedFilters.test.ts` |
| LST-3 | Statement filter | Matched / Not matched | Matched = exactly the green rows | `routes/cardReceipts.test.ts` (onStatement) |
| LST-4 | Row colour | A receipt on a statement, a Missing row, one not yet on a report | Green, green, plain | Manual |
| LST-5 | Search | Merchant, cardholder, note | Narrows; "Nothing matches" with a filter on | `cardReceipts.test.tsx` |
| LST-6 | Pager | 120 receipts | 25 / 50 / 100, default 50; totals per status in the bar | `components/shared/paginationConfig.test.ts` |
| LST-7 | To do / Needs you | Holder A with a Missing row from last month | Shown above the list this month | `routes/cardReceipts.test.ts` (scope=todo) |
| LST-8 | Refresh on return | Leave the tab, approve elsewhere, come back after 30 s | Waiting for me and To do re-read | `cardReceipts.test.tsx` |
| LST-9 | Phone day headings | Phone, Expenses | Grouped by day with the day's total, "Today ·" / "Yesterday ·" on the branch clock | `features/cardReceipts/phoneList.test.ts` |
| LST-10 | Press and hold | Hold a row 450 ms, then tap others | Selecting starts with it ticked; no iOS text callout | `PhoneRows.test.tsx`; **iPhone** |
| LST-11 | Phone Filters sheet | Round funnel beside ⋯ | Bottom sheet, page dimmed and locked, Clear all / Show N receipts | Manual (Chromium checked); **iPhone** |
| LST-12 | Tablet table | 820px | Merchant names break between words, the Status tag wraps, the ⋯ column is on screen | Manual (fixed 2026-12-08) |

## 8. Statements (Amex and Encore)

| ID | Case | Steps | Expected | Auto |
|---|---|---|---|---|
| STM-1 | Amex upload | Upload an Amex .xlsx ("Transaction Details") | Lines stored by Reference; re-upload adds nothing | `utils/amexStatement.test.ts`, `routes/cardReceiptStatements.test.ts` |
| STM-2 | Encore upload | Upload an Encore export | Keys `ENC-…`; fee sharing a reference kept apart | `utils/encoreStatement.test.ts`, `routes/cardReceiptStatementsEncore.test.ts` |
| STM-3 | Exact match | Receipt $61.20 on 12-07, charge $61.20 on 12-08 | Matched; receipt history "Matched to Amex charge …" | `db/cardStatements/claimUpload.test.ts`, `matchNotes.test.ts` |
| STM-4 | No match | $61.20 vs $61.21, or 3 days apart | Not matched; a Missing receipt row for the holder | `utils/amexStatement.test.ts` |
| STM-5 | One bank at a time | Encore upload with an Amex receipt of the same amount | Never matched across banks | `routes/cardReceiptStatementsBanks.test.ts` |
| STM-6 | Before the start day | Amex charge before 2026-10-26 | Listed and matched only, no Missing row | `utils/amexStatement.test.ts` (missingFromFor) |
| STM-7 | Refund / fee / refunded charge | Statement with a refund pairing a charge, an annual fee, a payment | Refund row negative, fee row, charge reads Refunded; payment gets no row | `utils/statementRows.test.ts`, `db/cardStatements/statementRows.test.ts` |
| STM-8 | Receipt saved later | Upload a receipt for a Missing charge | Missing row voided; the receipt answers the charge | `db/cardStatements/claimUpload.test.ts` |
| STM-9 | Near match | Missing row with a receipt $2 off, 3 days apart | "This is my receipt" offered to the holder only; takes the bank's day and total | `routes/cardReceiptStatements.test.ts` |
| STM-10 | Unknown card | A card nobody set up | Listed under Cards → not set up; set up with Manage cards only | `routes/cardReceiptStatements.test.ts` |
| STM-11 | Replaced card | New digits, same Card Member | Old card deactivated only when confirmed (`replace`) | `routes/cardReceiptStatements.test.ts` |
| STM-12 | Preview writes nothing | Preview, then cancel | No rows, no Missing receipts | `routes/cardReceiptStatements.test.ts` |
| STM-13 | Status column | Lines in every stage | Words from `statementStage` ("Waiting for both", "No receipt · 5 days"…), no row colour | `utils/statementStage.test.ts` |
| STM-14 | Notice | Upload with the auto switch **off** | No email or push | `services/statementNotice.test.ts` |
| STM-15 | Month switch race | Change month quickly twice | The list shows the last month asked | `statements/statementsRace.test.tsx` |
| STM-16 | Reconcile | Compare to the bank file | Same rows and totals per day / card as the bank | `db/cardStatements/reconcile.test.ts`, `rowCounts.test.ts` |

## 9. Cards tab

| ID | Case | Steps | Expected | Auto |
|---|---|---|---|---|
| CRD-1 | Grouping and order | Open Cards | One entry per person with their cards; location A–Z, then name; no holder last | `features/cardReceipts/cardsView.test.ts` |
| CRD-2 | One active card per person per bank | Add a second active Amex for Holder A | Refused | `parity` (cards) |
| CRD-3 | Delete a card | One with expenses / one without | Refused / deleted | `parity` |
| CRD-4 | Rename | Change a card ID | Expenses show the new ID | `parity` (renaming a card) |
| CRD-5 | Assign a holder | Assign an unassigned card | The check re-runs; Missing rows appear for that person | `routes/cardReceiptStatements.test.ts` |
| CRD-6 | Phone layout | 390px | One column; names not squeezed; search on its own row | `components/CardsPanel.test.tsx`; look: Manual |

## 10. Receipt Categories (Admin)

| ID | Case | Steps | Expected | Auto |
|---|---|---|---|---|
| CAT-1 | Add / rename / hide / reorder | With each switch | Only the matching switch works | `parity` (categories) |
| CAT-2 | Delete in use | Delete a used category | Must move its receipts to a shown one; a waiting receipt that would fail the new category's rules hides it instead | `routes/cardReceipts.test.ts` (finishedInCategory) |
| CAT-3 | Hidden | Hide Fuel | Can't start a new receipt with it; old ones keep it | `utils/cardReceipts.test.ts` |
| CAT-4 | Types | Add types, set a default | The receipt form asks for the type | `utils/cardReceiptSubcategories.test.ts`, `db/cardReceipts/subcategoryConvert.test.ts` |
| CAT-5 | Phone header | 390px | Title with its line under it, Add category below (fixed 2026-12-08) | Manual |

## 11. Export

| ID | Case | Steps | Expected | Auto |
|---|---|---|---|---|
| EXP-1 | This month, Excel | Export… → This month, Amex and Encore, Excel | First six columns as accounting's log, then Bank, Entry type…, More receipt links last | `utils/cardReceipts.test.ts` (exportRows), `utils/cardReceiptsExport.test.ts` |
| EXP-2 | PDF one month only | Pick PDF | All months greyed out | `utils/cardReceiptsExport.test.ts` |
| EXP-3 | All months | Without Export all | Option hidden; server 403 | `routes/cardReceipts.test.ts` |
| EXP-4 | Cut short | More than the cap | File refused, not a partial one | `routes/cardReceipts.test.ts` |
| EXP-5 | PDF opens | Open the PDF in Acrobat / Preview | Builds, pages, totals the month | `utils/cardReceiptsPdf.test.ts`; a real reader: Manual |

## 12. Reminders

| ID | Case | Steps | Expected | Auto |
|---|---|---|---|---|
| REM-1 | Send reminder preview | Tick 3, Send reminder | Names who each group means, never the sender; "Send to N people" | `routes/cardReceiptReminders.test.ts`, `remindView.test.ts` |
| REM-2 | Once a day | Remind the same receipt twice in a day | Second skipped with its reason | `routes/cardReceiptReminders.test.ts` |
| REM-3 | Nobody reachable | A holder with no email and no phone | Skipped, unstamped, listed under no contact | `routes/cardReceiptReminders.test.ts` |
| REM-4 | 48 h / 72 h job | Missing row 49 h old, switch on (test copy only) | One email + push at 48 h, the wider one at 72 h | `jobs/missingReceiptReminders.test.ts`, `utils/receiptReminders.test.ts` |
| REM-5 | Daily digest rules | Dry run `scripts/receipt-digest-dry-run.ts` | Who would get what; nothing sent | `utils/receiptDigest.test.ts`, `db/cardReceipts/reminders.digest.test.ts` |

## 13. Files and privacy

| ID | Case | Steps | Expected | Auto |
|---|---|---|---|---|
| FIL-1 | Private file | Copy a receipt's `/api/card-receipts/files/…` link; open signed in as another holder | 404 | `routes/cardReceipts.test.ts` |
| FIL-2 | CDN path blocked | Open the S3 `private/` path on the CDN | 403 | Manual (aws-infra) |
| FIL-3 | Someone else's upload | Save a receipt pointing at another person's private file | Refused | `routes/cardReceipts.test.ts` |
| FIL-4 | Upload limit | 101 uploads in 10 minutes | The 101st refused, on every server instance | `routes/cardReceipts.test.ts` |
| FIL-5 | Full-size viewer | Open a receipt → View full size; a PDF | Same window, zoom, pinch; Back goes back, not closed | `receiptPreview.test.tsx`; **iPhone** |

## 14. Every screen size and theme

Run each main screen — Expenses, Waiting for me, Statements, Cards, an opened receipt, Add / Edit receipt, Add several,
Filters, Export, Receipt Categories — at **1440, 1100, 820, 390 and 360px**, in **light and dark**, and on a **real
iPhone in the app**. Check: nothing cut off or overlapping, the camera button never hides a row's last line once
scrolled to the end, text boxes don't zoom (16px), the keyboard never blanks a form, a dimmed page doesn't scroll
behind a sheet.

## What has no automated test (run by hand before a release)

- Every screen's look at the sizes above (the render tests check content, not layout).
- A real iPhone: camera, press-and-hold, sheet handles, keyboard, push.
- Real mail and push (reminders, Ask, Return to Accounting, statement notice) — on a test copy only.
- A real Amex and Encore file end to end, and the receipt reader on real multi-page receipts.
