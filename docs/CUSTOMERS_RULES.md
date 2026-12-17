# Customers: rules and guidelines, by screen and tab

Sales → **Customers** (`src/features/customers/`; the page is `useCustomersPage.ts`, the list is `list/`,
the profile is `profile/` + `list/CustomerProfileHeader.tsx`, forms `form/`, imports `import/`, the
Visit-schedule modal `visitSchedule/`). Screens covered: **the Customers list**, **Add / Edit customer**,
**the customer drawer (basic card)**, **the customer profile** with its tabs **Visits · Resources · Contacts ·
Network · Sales Report · Details**, and **the imports**.

**How to use this file.** Before adding, changing or removing anything about customers, read "All customer
screens", the heading of the screen or tab you are touching, and the flows it opens, then check the change
against each "never / always / only" line. If the diff makes a line false, fix the line in the same commit.

**Source of truth.** This file is the by-screen reading of the Customers paragraphs of `CLAUDE.md`
(Customers: one API, one dropdown list · Sales reps · Customer profile header and tabs · Network · Details tab
· Sales Report tab · SPS customer import · Pagination · Locations · Dates · Forms) plus
`src/utils/customerAccess.ts`. `CLAUDE.md` has the dates, owner quotes and migration notes; search it for the
names in backticks. If the two disagree, `CLAUDE.md` wins and this file is fixed. Design canvases are at the end.

Standing rules that apply here too: push to `main` only when told; migrations are applied on Render **before**
the push and the Lambdas are deployed after; ≥ 90 % coverage per pushed source file; **the local `.env` is the
LIVE database, so test against a copy**; nothing below has been opened in the real app with real logins or on a
real phone unless a line says so: say that in the answer.

---

## All customer screens

**One API**
- Every customer route is under **`/api/customers`**: create `POST`, edit `PUT /:id`, delete `DELETE /:id`,
  the Customers list `GET /list` (+ `/cities`, `/view-counts`, `PATCH /bulk`, `POST /possible-duplicates`),
  password reset `PUT /:id/password`, active / inactive `PATCH /:id/active`, import and duplicates
  `/import/*`, `/duplicates/*`, bulk delete `POST /bulk-delete` + `/bulk-delete/undo`, sales
  `/:id/sales`, `/sales/preview`, `/sales/import`, the map `/map/*`.
- **Don't add a customer route anywhere else.** The cache-busting middleware in `server.ts` matches on the
  path; a create living at `/api/sales/customers` is why new customers didn't show in the dropdown for ten
  minutes. The old addresses (`/api/sales/customers`, `/api/partners…`, `/api/admin/customers…`) still answer
  as aliases until cached apps update (`KNOWN_ISSUES.md` → Cleanup due).
- **What a create or edit may write is `src/utils/customerRecord.ts`**: never the password, login state, the
  map point or the rep's name; `PROTECTED_CUSTOMER_FIELDS` (e.g. `sps.key`) is never written from a request body.

**One dropdown list**
- Every customer dropdown reads the shared list, **`useCustomerOptions()`** (`src/api/customerOptions.ts`; or
  SalesPage's `customerOptions`, which is the same list), shaped by `src/utils/customerOptions.ts`: the name
  rule, A–Z sort, the city under the name, search by name / city / contact. **Never map
  `/api/customers/dropdown` by hand.**

**One rep rule** (`src/utils/salesReps.ts`)
- Who can be picked as a rep: `isSalesRep` (sales_rep, manager, director, admin; never the shared `admin`
  login, drivers or CSRs). The customer rep picker and the list filter use `toSalesRepList` (by id;
  deactivated reps are kept, marked, for filtering; the Add / Edit form offers them only when already set).
- A rep dropdown **on a form** is `RepPicker`; a filter that ticks **several** reps is `RepFilterPicker`;
  both show: a search box, None / Unassigned first, then reps under a heading for their branch (branches and
  names A–Z, "Other" last) with you marked "(you)" (`groupRepOptions`). Don't filter `/api/salesreps` by hand.
- **A new customer starts with a rep by `startingRepFor`** (`useStartingRep()`): the person creating it if they
  are a sales rep, else that branch's Sales person (Users & Roles → Locations → Sales defaults), else what the
  screen did before. It never replaces a rep someone already set or picked.

**One location dropdown** (`LocationPicker`; `orderLocations` / `matchLocations` in `src/utils/locationFilter.ts`)
- The blank choice, the home location marked "· Home", then every other location A–Z, search from 8 choices.
  The Customer List filter and the import's branch mapping are checkbox lists that keep their own control but
  use `orderLocations`. **Never build a location `<select>`.**
- **The hidden "Demo" location** (App Store review login `app.review`, 8 invented customers) is left out of
  every dropdown by `locationsList()` / `locationNames()` (`HIDDEN_LOCATIONS`); its customers are ordinary
  customers, so logins that see every customer show them while they exist.

**Permissions** (`src/utils/customerAccess.ts`; Users & Roles builds the one Customers card from it; a new
Customers permission goes there, under its section, and nowhere else)
- `view_customers` (the list and the basic card) · `view_customer_profile` (the full profile; Admin only until
  switched on per role) · `export_customers` · `add_customers` · `import_customers` · `manage_customers`
  (edit; kept its old stored name) · `delete_customers` · `set_visit_schedule` (a branch's rhythms and a
  customer's override; Admin only until ticked; only for branches the person is assigned to).
- **Every other switch needs View** (`withCustomerViewRule`); Import alone adds + updates; **Edit never implies
  Delete**. The server and the screens call the same `can…` functions, so a button never offers what the API
  refuses. Every Customers route needs a permission check (no route answers "any login").

**Dates, forms, pagination** (shared rules)
- A date, month or year field is the shared calendar (`src/components/shared/calendar/`; plain string values,
  `onChange` gets the string; never a native date input; arithmetic goes in `calendarDates.ts`; don't wrap a
  picker in a `<label>`).
- Add / Edit customer follows `FORM_TEMPLATE.md` (FormModal, no Cancel, the ✕ asks about unsaved changes, `*`
  on required, no helper text, saving lock). Phone pop-ups follow `CLAUDE.md` → Phones.
- Every paginated list uses the shared `Pagination` + `usePagination()`: rows per page **25 / 50 / 100,
  default 50**; changing rows per page goes to page 1; changing a search / filter / sort calls `resetPage()`;
  pass `totalCount`. The Customer List keeps its page in the URL (`?p=`) but starts at `DEFAULT_ROWS_PER_PAGE`.

**Map point**: a customer's pin is geocoded on save; **`GOOGLE_GEOCODING_API_KEY` must differ from
`VITE_GOOGLE_MAPS_API_KEY`** (IP- vs referrer-restricted) or edited customers lose their map pin.

---

## Screen: Customers list

- Title with a gold count, search, the type tabs, filters, the ⋯ menu and the round Add; the table / rows are
  `CustomerTable.tsx` / `CustomerRowList.tsx`, with `ListFilterControls`, `ListFilterSheet` (phone) and
  `useListFilters`. The Customers list is the look the other pages copy (`CustomerList.css`, `--cl-*` tokens).
- **The list's rules are `src/utils/customerList.ts`**, shared by the screen and `GET /api/customers/list` so
  they cannot disagree: status labels and tones (`STATUS_META`: stored values unchanged; closed-out statuses
  get a hollow ring), the ⚠ data-quality checks **and the "Incomplete" saved view built from the same
  checks**, the saved views (`SAVED_VIEWS`), A–Z, and the role-scoped filter options. A new ⚠ check is added to
  the shared rule so the saved view finds it too.
- **Rep filter** is the multi-select grouped format above; the location filter is the checkbox list.
- **Selection bar** (`BulkBar.tsx`): Plan route, Copy emails, **Assign rep** and **Set status** (only with
  `manage_customers`), Export, Delete (only with `delete_customers`), Clear. **Bulk delete**
  (`POST /bulk-delete`, `customerBulkDelete.ts`, tested): every customer is saved whole to
  `customerdeletebackups` before removal, and **Undo restores it under the same id** so whatever points at it
  by id still finds it; above 10 the confirmation asks for the count to be typed; deleting a customer saves its
  visits' comments with it and Undo / merge-undo put them back.
- **⋯ menu**: Export to Excel (`export_customers`), Copy marketing emails, Import from Excel (`import_customers`),
  **Import from SPS**, **Import Sales Report**, Visit schedule (`set_visit_schedule`), **Connect customers to
  SPS**.
  Each is shown only to the permission that opens it; the server checks it again.
- **Duplicates**: Add / Edit checks for look-alikes (`useDuplicateCheck`, `POST /possible-duplicates`) and
  shows a notice; it never silently merges.
- The list owns the Edit customer form and Delete and stays mounted under the profile (see the profile).
- Never opened in the real app with real logins: bulk Assign rep / Set status, the saved views, the phone filter
  sheet. Say so.

## Screen: Add / Edit customer (`form/CustomerForm.tsx`, rules `src/utils/customerForm.ts`)

- **Stored option values, new-customer defaults, record ↔ form mapping, required fields, the email / marketing
  sync, the change count behind the unsaved-changes check, and what a business-card scan fills in** are
  `customerForm.ts`; the server runs the same conversion. Don't re-implement any of them in the form.
- **Customer types** are `TYPE_OPTIONS` there; **Architect and K&B are not customer types yet** (adding them is a
  separate decision: the form and the list filters read that list).
- A new customer gets its rep from `startingRepFor` (above); the location is a `LocationPicker`; the placeholder
  email and the protected fields follow `customerRecord.ts`.
- ZIP lookup (`useZipLookup`) and business-card scan (`CardScan`, `useCardScan`) only **fill blanks**, never
  what was typed.
- The Moda Display / Binders figures on Edit may be typed as an "earlier" total but **never below what Active
  resources hold** (400 with the reason): see the Resources tab.
- **Plan visit / Add visit / Add resource started from here** need `useLocationReading` and must send
  `loggedFrom` (Dashboard rules).

## Screen: Customer drawer (basic card, "View details")

- `list/CustomerDrawer.tsx` is **shared with the Route Planner**: a change to it changes both screens; check
  both. The Route Planner adds only its own section through the `mapSection` slot (`MapActions`).
- Shows name, company, contact, phone, email, address, rep, branch, status with `view_customers`; with the
  full-profile switch it fetches the full record itself. `/api/customers/map/:id` is only for a login without
  Full profile, and a pin carries only what the map needs (phone, email, address and notes arrive when opened).
- `ModaTiles.tsx` shows the counted Display / Binders. `.cl-sec` / `.cl-kv` are the drawer's and the Details
  tab's: don't change them for one.

## Screen: Customer profile (header and sections)

Needs `view_customer_profile`. The header is `list/CustomerProfileHeader.tsx` (`.cp-*` styles in
`profile/CustomerProfile.css`, on the list's `--cl-*` tokens, so dark / light follow the app).
- **No Dashboard icon and no Customers button**: a **✕** goes back to the list; a **⋯** menu holds **Edit
  customer / Delete customer…** only for logins with `manage_customers` / `delete_customers`
  (`canEditCustomers` / `canDeleteCustomers`). What the menu holds and where it shows is
  `profile/profileHeaderRules.ts` (tested): up to 700px the status picker moves into it; on a phone so do Call
  and Directions.
- **Sections** show as labelled tabs when they fit beside the Add button, else as **one section bar that opens
  a menu card** (`SectionMenu.tsx`; the header measures the space with `asMenu` / `.cp-bar--menu`, so a seventh
  tab needs no breakpoint). Add is the **round + on a phone** (above `--app-bottom-h`).
- **Each tab has one Add button in the header** (Add visit / resource / contact, Link partner). A tab with
  nothing on it shows `TabEmpty` (which holds the button) and the header's hides.
- **The list owns Edit and Delete**, so the profile asks through `customerBridge.ts` (window events: edit /
  delete request, and "saved" so the profile reloads). Delete asks its own check first (`DeleteCustomerDialog`),
  then the list deletes without its native `confirm`.
- **A row menu inside a table is `profile/RowMenu.tsx`**: it sits on the screen beside its button
  (`anchoredMenuStyle`) because the tables clip; `.resources-table tr:hover` therefore no longer scales (a
  transformed row becomes the reference frame of a fixed menu inside it). **A new menu inside a table must be
  checked with the mouse over the row.**

### Tab: Visits (`profile/VisitsTab.tsx`)
- The customer's visits with the shared `Pagination`; Add visit is the header's one Add. **Add / Edit visit,
  comments and the location stamp follow the Dashboard rules** (`docs/DASHBOARD_RULES.md`): a visit needs one
  location reading; comments are a named thread; `LocationChip` shows on each row for viewers with
  `see_visit_locations`.
- The server decides what a visit may store (`visitForm.ts`); visits reach the profile through
  `customerHistoryResponse` (full-profile permission does **not** widen the separate Visits read scope).

### Tab: Resources (`profile/ResourcesTab.tsx`)
- It is **Dashboard → Resources' own rows** (`ResourceTable` / `ResourceCards` from
  `features/dashboard/resources`, `showCustomer={false}`): **a change to those rows changes both screens;
  check both.** A row opens View resource (files, notes, status); the server names who logged each one
  (`uploadedByName`).
- Shared `Pagination`. Types and families come from the database (`useResourceTypes()`,
  `useResourceFamilies()`); never name one in code.
- **Moda Display and Binders are counted from Active resources** (`src/utils/modaTotals.ts`) plus
  `modaEarlier`; **every write that changes a customer's resources recounts in the same save**
  (`modaCount.ts`); a new one must too.

### Tab: Contacts (`list/CustomerContactsTab.tsx`, `profile/ContactModal.tsx`)
- One Add button (Add contact). A contact belongs to the customer by id (own table, `contact`). The count on
  the tab is the contacts' count.

### Tab: Network (`profile/NetworkTab.tsx` over `profile/networkRules.ts`; tested; never re-implement a rule)
- **A table with a section per type**, in the owner's order: Fabricators · Builders (every builder in one) ·
  Contractors · Designers · Architects · Dealers · K&B · Other. A section with no partners isn't drawn; a type
  not named lands in Other (its chip sits beside the status).
- Search (name, contact, phone); **All | Needs a visit** (not visited in more than `NEEDS_VISIT_DAYS` = 45, or
  never; the age turns amber past 30, red past 45; my default, owner unanswered); sortable Partner / Last visit
  per section (Last visit starts "longest ago, never first"); a collapsible heading per section with Collapse /
  Expand all; the shared `Pagination` once there are more partners than rows per page (it cuts across
  sections, `pageGroups`).
- The row's ⋯ is the shared `RowMenu`: View profile, Unlink partner…; the whole row opens the profile.
  **Unlink always asks first** (`UnlinkPartnerDialog`, Keep link focused, a bottom sheet on a phone;
  `handleUnlinkPartner` in `useCustomerActions.ts` never uses `window.confirm`). Link partner is the header's
  Add (`LinkPartnerModal`).
- **Layout follows the tab's own width, not the screen's** (container queries in `NetworkTab.css`): 900px and up
  the table; 600–899px two lines per partner; under 600px a card per partner with a 44px Call pill and a Sort
  button.
- Not built: Plan visit in the row menu, a Call item in the menu, a "contacted" date.

### Tab: Sales Report (`profile/SalesReportTab.tsx`)
- One customer's sales **by month** from the SPS report **Sales by Customer - Monthly** (tax not included, all
  locations). `GET /api/customers/:id/sales?year=` needs the full-profile switch. **Postgres only**
  (`customer_sales_monthly`, `customer_sales_imports`, `customer_sales_links`; data layer
  `src/db/customerSales/`).
- **Rows are matched to a customer when read**: its `sps.key`, else its company name, both through `spsKey`,
  so connecting or renaming a customer needs no re-import. **No fuzzy matching** (owner); a name that matches
  nobody is listed after the import.
- Not built: per-location splits, more than the monthly report.

### Tab: Details (`list/CustomerDetailsTab.tsx`, rules `list/detailsRules.ts`; **the visit leads**)
- Order: the **Visit schedule** card (`profile/VisitScheduleSection.tsx`: next due in large type, a state pill
  On track / Due soon / Due today / Overdue by N days, the cycle bar with a today mark, **Plan visit** and
  Override), the **Snapshot** beside it, a **worth-a-look row** (only unsubscribed marketing email and no
  resources placed: `headsUp`; nothing before the history has loaded), then Pricing & Moda (the level as a chip
  with its margin, `splitLevel`), Marketing (state pill, a mailto link with copy), Quick note, and **Account &
  security for admins**.
- **The cycle maths is `profile/visitCycle.ts` and only presents what the server's schedule answer carries**
  (`lastVisit`, `nextDue`, `today` on the branch's clock); the rhythm and the due day stay
  `src/utils/visitCadence.ts`'s. Override needs `set_visit_schedule` and a reason of 5+ characters.
- **Plan visit reuses the Dashboard Calendar's add form** (`onPlanVisit` → `planRequest` → the Dashboard opens
  the Calendar tab with `scheduleRequest = { customerId }` once): shown only with `view_dashboard`; does nothing
  if the People filter excludes the viewer's own calendar. Don't build another schedule form.
- All CSS is `.cl-dt-*` under `.cl-dt`, laid out by the tab's own width (container queries).
- Check a customer with no visits and a Not-tracked one.

## Flow: Imports (Customers ⋯)

**Import from Excel** (`import/CustomerImportModal.tsx`, `src/utils/customerImport.ts`; `import_customers`): adds
new customers and updates the ones it matches. The old "Import from Excel" stays until the SPS import has had a
green real import.

**Import from SPS** (`import/SpsImportModal.tsx`, state `useSpsImport.ts`, steps in `import/sps/`; the plan is
the claude.ai artifact **SPS Import Redesign**). **A customer is an SPS customer by `sps.key`** (its SPS Name,
trimmed and lower-cased, inner spaces kept: `spsKey` in `src/utils/spsSheet.ts`); a partial unique index refuses
a name held twice; never write it from a request body.
- **Five steps over saved runs** (`SpsImportRun` / `SpsImportItem`). The planner `src/utils/spsImportPlan.ts`
  gives **every SPS name exactly one outcome**: held key → update; exact name → connect; deleted before →
  asked, never silent; look-alike → "Need a decision" with Add as new pre-set; else new. The plan is **frozen
  into items** at Start and written in batches by `src/services/spsImportRunner.ts` (an upsert on the key, so a
  retry or restart never doubles; resumed at server start); then the checker looks every name up and the run
  is **green only with none missing**.
- **Undo needs Delete**; an undo's deletions are saved with source `sps-undo` so the next import doesn't ask about
  them. **What an import may change**: SPS sets the **rep** (a blank one keeps ours) and the **branch**;
  everything else only fills blanks.
- **Connect customers to SPS** (`SpsConnectModal`, `src/utils/spsConnect.ts`, `customerSpsConnect.ts`): gives
  today's customers their key; exact names unasked, the rest by a person.

**Import Sales Report** (`import/SalesImportModal.tsx`, needs Import; `src/utils/customerSales.ts` `readSalesSheet`,
tested: one year, Jan–Dec, names unique, amounts in cents; read on the screen for the preview and **again by the
server**, which refuses a file it can't trust before writing). **Three steps**: Upload and file check → Check
names → Results. An import **replaces its whole year**. A report name that matches no customer is listed with
look-alike suggestions (`suggestCustomers`) and a dropdown; a pick is saved in `customer_sales_links` (gone with
the customer) so the next file's same name goes straight there. `POST /sales/preview` writes nothing.

**Visit schedule modal** (`visitSchedule/VisitScheduleModal.tsx`; `set_visit_schedule`): the four Level
rhythms, the weekdays reps are reminded, the manager summary day, the branch's overrides. Rules are
`visitCadence.ts`; **no reminder email or push is sent until the owner says.**

## On a phone (under 640px)

- The list uses the phone filter sheet and the round + for Add; the profile's Add is the round +; the section
  bar is a menu card; the Network tab is cards with a Call pill.
- Every phone pop-up or sheet follows `CLAUDE.md` → Phones: pop-ups, sheets and the iPhone keyboard (pinned to
  the screen, page locked, 16px text boxes, never sized from `visualViewport`, covers the whole screen behind).
- **Never tried on a real iPhone or iPad with real logins**: the profile's section menu, the Network cards, the
  filter sheet, bulk actions.

---

## Not built / open (do not assume)

Architect and K&B customer types; Plan visit and a Call item in the Network row menu; a "contacted" date; a
per-location Sales Report; merging two SPS spellings automatically; the bulk override of the visit schedule and a
"Due for a visit" filter in the list (see the Dashboard file). Never opened in the real app with real logins: the
Details tab's Plan visit end to end, Network, Sales Report import, the SPS import against real files, and bulk
Undo after deleting customers that have comments.

## Where the rules live (never re-implement)

`customerAccess.ts`, `customerRecord.ts`, `customerForm.ts`, `customerList.ts`, `customerOptions.ts`,
`customerQuickSearch.ts`, `customerBulkDelete.ts`, `customerImport.ts`, `customerMatch.ts`, `customerSales.ts`,
`spsSheet.ts`, `spsImportPlan.ts`, `spsConnect.ts`, `salesReps.ts`, `locationFilter.ts`, `modaTotals.ts`,
`visitCadence.ts`; features `profile/networkRules.ts`, `profile/profileHeaderRules.ts`, `profile/visitCycle.ts`,
`list/detailsRules.ts`. Routes `/api/customers/*` (`customerBulkDelete.ts`, `customerSales.ts`,
`customerSpsConnect.ts`, `customerMap.ts`, `customerResources.ts`, `customerHistory.ts`, `visits.ts`); data
`src/db/customers/` and `src/db/customerSales/`; services `spsImportRunner.ts`, `modaCount.ts`.

## Design canvases (claude.ai artifacts)

Customer profile header redesign `Ghe3d6UBu5zmFKYDU5pKbN` · Profile Section Menu `CgPSBxMgobnNkVuvXU2Vui` ·
Network Tab Redesign `TnoQWZsCCY6kDjf8r7mFdK` · Customer Details Tab Redesign `VR5ddcQiC7HMp2zPK5vhyK` ·
Import Sales Flow `Nvgh55Mf4aa5C9SwCDx3Pp` · SPS Import Redesign `BcFNBYMJE9fQz6bxjmMCte` · Calendar picker canvas
`5kTECs8HvXNyPAnHTMHg3a` · Weekly Visit Targets `2x9HNqHf2CSxc4yvZXfUDB` · Moda counts from resources
`RwLQGxLHFaVfpf8HiinAEk`. All at `https://claude.ai/artifact/<id>`.
