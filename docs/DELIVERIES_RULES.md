# Delivery Schedule and Transfers: rules and guidelines

Operations → **Delivery Schedule** (nav `delivery_schedule`, `src/features/delivery/`, server `src/routes/deliveries.ts`
at `/api/deliveries*` and `/api/trucks`). One feature with **three screens chosen by permission** (the office board,
the read-only board, the driver's phone), two lists beside the board (**Pending**, **Cancelled Orders**), one add / edit
**form**, and the **transfer** flows between branches (**Incoming transfer**, **Log arrival**). This file is organised by
those screens and flows. The architecture map (data flow, cache, sockets, "if something's broken start here") is
`src/features/delivery/README.md`: read it first for anything about the cache, the socket rooms or the routes.

**How to use this file.** Before adding, changing or removing anything on the Delivery Schedule or a transfer, read
"Rules that never change", the heading of the screen or flow you are touching, and check each "never / always / only"
line against the diff. If the diff makes a line false, fix the line in the same commit. A transfer also lands on **two Daily
Reports**: check `docs/DAILY_REPORT_RULES.md` too.

**Source of truth.** The by-screen reading of `src/features/delivery/README.md`, `CLAUDE.md` → **Resources and Team Files**
(the *Incoming transfers* and *Log arrival* paragraphs), the Delivery bullets in **Automated tests are narrow**, **Users, Roles &
Permissions**, and the code in `src/routes/deliveries.ts` and `src/utils/delivery*.ts`, `transfer*.ts`, `stopGrouping.ts`. Open and fixed
problems: `KNOWN_ISSUES.md` (**Transfers & Daily Report**, **Delivery Schedule — other**, **Operations tabs review**): don't fix
an entry unless asked. If this file and `CLAUDE.md` disagree, `CLAUDE.md` wins and this file is fixed. Design canvas for the
form: **Add & Edit Delivery** (https://claude.ai/artifact/MUFMQHSj2xPKo3o9JeXjXC). (Fuel Man is a different module: `docs/fuel-man.md`.)

Standing rules that apply here too: push to `main` only when told; server changes need the Lambdas redeployed; ≥ 90 % coverage
per pushed source file; deliveries are on **Postgres** (cutover 2026-11-13, scoped copy locked; never rerun it; MongoDB is a stale
copy); nothing below has been opened in the real app with real logins or on a real phone unless a line says so.

---

## Rules that never change

**Which screen a person gets is decided by permissions alone, never by the role's name** (`deliveryViewMode`, `deliveryAccess.ts`; the screens call it their `mode`, `'driver' | 'office' | 'sales'`, never `role`):
`delivery_driver_view` → **driver** (their own stops, on a phone, no order search) wins over `edit_delivery_schedule` → **office** (the full
board) wins over `view_delivery_schedule` → **sales** (the board, read-only). A login with none gets the read-only board, never the full one.

**Permissions (Users & Roles → Delivery Schedule)**: `view_delivery_schedule` (read), `edit_delivery_schedule` ("can dispatch": add, edit,
drag, reorder, upload a packing list, Log arrival, Incoming transfer), `delete_delivery_schedule` (given once to admin / director / manager at start-up),
`delivery_driver_view`, `arrange_delivery_columns` (admin only by default, 2026-10-15), `clear_pod_signatures`. **The server checks every one**
(`canViewDeliveries` / `canWriteDeliveries` / `canManageDeliverySchedule` / `canDeleteDeliveries`); screens only mirror them.
**A driver's phone calls exactly two write routes**: `POST /api/deliveries` (the ePOD capture, narrowed to the proof and "completed") and
`PATCH /:id/status`, both open to `view_delivery_schedule` / Driver view alone. **Every other write needs `edit_delivery_schedule` outright**
(reassign, reorder, packing list). **A new write route decides deliberately which side of that line it is on; never copy a neighbour's
permissive check.** A view-only login can't write (O4).

**Location scoping**: `scopeDeliveryQueryToLocations` (reads) and `userCanAccessDeliveryLocation` (writes) are the one rule, kept in sync; **a
transfer is reachable from both the shipping branch (`location`) and the receiving branch (`transferDestination`)**. Anything that creates or moves
a ticket must also leave it at a branch the person can reach. **A new delivery type or branch-like field needs the same two-sided check.**

**Every ticket is in exactly one place** (`deliveryTypes.ts`): the **week's board**, **Pending**, or **Cancelled Orders**, never none, never two. The
server's week query, its `?pending=` and `?cancelled=` queries and the client's cache merge all follow `isPendingDelivery`. **Placement by type**:
- **Delivery (jobsite)**: the driver's column on its date; **Pending** when it has no driver.
- **Transfer**: the same, but the **destination branch sees it on its arrival date**.
- **Will call**: the customer collects it, so it never has a driver and never waits in Pending: it is in the board's **Will Call** column.
- **Return**: material coming back, two ways: a driver collects it (a normal stop), or the customer brings it back (**Customer drop-off**, the explicit
  `customerDropOff` flag: it sits in the Will Call column). A driverless return waits in Pending until a driver is picked or `customerDropOff` is set;
  **never infer a drop-off from a date** (it once moved a merely-scheduled return).
- **Cancelled** wins over everything: the ticket keeps its truck / date / type so cancelling is reversible (dragging it back restores it), but it is on neither
  the board nor Pending while cancelled.
- **A weekend date is real**: the week is fetched over seven days and a Saturday / Sunday is drawn only when it carries a ticket (`deliveryWeek.ts`); Sunday
  belongs to the week it closes. The Delivery board is the one place that is a Monday-first work week (`CLAUDE.md` → Dates).

**Stop numbers**: one driver's run on one day is stops **1, 2, 3… with no gaps**; tickets that share a stop number are **one stop** (two invoices for one
customer). The server **closes up the numbers after anything joins, leaves or is deleted from a run** (`compactStopNumbers`), cancelling takes a ticket out of
its run, and the board, the Edit delivery form and the driver's phone all show the saved number. **Reordering works on groups** (`stopGrouping.ts`): a drop on
the upper / lower third of a card makes its own stop before / after, on the middle third **merges** into that stop. A new ticket joins at the end of its run.

**The card's left edge is the ticket's KIND, never the driver** (`ticketAccentFor`, 2026-10-15): red = material coming back to us; cancelled = grey. The
driver is named by the column. The status pill size and the rep's footer line stay as they are (owner, 2026-10-15).

**Live updates** are Socket.IO rooms joined by `join_delivery_rooms` with the token; `deliveryRoomFor` / `DELIVERY_ROOM_ALL` are shared by the join and emit
sides so they can't drift; **a ticket with no branch reaches every open branch room** (O5). A silently expired token connects but receives nothing.

**Shared pieces (reuse, never rebuild):** the **one** add / edit form `form/DeliveryForm.tsx` (rules `src/utils/deliveryForm.ts`), **`src/api/deliverySchedule.ts` is the
only file that calls the delivery API** (a new action's call goes there), the shared cache (`scheduleCache`; the default All Locations view is the cache, a narrowed
branch view refetches through `getLocationScopedScheduleData` and never touches it), `LocationPicker`, `FormModal`, the shared customer and rep lists, `RowMenu`.

---

## Page, header and filters (`DeliveryScheduleTab.tsx`, `ScheduleHeader.tsx`, `ScheduleStage.tsx`)

- Title **Delivery Schedule**; **‹ Current Week ›** week arrows; a search box (**Search SO# or company…**, every role but drivers); **Search & filters** (Location and
  the rest; **Arrange Driver Columns** sits below Location for those with the switch); **Log arrival** (office only); the **+ / Add delivery** button.
- **A multi-location user opens on their home location** (Users & Roles); a login that can reach one branch opens on that branch. All Locations is the cache.
- Loader, then the board / lists / driver view (`ScheduleStage`). Writes go through `useScheduleActions` (save, delete, status, drag, reorder and the
  **submitted-day notice**); the week is kept current by `useScheduleData`.
- **Editing or dragging a ticket on a day whose Daily Report is submitted warns and never blocks** (owner, 2026-10-07; the owner will restrict it later): the form
  and the board ask `GET /api/daily-reports/submitted-days`.

## Office board (`board/BoardGrid.tsx`, `BoardCards.tsx`, `BoardTable.tsx`, `TicketChip.tsx`)

- **Truck columns × days.** A card shows the SO # / transfer #, customer, slabs, status pill, ePOD chip and stop number. **Drag a card** onto a column / day / Pending /
  Cancelled Orders to assign it (`PATCH /:id/assignment`, which writes only truck, day and the drop-off flag), or onto another card to reorder (`PATCH /order`).
  A drag can't make a card disappear: the conflict check counts only what the board shows (O6).
- **Column order** is per branch (`deliveryColumns.ts`): default = our drivers A–Z, then contract (3rd-party) trucks, then **Will Call**; a branch's saved
  order wins; a driver added since goes in ahead of the first later group; one-branch logins follow their one branch's order. **Arrange Driver Columns**
  (`ColumnOrderForm`, `PUT /delivery-columns/:location`, own locations only; an empty list = back to the default; at most 100 ids).
- **A truck has a daily load**; the form's driver list shows each truck's load that day and **a full one can't be picked**. A will call belongs to no truck's load.
- **Another branch's driver on an incoming transfer** (issue 4, 2026-12-22): a board only has columns for drivers assigned to its own branch, so a transfer on a branch-only driver (Sergio, Seattle → Spokane) had no cell. The board now draws a
  **read-only column for that driver** (`visitingColumns`, `deliveryColumns.ts`, tested), made **only from the transfers this board was sent** — never the driver's other work, which the server doesn't send to the receiving branch. It shows
  the driver's name from the ticket with the sender's branch as a small tag, counts "N transfers" (not N/12, the load is the sender's), appears only on weeks that have such a transfer, and is **locked like a former driver's**
  (`isLockedColumn`: no Add, no drop, no reordering). The receiving branch's rights are unchanged (`transferAccess.ts`). It sits in the column order by the default rule (our drivers A–Z, then contract trucks, Will Call).
  Question B (which drivers the form lists when one branch logs for another) is still open.

## Read-only board (sales)
- The same board with no drag, no Add, no menus: `view_delivery_schedule` alone. Sales also gets the **Pending / Cancelled** list scrolled into view from a search result.

## Pending deliveries and Cancelled Orders (`board/PendingDeliveries.tsx`, `board/CancelledOrders.tsx`)
- **Pending** = no driver yet (a driverless jobsite, transfer or return), needs no date. A card **dragged onto a truck cell schedules it; onto Pending un-assigns it; onto
  Cancelled Orders cancels it**, keeping its truck and date so it can be restored. The Edit form's Cancelled status does the same as the drag.

## Driver view (`driver/DriverView.tsx`, `DriverStop.tsx`)
- **Phone-first, only that driver's own stops**, no order search. A stop opens its ticket, sets status (`PATCH /:id/status`, a narrow write so the phone can't
  revert the office's edits), and captures the **ePOD**. **Completing a stop is not proof**: `pod.verified` stays what the signatures make it, so a card can honestly read
  "No ePOD" on a completed stop. A new ticket on a driver's truck sends that driver a push (`pushDriverAssigned`).
- **Open:** the stop card's **Call** button is blank (a Delivery has no phone field; send the customer's phone with the driver's tickets): `KNOWN_ISSUES.md`.

## Add / Edit delivery (`form/DeliveryForm.tsx`, `src/utils/deliveryForm.ts`; FORM_TEMPLATE, canvas **Add & Edit Delivery**)
- Field order (owner, 2026-10-05): **Date | Delivery type**, **Customer | Sales rep**, **SO | No. of slabs**, **Driver | Status**, **Stop | Delivery address**, then a
  3rd-party truck's **Carrier name | BOL # | Agreed price (all optional)**, then **Packing list** and **Notes**. Types: **Delivery · Inter-branch transfer · Will call pickup · Return pickup**.
  Statuses: Pending · Scheduled · Delayed / running late · Completed / delivered · Cancelled. The date label follows the type (Delivery date / **Ship date** / Pickup date / Drop-off date).
- **Required**: a date unless the order is Pending ("Pick a date, or set Driver to Pending"); a **customer** (not for a transfer); for a transfer the **From** and **To** branches
  (not the same), and once it has a ship date an **arrival date** not before it. **A transfer's arrival follows the ship date forward**, and the server enforces the same checks
  for any other writer (no transfer is stored without an arrival date its destination can see it by, or with origin = destination).
- **The Driver picker** lists our drivers first (with that day's load), contract freight after, **Customer drop-off** for a return, **Pending** last. A deactivated driver is only listed on a
  ticket already theirs. **Picking a driver schedules the order; taking the driver off puts it back in Pending**; a transfer on a new ticket takes contract freight.
- **Picking a customer brings the rep who owns the account and their address, only into an empty Delivery address** (or one the previous customer filled in): a typed jobsite address or the packing
  list's Ship To is kept. A new delivery's starting rep is `startingRepFor` (`useStartingRep()`, `CLAUDE.md` → Sales reps); a rep dropdown is `useSalesRepOptions()` (your branches).
- **Fields a type doesn't use are cleared before saving** (`buildDeliveryPayload`): a will call has no address, stop or truck; a transfer has no customer (its card names both branches).
- **Packing list** (`PackingListField.tsx`, `usePackingList.ts`, `packingListPdf.ts`): a StoneProfits PDF (also Sales Orders, Pick Tickets, Invoices) fills the empty fields (packing list #, Bill To / Ship To, order row,
  slab count). The upload is `POST /upload-packing-list`, edit-only, **can't take another branch's ticket id** (O8); the inline fallback gets the same real-PDF (magic byte) check; a rejected file is dropped, never saved
  as a `data:` URL. Files live in the file store (`CLAUDE.md` → File storage), never `public/uploads`.
- **The save route upserts by id** (`POST /deliveries`): editing checks the record's **current** location and the new one; the server recomputes ePOD validity (never a client claim). Delete asks first
  (`DeleteConfirm`) and is its own permission. The footer says when it was last changed, not who. The form's unsaved-changes check is `countDeliveryChanges`.

## Proof of delivery (ePOD) (`pod/PodModal.tsx`, `PodViewer.tsx`, `SignaturePad.tsx`; `PATCH /:id/pod`)
- Captures **signee name, customer signature, driver signature and 1–4 slab photos** (+ notes); a pickup uses the same two marks with different wording (the customer or carrier collecting signs where a customer would, the staff
  member handing over where the driver would; a **return** is recognised before the pickup / delivery question: its two roles mean the opposite). **Every rule about what makes an ePOD valid is the server's.**
- **`PATCH /:id/pod` writes the proof and "completed" and nothing else, for the office too** (the old save echoed the cached ticket and undid edits, O2). The signature pads reset only when the ticket **id** changes (O3).
  **Signing stamps the packing-list PDF on the server** ("<packing list #>_signed.pdf"); a fresh signature drops the previous stamped copy; signatures and photos go to the file store so the ticket stays small.
- **Clearing signatures** is `clear_pod_signatures` (`DELETE /:id/pod`) and leaves the ticket "awaiting re-sign".

## Order search (`search/DeliveryOrderSearch.tsx`, `deliverySearch.ts`, `GET /deliveries/search`)
- One text box, two jobs: it filters what's loaded, and its dropdown searches **every date** by SO # / company. Picking a result jumps to that week (widening a one-branch filter if needed); office also gets the ticket opened.
  **Drivers are refused on the server**; scope is the person's own `assignedLocations` plus transfers heading to them (**unlike the board, no branchless tickets**); `'*'` sees every branch. The result type is `{ results, total, more }`
  (the client's type still says list: `KNOWN_ISSUES.md`).

---

## Transfers between branches

- **Both branches can read a transfer; only the sender controls the shipment** (driver, ship date, dispatch, Pending, deletion): `canManageShipment` / `isReceivingTransfer` (`transferAccess.ts`). **Read access to both is never reused as shipping-write access.**
- **Counts on the Daily Reports**: outgoing on the sender's **ship day**, incoming on the receiver's **arrival day**, **only once the sender has it on a truck**, never cancelled (`docs/DAILY_REPORT_RULES.md`).
- **Incoming transfer form** (`form/IncomingTransferForm.tsx`, `PATCH /:id/receiving`): the receiving branch changes **only expected delivery date, slab count and status** — Scheduled / Delayed / Completed / Cancelled
  (`RECEIVING_STATUSES`, owner 2026-11-03) — **locked until the sender has it on a truck; once cancelled only the sender restores it**. **Completed = received** on this side: setting Completed marks it received, leaving
  Completed un-marks it, and **Mark received** (`PATCH /:id/receive`) completes it (`receivedFieldsForStatus` / `statusForReceived`). Pending inbound cards can't be dispatched by receiving users. Both branch rooms are notified.
- **Log arrival** (`form/LogArrivalForm.tsx`, office only, `POST /api/deliveries/arrivals`, `edit_delivery_schedule` at the person's **own** branch, rules `transferArrival.ts`): a transfer the sender never logged, recorded by the
  receiver. Saved as the **sender's** transfer, **ship date = arrival day** (owner), completed and received, with `arrivalLogged`; the card reads "Logged by Seattle on arrival". The body carries its own id (a retry answers 200 `alreadySaved`);
  **the Transfer # is required, and one already on the schedule from any branch is a 409** (see *One live ticket per number*); a truck can't have arrived tomorrow. **Its line is added to BOTH branches' Daily Reports even when submitted** (`addTransferToSubmittedReports`, the one place a submitted
  report gains a line without being reopened), and the sender's Daily Report email list is told (`src/services/transferArrivalEmail.ts`).
- **Open (`KNOWN_ISSUES.md`)**: issue **7** (a driver assigned after the arrival day's 11:59 PM auto-submit never reaches that report); question **B** (which drivers the form lists when one branch logs for another).

## One live ticket per number (2026-12-21, on `feat/one-live-delivery-per-number`)
Owner's calls: a number is on the schedule **once**. Rule and every word it shows: `src/utils/deliveryNumber.ts` (tested; never re-implement it).
- **What counts.** The SO / invoice # of a delivery, will call or return (the SO, else the invoice number) and the Transfer # of a transfer (both live in `soNumber`). **Three spaces**: transfers (unique **company-wide**,
  whichever branch logged it), returns (**a return may reuse its order's number — owner, 2026-12-21**: a return of 48213 sits beside delivery 48213; two live returns of 48213 can't, the second says `48213/2`) and everything else (**jobsite and will call share one**). **Live = not cancelled**: pending, scheduled, delayed and completed all count;
  a cancelled ticket never blocks a new one, and bringing it back is refused while someone else holds the number.
- **Split deliveries are told apart by a typed suffix** (owner): `48213`, `48213-1`, `48213/2` are different numbers; `48213/1` and `48213-1` are the **same** (a trailing /N is read as -N). The key is trimmed, case-folded, inner spacing collapsed; **a prefix is never stripped**
  (`SO-48213` ≠ `48213`). Empty, `TBD`, `TBA`, `N/A`, `NA`, `none`, `unknown`, `0`, `-`, `?` mean "no number yet": never checked, never unique (`NUMBER_PLACEHOLDERS`, kept equal to the migration by a test).
  Typing `48213` while `48213-1` is live only **mentions** it ("another part of the same order"), never blocks.
- **Where it is checked.** `numberRefusal` (`src/services/deliveryNumberCheck.ts`) before every write that makes a ticket take a number: `POST /deliveries` (create and edit, un-cancel included), `/status`, `/assignment` (restoring a cancelled one / changing its kind)
  and `POST /deliveries/arrivals`. **An ordinary edit of a ticket that already holds its number is never questioned** (`needsNumberCheck`), so an old duplicate can still get an ePOD or a new date. The answer is a 409
  `{ code: 'number_taken', existingId, location, date / expectedArrivalDate, status, createdBy, canOpen, canMove, moveVia }`; **another branch's ticket answers with only its branch and status** (`canSeeTicket`, the board's own read rule).
  `GET /api/deliveries/number-check?number=&deliveryType=&excludeId=` (needs `edit_delivery_schedule`) is the as-you-type lookup the forms use (debounced 400 ms, `useNumberCheck`).
- **The database is the backstop.** Migration `0058` (Postgres only): partial unique indexes `deliveries_live_number_key` (transfer / order space × the normalized `so_number`) and `deliveries_live_invoice_key` (the invoice number when there is no SO), `created_by_name`.
- **Old duplicates are left alone (owner, 2026-12-21).** The 2026-12-21 dry run on live found **51** numbers on more than one live ticket (≈40 one order delivered in parts with no `/2`, ≈12 a return reusing its order's number, ≈8 probable real double entries,
  none cancellable by the script because they are completed / signed). Migration `0058` marks **all but the newest ticket of each group** `number_legacy = true`; both unique indexes and the number check skip legacy tickets (the newest still holds the number, so a *new*
  ticket on an old number is refused). **Never set `number_legacy` anywhere else**, and a save must carry it (`deliveryDoc` / `deliveryRowOf` do). The ≈12 returns reusing their order's number are therefore **not** duplicates any more (the owner decided returns may), so only ≈39 groups are old duplicates.
  A save that races past the check gets `NumberTakenError` (`src/db/deliveries/numberTaken.ts`) and the same 409. The JS key does the index's steps first, so what the index calls equal the rule does too (a test runs both on Postgres). **MongoDB can't hold the index**
  (`partialFilterExpression` has no `$ne`): on Mongo only the route check applies, and Mongo is the stale copy.
- **The form.** Add / Edit delivery and Log arrival show **"Already on the schedule: Seattle, Dec 22, scheduled"** under the number box (`form/NumberNotice.tsx`) with **Open it** and **Move it to this day**; **there is no "save anyway"**. Open it opens that ticket in this form (a receiving
  branch gets the Incoming transfer form; typed changes ask first). Move it uses the board's own writes (`handleMoveExisting`: the sender's `PATCH /assignment`, a receiving branch's `PATCH /receiving` expected date) and is offered only when the person may move it and it isn't completed, signed for or received.
  A refused save shows the same notice. **A new transfer needs its Transfer #** on both forms (older tickets without one can still be edited); Log arrival's is required.
- **Who put it there.** New tickets carry `createdByName` (set by the server on create only; arrivals use the person who logged them); older tickets say nothing.
- **The sender logging a transfer the receiver already logged** finds it by number, so they open that one (it is theirs: `location` = sender) and fill in ship date and truck there instead of making a second. Not built: if the receiver typed the wrong **From**, the real sender can't edit it (it belongs to the typed branch).
- **Clean-up** (`scripts/delivery-duplicates.ts`, rules `src/services/deliveryDuplicates.ts`): dry run lists every number on more than one live ticket and what it would cancel; `--apply` cancels (never deletes, activity-logged, stop numbers closed up). It proposes only **twins** (same customer, address, day, slabs; a transfer: same From and To),
  keeps the completed / signed / driver-and-day / oldest one, **never** cancels a completed, signed or received ticket, and lists (never touches) tickets on a day whose Daily Report is submitted. Parts of one order (48213 beside 48213-1) are printed as information, not duplicates.
  **Run it and apply it BEFORE migration 0058** — the unique index can't be built while duplicates exist.

## During a database cutover
- `DELIVERIES_WRITES_PAUSED` (`deliveriesWritesPause.ts`) answers 503 "back in a few minutes" to every delivery write; off in normal running.

## On a phone (under 640px)
- The **driver view is the phone screen**; the board has a card layout (`BoardCards.tsx`) and a table layout (`BoardTable.tsx`): check `BoardGrid.tsx` for which one a width gets before changing either. Phone pop-ups follow `CLAUDE.md` → Phones: pop-ups, sheets and the iPhone keyboard. **Never tried on a real iPhone**: the ePOD pads with the keyboard,
  photo capture and the driver stop list.

## Not built / not verified
- No by-screen design canvas for the board; a lasting log of who changed a ticket (the form says when, not who). **Not verified in the real app with real logins**: Log arrival end to end (both reports), the Incoming form, the column
  order form, an ePOD on a real phone, a branch-only driver's transfer (the visiting column was only checked in jsdom).

## Where the rules live (never re-implement)
`src/utils/deliveryTypes.ts` (placement, `ticketAccentFor`, `customerDropOff`), `deliveryWeek.ts`, `stopGrouping.ts`, `deliveryColumns.ts`, `deliveryAccess.ts`, `transferAccess.ts`, `transferArrival.ts`, `deliveryForm.ts`, `deliverySearch.ts`,
`deliveryPickup.ts`, `locationStops.ts`, `packingListPdf.ts`, `deliveriesWritesPause.ts`, **`deliveryNumber.ts`** (one live ticket per number); server `src/routes/deliveries.ts`; client `src/api/deliverySchedule.ts`; screens `src/features/delivery/` (`board/`, `driver/`, `form/`, `pod/`, `search/`).
Tests: `deliveryAccess.test.ts`, `deliveryStops.test.ts`, `deliveryColumns.test.ts`, `transferArrival.test.ts`, `src/features/delivery/delivery.test.tsx`, `IncomingTransferForm.test.tsx`, `LogArrivalForm.test.tsx`, `deliveryNumber.test.ts`, `src/routes/deliveryNumbers.test.ts` (both databases and the index), `form/NumberCheck.test.tsx`, `deliveryDuplicates.test.ts`, the `*.test.ts` beside each util.
