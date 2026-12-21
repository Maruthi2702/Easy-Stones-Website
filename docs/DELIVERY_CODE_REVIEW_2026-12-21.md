# Delivery schedule code review

Dec 21, 2026 · Repo Maruthi2702/Easy-Stones-Website at commit 6838b08 · read-only review, no code changed

## How to use this

Each numbered item is written so you can paste it into Claude Code in VS Code as one task. Line numbers are from `main` at 6838b08. Impact is High / Medium / Low; effort is S (an hour or two), M (half a day to a day), L (more). Before each change, follow `RULES_INDEX.md` and `CLAUDE.md` as usual (grep every user before removing anything, update the rules file in the same commit).

## The workflow, end to end

- **Create / edit**: `DeliveryForm.tsx` (rules in `src/utils/deliveryForm.ts`) → `saveDelivery` in `src/api/deliverySchedule.ts` → `POST /api/deliveries` (`src/routes/deliveries.ts:756–983`), an upsert by a client-made id (`del_<time>_<random>`).
- **Pending → truck**: drag → `PATCH /:id/assignment` (1190); reorder → `PATCH /deliveries/order` (1302); stop numbers kept 1, 2, 3 by `renumberRuns` (370).
- **Status / cancel**: `PATCH /:id/status` (1151). Delete: `DELETE /:id` (1452).
- **Transfers**: sender edits via POST; receiver via `PATCH /:id/receiving` (1009) and `PATCH /:id/receive` (1416); unlogged arrivals via `POST /deliveries/arrivals` (1075), which also writes both Daily Reports and emails the sender.
- **Proof of delivery**: `PATCH /:id/pod` (986) → same upsert with `podOnly`; signatures stamped onto the packing list on the server (`pdfSigner.ts`), files to S3; `DELETE /:id/pod` (1473) clears it.
- **Packing list**: `POST /deliveries/upload-packing-list` (1556), with an inline-base64 fallback through POST.
- **Reads**: `GET /api/deliveries` (week / pending / cancelled, 563), `/search` (716), `/:id` (741). Driver columns come from `/api/salesreps`, filtered in the browser.
- **Live updates**: `emitDeliveryUpdate` (331) → Lambda relay → WebSocket rooms per branch; the browser cache and a 3-second fallback poll live in `src/api/deliverySchedule.ts`.
- **Data**: Postgres table `deliveries` (`src/db/schema/operations.ts:20`), reached through `src/db/deliveries/` which still translates MongoDB-style filters into SQL (`filter.ts`).

## High impact

### 1. The server fetches any link pasted as a packing list

- **Where**: `src/utils/pdfSigner.ts:39–57` (`fetchPdfBytes`), `src/routes/deliveries.ts:886–899`, `src/features/delivery/form/usePackingList.ts:71–75`.
- **Problem**: “Paste link” saves any text as `packingListUrl`. When a driver signs, the server `fetch()`es that address with no host check, no timeout and no size cap. Anyone with edit rights can make the Lambda call internal or slow addresses, or hang until it times out. The relative-URL fallback (line 53) never works on Node.
- **Do**: On save, accept `packingListUrl` only if it is one of our stored files (`isFilesCdnUrl` / `isHostedFileUrl` in `src/utils/fileUrls.ts`) or empty; answer 400 otherwise (keep an outside link in a separate `packingListLink` field that is never fetched). In `fetchPdfBytes` allow only our file host, add `AbortSignal.timeout(10000)` and a 20 MB cap, and remove the relative fallback. Refuse any scheme other than https. Add tests.
- **Impact** High (security) · **Effort** S

### 2. Packing lists over about 4.5 MB will stop uploading once Render is retired

- **Where**: `deliveries.ts:420–423` (multer, 15 MB), `usePackingList.ts:42–68`, `src/server/lambdaForward.ts:41`.
- **Problem**: Today Render keeps any request over 5 MB. On Lambda the body limit is 6 MB, and a binary upload grows by a third on the way, so a PDF over about 4.5 MB fails. The fallback then sends the PDF as base64 inside `POST /api/deliveries`, which is even bigger, so both fail.
- **Do**: Move the upload to the staged-upload path the app already has (`src/api/stagedUpload.ts`, `src/services/stagedUploads.ts`, presigned S3): browser → S3, then the server checks the `%PDF-` bytes, reads the text for autofill and keeps the key. Delete the inline-base64 fallback in `usePackingList.ts` and the base64 branch in `saveDeliveryRoute` (lines 846–879).
- **Impact** High (breaks after the move) · **Effort** M

### 3. Contract-freight ePOD certificates say “Driver”

- **Where**: `certificateWordingFor`, `deliveries.ts:194–210`.
- **Problem**: It treats a column as 3rd-party only if its id is `trk_3rd_party` or a 24-character user id. The real 3rd-party column is `drv_3rd party - delivery`, which matches neither, so its stamped certificates use the delivery wording. `driverNameFor` (213) already handles `drv_` ids correctly. Found by reading the code; confirm on one signed 3rd-party ePOD.
- **Do**: For `drv_<username>` ids, look the user up by username (as `driverNameFor` does) and test `THIRD_PARTY_NAME`; better, use a stored flag (see item 11). Add a test with `drv_3rd party - delivery`.
- **Impact** High (wrong legal wording) · **Effort** S

### 4. The main save accepts whatever the browser sends

- **Where**: `saveDeliveryRoute`, `deliveries.ts:756–980`; `validateDeliveryValues` in `src/utils/deliveryForm.ts:193` is run only by the form.
- **Problem**: No server-side validation and no list of allowed fields. A request can set `receivedAt`, `receivedBy`, `arrivalLogged…`, `routeNumber`, bad dates or a text slab count. A wrong status or type hits the Postgres check and comes back as a 500 instead of a 400. Create and edit are the same call (upsert by a client id), and there is no conflict check, so two people editing one ticket silently overwrite each other.
- **Do**: Split into `POST /api/deliveries` (create; 409 if the id exists) and `PUT /api/deliveries/:id` (edit). Pick allowed fields from the body, run `validateDeliveryValues` plus date / time / number checks on the server and answer 400 with field errors. Add `expectedUpdatedAt` like the Selection Sheet and answer 409 when it is stale. Update `saveDelivery` in `deliverySchedule.ts`.
- **Impact** High (data integrity) · **Effort** M

### 5. A driver login can change any stop at their branch

- **Where**: `PATCH /:id/status` (1151–1182) and the driver branch of POST (778–788); both scoped by branch only (`scopeShipmentWrites`, 267).
- **Problem**: A driver can cancel, move to Pending, complete or sign another driver’s stop, as long as it is at their branch.
- **Do**: When the caller is a driver (`isDeliveryDriver`) without Edit, add `truckId: 'drv_<username>'` to the filter and allow only Scheduled / Delayed / Completed. Refuse an ePOD on a cancelled ticket (today line 787 re-completes it). Add tests in `src/routes/deliveryAccess.test.ts`.
- **Impact** High (permissions) · **Effort** S

### 6. Drivers’ phones download every stop at their branch

- **Where**: `src/features/delivery/driver/DriverView.tsx:56–130`.
- **Problem**: The phone loads the whole branch week (names, addresses, notes for every driver), then finds its own stops by matching names and ids. Slow on cellular, more data than a driver should hold, and fragile if a name changes.
- **Do**: Add `GET /api/deliveries?mine=true` (or `/api/deliveries/my-stops?date=`) that filters `truckId = drv_<username>` on the server and sends the customer phone too (closes the open “Call button never shows” item in KNOWN\_ISSUES.md). Make driver-only logins use it and refuse the branch-wide list for them.
- **Impact** High (speed + privacy) · **Effort** S–M

## Medium impact

### 7. The list endpoint can return the whole table

- **Where**: `deliveries.ts:633–635` (`baseQuery = {}`) and 608.
- **Do**: Answer 400 unless `startDate` + `endDate` (max 62 days apart), `pending=true` or `cancelled=true` is given. Nothing in the app calls it without them.
- **Impact** Medium · **Effort** S

### 8. Live updates on AWS miss some boards and arrive twice for others

- **Where**: `deliveryRoomsFor` / `emitDeliveryUpdate`, `deliveries.ts:311–339`; `src/lambda/relay.ts`; also `truck_update` (518) and `delivery_columns_update` (556).
- **Problem**: For a ticket with no branch it lists the open rooms from `io.sockets.adapter.rooms`, which the Lambda relay doesn’t have, so on AWS those updates reach only the all-branches room (the old O5 bug is back). Emitting once per room means a person in two rooms gets the same update twice. `truck_update` and `delivery_columns_update` go to everyone connected.
- **Do**: Emit once with `io.to([...rooms]).emit(...)`. For branchless tickets, use every branch room from `staffData.locationNames()`; better, refuse a save with no branch and backfill the rest. Send column / truck events only to delivery rooms. Same fix for the copy of this loop in `server.ts:1824–1827` (driver handover).
- **Impact** Medium · **Effort** S

### 9. The 3-second fallback poll is heavy on Lambda

- **Where**: `startPolling`, `src/api/deliverySchedule.ts:258–269`; `useScheduleData.ts` (scoped refetch).
- **Problem**: While a tab’s socket isn’t joined, it fetches week + Pending + Cancelled every 3 seconds, and each poll also tells a branch-filtered board to refetch its own three lists: up to 6 Lambda calls per tab every 3 seconds, and the tab compares whole lists with `JSON.stringify` each time.
- **Do**: Back off (3 s → 10 s → 30 s), stop while the tab is hidden, and add one endpoint `GET /api/deliveries/board?start=&end=&location=` that returns `{ week, pending, cancelled }` in one call. Use it for both the poll and the scoped board.
- **Impact** Medium (cost + speed) · **Effort** M

### 10. Board loads carry full ticket rows

- **Where**: `src/db/deliveries/postgres.ts:15–32`, `deliveryDoc.ts` (`projectDelivery`), `DELIVERY_LIST_PROJECTION` (`deliveries.ts:351`).
- **Problem**: On Postgres every column is read (including signature and photo text, which can be inline data when an upload failed) and the projection is applied in JavaScript afterwards, so the database and Lambda still move the heavy data.
- **Do**: Add a slim select for lists, searches and broadcasts (only the columns the card shows). Consider moving the `pod_*` columns to a `delivery_pods` table (one row per ticket) so the main row stays small.
- **Impact** Medium · **Effort** M

### 11. Driver columns are worked out in the browser

- **Where**: `fetchDriverUsers`, `src/api/deliverySchedule.ts:736–791`; `src/utils/deliveryColumns.ts`.
- **Problem**: The board downloads the whole `/api/salesreps` list and filters drivers and branches client-side. Column colours come from list position, so they change when someone is added. The 3rd-party column is recognised by a name pattern.
- **Do**: Add `GET /api/deliveries/columns?location=` that returns the ordered columns (applying the branch’s saved order on the server), each with a stored colour and an `isContractCarrier` flag. Then answer question B in KNOWN\_ISSUES.md (issue 4).
- **Impact** Medium · **Effort** M

### 12. Delete is permanent, unlogged and leaves files behind

- **Where**: `DELETE /:id`, `deliveries.ts:1452–1470`.
- **Do**: Soft delete (`deleted_at`, `deleted_by`, `delete_reason`, hidden from every read) or at least write `logDeliveryActivity` before deleting and remove the packing list / signed PDF / signature files after the commit. This also makes the duplicate clean-up script reversible.
- **Impact** Medium · **Effort** S–M

### 13. Clearing an ePOD deletes files before the record changes

- **Where**: `deliveries.ts:1488–1517`.
- **Do**: Update the record first, then remove the old files (wrapped in `track()`), so a failed update never leaves a ticket pointing at deleted files.
- **Impact** Medium · **Effort** S

### 14. Every drag waits for the server, then refetches

- **Where**: `src/features/delivery/useScheduleActions.ts` (`applyUpdatedList`, `warnIfSubmittedDays`); `useScheduleData.ts` (`refreshScoped`).
- **Problem**: A move on a branch-filtered board is one PATCH plus three GETs, then a fourth call to `/api/daily-reports/submitted-days` for the warning.
- **Do**: Apply the returned ticket locally (optimistic move, rolled back on error) and only refetch on failure. Have the PATCH answer include `submittedDays` so the warning needs no extra call.
- **Impact** Medium (feel of the board) · **Effort** M

### 15. Dragging has no conflict check

- **Where**: `PATCH /:id/assignment`, `deliveries.ts:1252–1290`.
- **Do**: Put the `status`, `truckId` and `date` read into `existing` into the update’s filter (as `/receiving` does at 1048) and answer 409 “This delivery changed, refresh” when it no longer matches. Also refuse a type change to Transfer here without From / To.
- **Impact** Medium · **Effort** S

### 16. Pending and Cancelled silently stop at 500

- **Where**: `deliveries.ts:603–607`.
- **Problem**: Sorted oldest first, so the newest orders are the ones missing, and nothing tells the user.
- **Do**: Return `{ items, more }` (or send a header) and show a banner when `more` is true.
- **Impact** Medium · **Effort** S

### 17. The database can’t use its own indexes for the board

- **Where**: `src/db/deliveries/filter.ts`, `src/db/schema/operations.ts:84–91`.
- **Problem**: Filters compare `coalesce(day::text, '')` and branch names through a join, so `deliveries_location_day_idx (location_id, day)` is never used; there is no index for Pending or Cancelled, and order search is an unindexed regex. Fine at about 1–2 thousand tickets today, slower every month.
- **Do**: Translate date filters into real `day` comparisons and branch names into location ids before building SQL. Add partial indexes for `status = 'cancelled'` and for Pending (`truck_key = ''`), and `pg_trgm` indexes on `customer_name` / `so_number` once search slows. Check with `EXPLAIN` on a copy.
- **Impact** Medium (grows over time) · **Effort** M

## Low impact

### 18. Every start-up renumbers every run ever

`renumberAllRuns` (`deliveries.ts:390`, called from `src/services/startupSeeds.ts:140`) reads every assigned ticket in history. It was a one-time clean-up. Limit it to runs from 30 days ago onward, or remove it. **Effort** S.

### 19. The signed PDF loses its packing-list name on a driver’s save

In `saveDeliveryRoute` (921–926) the name falls back to `delivery.soNumber` / `delivery.invoiceNumber`, but on the driver path `delivery` holds only the ePOD, and the `existing` projection (761–764) doesn’t load those fields. Load them and fall back to `existing`. **Effort** S.

### 20. Status “Pending” can be set while the ticket stays on a truck

`PATCH /:id/status` accepts `pending` without clearing `truckId`. Allow only non-placement statuses there; moving to Pending goes through `/assignment`. **Effort** S.

### 21. Dead code to remove (grep each first)

`trucks` table and `src/models/Truck.ts`, `GET/POST /api/trucks`, `getTrucks` / `saveTrucks` / `DEFAULT_TRUCKS` / `INITIAL_SAMPLE_DELIVERIES` in `deliverySchedule.ts`, `onUpdateTruck` / `handleUpdateTruck` (BoardGrid, ScheduleStage, useScheduleActions), the `localStorage.removeItem('manifest_…')` lines in `getDeliveriesForRange` (810–815), and the relative-URL fallback in `pdfSigner.ts`. **Effort** S.

### 22. Out-of-date notes in code and docs

`src/features/delivery/README.md` still says drivers save through `POST /api/deliveries` and that live updates are Socket.IO; `deliveries.ts` comments say Cloudinary and “every existing delivery has location ‘’” (243–246); `deliverySchedule.ts:807` says “100% MONGODB”. Fix the words while doing the items above. **Effort** S.

### 23. MongoDB leftovers are due for removal

Deliveries moved to Postgres on 2026-11-13 and the Mongo copy was kept for one month (due 2026-12-13). Remove `src/db/deliveries/mongo.ts`, the `DB_DELIVERIES` switch, `DELIVERIES_WRITES_PAUSED` and the parity tests, and stop building new rows from the Mongoose model (`new Delivery(...).toObject()` in `postgres.ts:96, 104`). Then `filter.ts` can be replaced by plain SQL reads (helps item 17). Follow the Mongo retirement checklist. **Effort** M.

### 24. Repeated small lists and rules

The status list is written twice (`deliveries.ts:1002` and `operations.ts:17`); import one. The `drv_<username>` id is built by hand in four places; add `driverColumnId(username)` to `deliveryTypes.ts`. `addDaysToDateStr` (`deliverySchedule.ts:156`) does its own date maths; use `calendarDates.ts`. **Effort** S.

## Hard-coded values

| Value | Where | Better home |
| --- | --- | --- |
| 12 stops per truck | `MAX_TRUCK_CAPACITY`, `deliverySchedule.ts:26`; `max = 12` in `deliveryForm.ts:227` | A per-branch (or per-driver) setting on the location |
| Column colours by list position | `TRUCK_COLORS`, `deliverySchedule.ts:658` | Stored on the driver / column |
| 3rd-party column by id and name pattern | `THIRD_PARTY_TRUCK_ID`, `THIRD_PARTY_NAME`, `deliveryPickup.ts:18–25` | An `isContractCarrier` switch on the user or role |
| Default time `'09:00 AM'` stored as text | `operations.ts:33` | A real time column; default per branch |
| Today in Pacific time | `pacificToday()` in `server.ts:1812` (driver handover), Pacific fallback in `branchNow` | The branch’s own clock |
| 3 s poll, 400 ms debounce, 10 min caches | `deliverySchedule.ts:268, 603, 673`, `useScheduleData.ts` | One config object in the module |
| 500 Pending / Cancelled cap, 100-stop reorder cap, 15 MB upload, 4 s PDF read | `deliveries.ts:603, 1310, 422, 1594` | Named constants in one place (fine as code, just gather them) |
| Freight start date `'2026-10-01'` fallback | `server.ts:3499` | Environment only, no fallback |

## How to split the files

The repo’s rule is to split by job, not by line count. These two files do too many jobs.

**`src/routes/deliveries.ts` (1,638 lines, about 7 jobs)** → a `src/routes/deliveries/` folder plus services:

- `routes/deliveries/index.ts`: builds the router from the parts below (keep the same paths and order; check against the route-table snapshot).
- `routes/deliveries/board.ts`: `GET /deliveries`, `/search`, `/:id`, and the new `/board`, `/columns`, `my-stops`.
- `routes/deliveries/tickets.ts`: create, edit, status, assignment, order, delete.
- `routes/deliveries/transfers.ts`: `/receiving`, `/receive`, `/arrivals`.
- `routes/deliveries/pod.ts`: `PATCH /:id/pod`, `DELETE /:id/pod`, packing-list upload.
- `services/deliveries/scope.ts`: `scopeDeliveryQueryToLocations`, `scopeShipmentWrites`, `userCanRequestLocation`.
- `services/deliveries/rooms.ts`: room names and `emitDeliveryUpdate`.
- `services/deliveries/stopNumbers.ts`: runs, `renumberRuns`, `renumberAllRuns`.
- `services/deliveries/podFiles.ts`: asset ids, `storeDeliveryPdf`, `storeSignaturePng`, `mergePodOntoExisting`, `derivePodVerified`, certificate wording, and the stamping step now inside the save.
- `services/deliveries/driverHandover.ts`: `upcomingDriverOrders` and `moveOrdersToPending` from `server.ts:1803–1840`, using `emitDeliveryUpdate`.
- Move `addTransferToSubmittedReports` out of `routes/dailyReports.ts` into a Daily Report service, so one route file no longer imports another.

**`src/api/deliverySchedule.ts` (1,080 lines, about 5 jobs)** → `src/features/delivery/api/`, matching the module layout in CLAUDE.md:

- `deliveriesApi.ts`: the fetch calls only.
- `scheduleCache.ts`: the week cache and `upsertDeliveryIntoCache`.
- `liveUpdates.ts`: socket, join, polling, connection status.
- `scopedWeeks.ts`: the remembered branch-weeks.
- `driverColumns.ts`: driver columns (thin once item 11 moves the work to the server).
- Keep `src/api/deliverySchedule.ts` as a re-export for one release so nothing breaks, then remove it.

**Nothing needs merging.** The small rule files (`deliveryTypes.ts`, `transferAccess.ts`, `transferArrival.ts`, `deliverySearch.ts`, `stopGrouping.ts`, `deliveryColumns.ts`) are each one clear job, shared by server and screen, and tested; keep them. The certificate wording objects in `deliveryPickup.ts` could move next to `podFiles.ts`. The screens (`DeliveryForm`, `PodModal`, `BoardGrid`, `DriverView`) are sized fine.

## Coding practice

What is good and worth keeping: rules shared by server and screen with tests, narrow PATCH routes instead of whole-record saves, the arrival id that makes a retry safe, branch-scoped live rooms, and the parity tests from the move.

What to change as you touch each route:

- Every route repeats `try { … } catch { console.error; 500 }`. Use one error handler with a request id in the log line, and let routes throw typed errors (400 / 403 / 404 / 409).
- Validation is hand-written per route. Give each write a pure `…Errors()` function in `src/utils/` (the repo’s own pattern, like `arrivalErrors`) and test it.
- `Loose` is used for tickets throughout the routes. Use the `DeliveryRecord` type from `src/types/delivery.ts`.
- `req.podOnly` is a flag set on the request to reuse the save. Pass a mode into an internal `saveTicket(...)` function instead.
- `console.log` of file URLs on every save (880). Remove or move to the structured log.

## Notes for your duplicate-delivery spec

- Ids are made in the browser (`deliveryForm.ts:348`, `LogArrivalForm.tsx:18`) and `POST` creates or edits by id, so a create can’t be told from an edit. Item 4’s split gives the duplicate check a clear place: the create path.
- There is no unique constraint on the order number. The arrivals check (1097–1110) reads, then inserts, so two at once can both pass. A partial unique index such as `(location_id, delivery_type, so_number) WHERE status <> 'cancelled' AND so_number <> ''` closes that race in the database.
- Two creates with the same id hit the `ticket_id` unique index and answer 500; answer `alreadySaved` instead.
- Delete is permanent (item 12), so run the clean-up script only after soft delete or a backup exists.

## What I couldn’t check

- I didn’t run the tests: this machine has no installed packages and runs Node 22, and the repo needs Node 24.
- Nothing was tried in the app, on a phone or on live data. Every item comes from reading the code at 6838b08.
- The Lambda findings (items 2 and 8) come from reading `lambdaForward.ts` and `relay.ts`, not from a live test.
- Item 3 needs one signed 3rd-party ePOD to confirm the wording.
- Ticket counts (about 1,150 on 2026-11-13) come from `src/db/deliveries/README.md`; I couldn’t read the live database.
