# Check In: rules and guidelines, by screen

Check In is three screens that share **one Users & Roles card, "Check In"**, one rules file
(`src/utils/checkInAccess.ts`) and one record (`OfficeCheckIn`, saved with `PUT /api/checkin/:id`):
**1. Check In** (the staff `/checkin` page and the visitor **self check-in kiosk** `/self-checkin`, QR / NFC),
**2. the Check-In Log** (`/sales` → Check-In Log, and the old standalone `/checkin-log`), and
**3. the Selection Sheet** (opened from a visit in the Log: edit, print, email). Code:
`src/features/checkin/` (`staff/`, `log/`, `selectionSheet/`), server `src/routes/checkIn.ts` at
`/api/checkin`.

**How to use this file.** Before adding, changing or removing anything in Check In, read "All Check In
screens", the heading of the screen you are touching, and the flows it opens, then check the change against each
"never / always / only" line. If the diff makes a line false, fix the line in the same commit.

**Source of truth.** This file is the by-screen reading of the Check In paragraphs of `CLAUDE.md` (Check In
permissions · Selection Sheet: one customer copy · Code layout · Forms · Phones · Dates · Sales reps), plus
`checkInAccess.ts`, `checkInClock.ts`, `selectionSheet.ts` and my saved notes on the kiosk and the paused
starting rep. `CLAUDE.md` has the dates and owner quotes; search it for the names in backticks. If the two
disagree, `CLAUDE.md` wins and this file is fixed. Design canvases are at the end.

Standing rules that apply here too: push to `main` only when told; migrations are applied on Render **before**
the push and the Lambdas are deployed after; ≥ 90 % coverage per pushed source file; **no email is sent to a real
person from a test or a dry run**; nothing below has been opened in the real app with real logins, on a real
kiosk tablet or on a real phone unless a line says so: say that in the answer.

---

## All Check In screens

**One permissions file, one card** (`src/utils/checkInAccess.ts`; `checkInAccess.test.ts` fails if a key has no
switch or lands on another card)
- **Check In** section: `create_checkins` (the Check-In button, the staff `/checkin` page, saving a check-in and
  its phone autofill) · `view_checkin_qr` (the QR / NFC self check-in codes) · `change_checkin_qr_domain` (the QR window's Target Domain URL; it was "admin role only" by name until 2026-12-18, so admin holds it from start-up and the field is read-only without it).
- **Check-In Log** section: `view_checkins` (the log, its exports, a sheet read-only) · `manage_checkins` (edit a
  check-in's visitor details and branch) · `delete_checkins`.
- **Selection Sheet** section: `edit_selection_sheets` (selections, prices, notes, rep) · `send_checkin_email`
  (email sheets, and the rep's automatic copy).
- **A new permission for any of these screens goes in that file, under its section; never a hand-typed string.**
  The routes, the screens, the side nav and the card all read it. The key names are the old ones (stored on every
  role); `CHECKIN_MIGRATION` gave both new keys once to every role holding `manage_checkins`.
- **A save to `PUT /api/checkin/:id` needs the switch for what it changes** (`missingEditPermission`):
  `DETAIL_FIELDS` (name, phone, email, fabricator company / name / phone, location) need Edit details;
  `SHEET_FIELDS` (builder name / phone, selections, printed notes, internal notes, sales rep, rep email) need
  Edit sheets; a body with both needs both. The server checks it; the screens call the same functions.
- **The Kiosk role** (seeded if missing, not a system role) holds only `create_checkins`: a front-desk tablet's
  login. **Anyone who can check in but open no Sales page** (`isCheckInOnly` in `navPins`) is sent from `/sales`
  and `/` to `/checkin`, and the header hides its Sales link.
- No route answers "any login": a customer or Kiosk login must not reach the Log or sheet routes.

**One branch clock** (`src/utils/checkInClock.ts`, tested, shared by server and browser)
- A check-in belongs to the day and month of **its own branch's clock** (`checkInZone`, `src/config/branches.ts`;
  a branch it doesn't list is Pacific): an Atlanta visit at 12:30 AM on Oct 1 is an October visit for everyone,
  including a Seattle admin. **The list's month filter and Today / Month counts, the dates and times on the Log
  and the exports all go through it**, so they cannot disagree with each other or with the **Daily Report's
  visitor count**, which counts by the same rule. Never format a check-in's time in the browser's own zone.

**New visits start with no sales rep** (since 2026-10-12): `NEW_VISITS_START_WITH_REP = false` in
`src/routes/checkIn.ts`, so new visits and their Selection Sheets start with **None** (the front-desk kiosk is
often signed in as a manager). Customers and deliveries still use the starting-rep rule. To restore it, set the
flag to `true` and update the "Paused" note in the Sales reps section of `CLAUDE.md`; the paused route tests
re-enable themselves.

**Shared rules**: dates are the shared calendar; the Log's Filters panel uses a `MonthPicker` and a `YearPicker`
(clearing the year clears the month); rep dropdowns are `RepPicker` (search, None first, branch headings, "(you)");
location dropdowns are `LocationPicker`; forms follow `FORM_TEMPLATE.md`; phone pop-ups follow `CLAUDE.md` →
Phones (below).

---

## Screen: Check In — the staff page (`/checkin`, `staff/CheckInPage.tsx`, `StaffCheckInForm.tsx`)

Needs `create_checkins`. The site header is hidden on this page (`/checkin` is in `hideHeader`); it has its own
Sales / Sign out row (`StaffTopNav`).
- **Visitor Check-In** form: **Name\*, Phone Number\*, Fabricator Company\*, company phone\*** (a company phone
  under 10 digits is refused). Phones are formatted as typed (`formatPhoneInput`).
- **Phone autofill** (`GET /api/checkin/lookup`, `create_checkins`): on leaving the phone box with 10+ digits it
  looks the visitor up and fills the other fields; a failed lookup just means no autofill (the form still works).
  **There is a way out of a wrong autofill**: the reset button wipes the form back to blank.
- The branch is the person's: the staff page and the QR modal default to the **first assigned branch** (check
  how a new branch behaves before launching it). Saving is `POST /api/checkin` (`create_checkins`); the new
  visit starts with **no rep** (flag above).
- Real-time: a change emits `checkin_update` to the **branch's socket room** (`io.to(room)`), read through
  `req.app.get('io')`, never a captured module-level `io` and never a plain broadcast to every socket.

## Screen: Check In — the self check-in kiosk (`/self-checkin`, `staff/SelfCheckInKiosk.tsx`; QR / NFC)

- A visitor's own check-in on a kiosk tablet or their phone. **`/self-checkin` takes its branch only from
  `?location=<Branch>`.** With no parameter it shows **"Kiosk Setup Required"** and checks nobody in; **a
  misspelled branch gets a 400** (`POST /api/checkin/self` matches the name case-insensitively against real
  `Location` documents). There is **no silent fallback to Seattle** in self mode (a kiosk without the param used
  to file every visit under Seattle). **Every QR / NFC link must carry `?location=<Branch>`.**
- **When a branch's visitor counts look wrong, check the QR / NFC URL first. When launching a branch, do one test
  scan and confirm the visit lands under that branch.** (As of 2026-10-07 production had never recorded a self
  check-in, so each new branch's first scan is the real test.)
- `POST /api/checkin/self` is rate limited (`selfCheckInLimiter`: 6 per 10 minutes). It is the only unauthenticated
  Check In write; keep it that way and keep its validation strict. The general `/api/checkin` route is for
  staff / kiosk logins.
- The kiosk page is full-screen (`kiosk-fullscreen`, theme class) and hides the site header (`isSelfCheckInPage`).
- **QR / NFC codes** are made in the Log's **QR codes** modal (`log/QrCodesModal.tsx`, `useQrCodes.ts`;
  `view_checkin_qr`); the QR modal defaults to the first assigned branch.

## Screen: the Check-In Log (`CheckInLogPage.tsx`, `CheckInLogTab.tsx`, `log/`)

Needs `view_checkins`. A list of check-ins by month with a stats strip, filters and exports.
- **Stats** (`CheckInStats.tsx`, `GET /api/checkin/stats`): "Today's Visitors" and the month's count, **both on
  each visit's own branch clock** (above).
- **Filters** (`CheckInFilters.tsx`): the Month and Year pickers (shared `MonthPicker` / `YearPicker`), location
  and search; the Log has its own filter panel. A location filter is a `LocationPicker`.
- **List**: a table on a computer (`CheckInTable.tsx`), cards on a phone (`CheckInCards.tsx`); the shared
  `Pagination` (25 / 50 / 100, default 50). **On a phone the pager scrolls with the list**, never pinned (end of
  `CheckInLogPanel.css`). A row opens the detail (`CheckInDetailModal.tsx`).
- **Detail**: visitor details are editable only with `manage_checkins` (read-only otherwise, with the sheet
  read-only too without Edit sheets); the **Selection Sheet** opens from the visit's clipboard button.
  **Delete** needs `delete_checkins` and asks first (today with the browser's own `window.confirm` in
  `useCheckInLog.ts`: a known departure from the forms template, not a pattern to copy).
- **Exports** (`exportCheckInLog.ts`, `src/utils/checkInExport.ts`, `checkInLogPdf.ts`; `view_checkins`): Excel
  and PDF follow the current filters. The Excel is read page by page (`EXPORT_MAX_PAGES` = 50 of up to 1,000
  rows) and says when it was cut (`truncated`); the **PDF is capped at `CHECKIN_PDF_MAX_ROWS` = 5,000** (Letter
  landscape, eight columns, survives characters its font lacks). Dates and times in both use the branch clock.
- ⋯ (`CheckInMoreMenu.tsx`): the exports and the QR codes entry.
- Server: `GET /api/checkin` (list, month window on each branch's clock), `/export.pdf`, `/stats`, `/:id`,
  `DELETE /:id`; all behind `requirePermission(view_checkins / delete_checkins)`.

## Screen: the Selection Sheet (`selectionSheet/SelectionSheetForm.tsx`; rules `src/utils/selectionSheet.ts`)

A sheet is a check-in's **sales rep**, up to **12 material rows** (`SHEET_ROWS`; 3 visible to start,
`MIN_VISIBLE_ROWS`: material / lot / slab numbers / size / price per SF), **internal notes** and **printed notes**;
it lives on `OfficeCheckIn` and saves with `PUT /api/checkin/:id`. Editing needs `edit_selection_sheets`;
reading needs `view_checkins`.
- **Price / SF** is optional per row, typed like Holds' ("68", "$1,250.50"), stored as **whole cents**
  (`priceCentsPerSf`); a bad price shows "Enter the price like 12.50" (`PRICE_ERROR`) and blocks that save.
  **Internal notes are staff only: never printed or emailed to anyone** (`internalNotes`). **Printed notes**
  (`specialNotes`) go on every printed / emailed copy.
- **Saving is stale-safe**: the body carries `expectedUpdatedAt`; the unsaved-changes check counts changes with
  `countSheetChanges`; the form follows `FORM_TEMPLATE.md` (no Cancel, ✕ asks). The server cleans selections
  (`cleanSelections`).
- **Slab-tag scanner** (`scanTag.ts`, `readTagPhoto.ts`, `tagImage.ts`; rules `stoneLabel.ts`, `tagLine.ts`,
  `tagPhoto.ts`, tested): a photo is read for barcodes (zxing-wasm) then each tag's line (Tesseract); it fills
  lot / slab / size / material only when the lot may be matched to stock; **wrong-rotation garbage is rejected**;
  one row per lot with its slabs together. A row shows a note after a scan (what was filled, or why it couldn't be
  read). The scan itself is **checked by hand on real tag photos**; a scan locks removing rows while it runs.
- **Rep emails**: a Save emails the **sales rep** automatically (`send_checkin_email`): **prices and printed notes
  included, never internal notes**. A price change re-triggers it; an **internal-notes-only change does not**
  (`repEmailSnapshot` decides).

### The customer copy: printed and emailed (direction A of the canvas **Selection Sheet — customer copy**)

What a customer or fabricator gets is **the same sheet printed or emailed**. **What it says is `sheetDoc` in
`src/utils/selectionSheet.ts` (tested); `buildSelectionSheetHtml` (print) and `selectionSheetEmailHtml`
(`src/services/emailService.ts`) only lay it out: change both together.**
- Content: the logo + "Stone Selection" with the day and branch; **Prepared for / Fabricator / Your sales rep**
  (each a name over a phone or email); **Your selections** (#, material, lot, slabs, size, **Price / SF only when
  asked**; **no slab count per row**; "Ask your rep" for a material with no price); **Notes** (printed notes
  only); the **Hold Policy** word for word plus three steps (`HOLD_POLICY`, `holdSteps`); a footer with the
  branch address left and **its phone right** (`letterheadFor(loc).phone`, only with the branch's own address).
- **Print / Email pop-ups**: no Cancel (✕ only); the Email pop-up asks **Home Owner** (their email, without prices
  first) or **Fabricator** (a typed address, since a check-in keeps no fabricator email; **with prices first**);
  both send the same sheet; each acts immediately; **prices default to off**. Subject "Selection Sheet: <name>",
  sent as **"Easy Stones"** (owner, 2026-11-07), **reply-to the rep**.
- **Print page** sets `@page { margin: 0 }` so browsers print no date / about:blank / page count of their own.
- **The email is fluid, with no media queries, and must survive a forward** (an Outlook forward drops
  `text-align` and `text-transform`): the three people are blocks in an `align="left"` cell written with no space
  between them (three across on 600px, one per line on a phone, each width a table width attribute); labels typed
  in capitals; one row per material. **A forward also ignores `color: inherit`** (links go blue) **and a `<div>`'s
  width / height**: name colours outright, size with table-cell attributes, space with margins or padding.
- **Dark mode** shows the gold mark (`favicon.png`) beside "EASY STONES" as text, never the full logo image (its
  dark lettering vanishes); phones / emails are our own `tel:` / `mailto:` links in the text's colour.
- Every email goes through `sendEmail` (never its own transport); the sender name is `SENDER_NAME`. No real
  email is sent from a test.

## On a phone and on a kiosk

- Every phone pop-up or sheet follows `CLAUDE.md` → Phones: pop-ups, sheets and the iPhone keyboard (pinned to
  the screen, page locked, 16px text boxes, never sized from `visualViewport`, covers the whole screen behind).
  The Log's pager on a phone scrolls with the list.
- The kiosk is a full-screen page; the staff page has its own top row. Neither shows the site header.
- **Never tried on a real kiosk tablet or iPhone with real logins**: the QR / NFC scan, the Log's phone cards and
  the Selection Sheet's tag scan and keyboard.

---

## Not built / open (do not assume)

Restoring the starting rep for new visits (paused by the owner's request); a per-branch check of the staff page /
QR modal default branch (they still default to the first assigned branch); reading a deleted check-in back.
Never opened in the real app with real logins: a real self check-in at every branch, the forward test of the
customer email in Outlook / Gmail on a phone, and the PDF export in a real reader.

## Where the rules live (never re-implement)

`src/utils/checkInAccess.ts`, `checkInClock.ts`, `checkInExport.ts`, `checkInLogPdf.ts`, `selectionSheet.ts`,
`stoneLabel.ts`, `tagLine.ts`, `tagPhoto.ts`, `src/config/branches.ts`; routes `src/routes/checkIn.ts`
(`/api/checkin`: `POST /`, `POST /self`, `GET /lookup`, `GET /`, `/export.pdf`, `/stats`, `/:id`, `PUT /:id`,
`POST /:id/send-email`, `DELETE /:id`); email `src/services/emailService.ts`; screens `src/features/checkin/`.

## Design canvases (claude.ai artifacts)

Selection Sheet — customer copy `F6qJqYpyfiuWiqyvaS8Viz` · Selection Sheet price / notes mockup
`VjjzPT6QRMaDWa3G9WVCCd`. All at `https://claude.ai/artifact/<id>`.
