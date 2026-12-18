# Cart & Holds: rules and guidelines

**Cart** (one per person, on the side rail: `features/holds/cart/`) and **Holds** (Sales → Holds: the list, the hold page, its forms and the Hold Information
Letter: `src/features/holds/`). A hold **reserves whole slabs for a customer**. Server `src/holds/router.ts` at `/api/holds` (+ `/api/holds/cart`),
rules `src/holds/holdRules.ts` and `src/utils/holdView.ts`, permissions `src/holds/permissions.ts`. This file is organised by **screen and flow**: Cart,
Checkout / Create hold, Holds list, Hold page, the hold forms (Details, Add slabs, Swap, Extend, Release), the letter, and the expiry job. The inventory
screen the slabs are ticked on is covered in the last section.

**How to use this file.** Before adding, changing or removing anything on the cart or a hold, read "Rules that never change", the heading you are touching,
and check each "never / always / only" line against the diff. If the diff makes a line false, fix the line in the same commit.

**Source of truth.** `CLAUDE.md` → **Cart ticks are instant (2026-10-18)** and **Inventory stock imports**, the Cart & Holds bullets in **Automated tests are narrow**, and
the code above. Memory behind it: *cart-holds* (live 2026-10-10, main 75cef06; open decisions below). If this file and `CLAUDE.md` disagree, `CLAUDE.md` wins and this file is fixed.

Standing rules that apply here too: push to `main` only when told; server changes need the Lambdas redeployed; ≥ 90 % coverage per pushed source file; Holds and inventory are on
**Postgres** (rest cutover 2026-11-15, locked); nothing below has been opened in the real app with real logins or on a real phone unless a line says so.

---

## Rules that never change

**A slab is its serial number** (`slabKeyOf`: trimmed, upper-case; checked unique across all live slabs on 2026-10-10). **Only whole slabs** (`type === 'SLAB'`, in stock, with a serial) can be carted or held (`isHoldableSlab`): samples and A-frames repeat serials across shops.
**One hold per slab, enforced by the database** (unique indexes): **every Cart & Holds model is in `INDEXED_MODELS`** (autoIndex is off; until 2026-10-18 they weren't, so the indexes were never created in production; a startup log line names any that fail, e.g. on duplicates already there). **A new Cart & Holds model goes in that list.**

**Lifecycle** (`holdRules.ts`): `active → expired → released` (+ `converted`, waiting for Sales Orders). "Expires Oct 16" means **the end of Oct 16 on the hold's own branch clock**; **an expired hold keeps its slabs for 7 more days (`GRACE_DAYS`, owner 2026-10-10) and can be extended in that time**; after that the release job frees them.
Defaults: a new hold lasts **7 days** (`DEFAULT_HOLD_DAYS`), at most **365** (`MAX_HOLD_DAYS`), **200** slabs on a cart or a hold. **An expiry past 7 days from today, or moved later, needs the Extend permission** (`expiryProblem`); nothing in the past. A hold needs a branch the person is assigned to (`branchProblem`).

**Permissions (Users & Roles → Cart & Holds; every action is its own switch, nothing opens by role name; admin gets them at boot, an admin hands each to other roles)**: `use_cart`; `view_own_holds` (holds you created), `view_branch_holds` (your assigned branches), `view_all_holds` (every branch);
`create_holds`, `edit_hold_details` (customer, job, notes), `edit_hold_slabs` (add, remove, swap), `edit_hold_prices`, `extend_holds`, `release_holds`, `print_holds`, `view_hold_history`. **The server checks every one** (`requireAll` / `requireAny`); screens only mirror them (`holdView.ts` decides which buttons each permission shows).
**Who sees which hold**: `canSeeHold` / `scopeFilter` / `holdScopesFor` (Mine · My branches · All locations).

**Money**: prices are **cents per SF** (`priceCentsOf`), line totals from the slab's SF in hundredths (`sfHundredthsOf`, `lineTotalCents`), totals by `holdTotals`, grouped by lot (`lotGroups`). **Prices are never auto-filled from inventory** (automatic pricing is deferred) and **tax / payment terms are not part of a hold**.

**Every change to a hold is one transaction with its history entry** (`changeHold`): load, check, save, write `history`. A hold's history is kept (view needs `view_hold_history`). A repeated tap at the same instant finds the first one's hold (create is idempotent); the slabs leave the cart when they're held (best effort; the hold is already safe).

**Cart ticks are instant**: an inventory checkbox shows the slab in the cart the moment it is clicked (`pendingAdd` / `pendingRemove` in `cartStore.ts`; `cartKeysOf` is what the checkboxes read) and the server's answer replaces it; a refusal takes it back **with the reason**. Your own change's socket echo is ignored; other people's events are joined into one
refresh of just the slabs that changed (`useSlabLocks`). The cart's customer shows at once, and **Create hold follows the cart's customer** rather than copying it when it opens. Server: `findSlabs` reads the serial # through a case-insensitive index (`InventoryItem.ts`); `addToCart` and bundle removal are **one write each**.

**Shared pieces (reuse, never rebuild):** `cartStore.ts` (the one cart state), `useSlabLocks`, `holdRules.ts` / `holdView.ts` (never re-implement an expiry, state or total), the shared `Pagination` (list), `FormModal` forms, `LocationPicker` (cart checkout branch), the shared customer list, `src/holds/holdLetter.ts` (the letter's **Hide** boxes).

---

## Cart (`cart/CartDrawer.tsx`, `CartView.tsx`, `CartLineParts.tsx`, `CartRailButton.tsx`, `CartToast.tsx`; `/api/holds/cart*`)
- **One cart per person**, a button on the side rail with a count, a slide-out drawer, and a toast when slabs are added or refused. Slabs are added by tick (inventory), by **scan** (`POST /cart/scan`), or by serial; each line can carry a price; slabs can be removed singly or by bundle; **Clear cart** (`DELETE /cart`); `PATCH /cart/customer` sets the cart's customer.
- Lines are grouped by lot (`cartLines.ts`). A slab that is already **locked** (in a hold or someone's cart) is refused with the reason (`lockedReason`); **camera barcode scanning is deferred**.
- The cart drawer / checkout is a stacked pop-up: it sits **above the phone tab bar** (`CLAUDE.md` → Phone tab bar: z-index 96–98 is below the cart) and follows the Phones rules.

## Checkout / Create hold (`cart/CheckoutView.tsx`, `useCheckout.ts`, `POST /api/holds`)
- Needs `create_holds`. Fields: **Customer\*** (searchable), **Branch\*** (`LocationPicker`, one the person is assigned to), **Hold until\*** (day chips and a date, default today + 7 on the **branch's** clock), **Job / reference**, and an optional **price per SF for each product** in the cart (`$0.00`). On success the slabs leave the cart and the hold page opens.

## Holds list (`HoldsTab.tsx`, `list/HoldsToolbar.tsx`, `list/HoldsResults.tsx`, `useHoldsList.ts`)
- **Tabs with counts: Active · Expiring soon · Expired · Released · All** (Expiring = ends within 3 days, `statusClause` in the router, warn-coloured when any). A **scope** switch (**Mine · My branches · All locations**, only those the person holds), a **branch** filter, a search box, and the shared `Pagination` (25 / 50 / 100, default 50; `usePagination`).
- Rows show the hold number, customer, product summary ("Taj Mahal 3CM ×12 · Black Pearl ×2 · 1 more"), slab count, SF, total, the state pill and the days to expiry. A failed load shows a Retry banner.

## Hold page (`hold/HoldPage.tsx`, `HoldHeader.tsx`, `HoldSummary.tsx`, `HoldSlabs.tsx`, `HoldSelectionBar.tsx`, `HoldNotes.tsx`, `HoldHistory.tsx`, `HoldDialogs.tsx`)
- Header: **← Holds · Hold #N · state pill**, **Print** (`print_holds`), **Edit** (`edit_hold_details`), and **⋯ → Release hold** (`release_holds`). Summary (customer, branch, job, expiry and how long, totals), the slabs grouped by lot with ticks and a **selection bar** (**Remove from hold**, Clear; removing asks first), notes, and the history.
- **Released and converted holds are final** (`holdView.ts`: the page shows no edit actions on them).

## The hold forms (`forms/`: DetailsForm, AddSlabsForm, SwapForm, ExtendForm, ReleaseForm; `useSubmit.ts`; FORM_TEMPLATE)
- **Details** (customer, job, notes, branch) → `PATCH /:id/details`. **Add slabs** (by serial or from the cart) / **Swap** (replace one slab with another) → `edit_hold_slabs`. **Prices** → `PATCH /:id/prices` (`edit_hold_prices`). **Extend** (a new expiry, also during the 7 grace days) → `extend_holds`. **Release** (with a reason) → `release_holds`; the slabs are free at once.
- **A stale save is refused (409 "Hold #N was changed by someone else. Reload…")**, never overwriting someone else's change; a slab taken by another hold in the meantime is a 409 naming that hold; each write appends a history line.

## Hold Information Letter (`print/HoldPrintPreview.tsx`, `letterPdf.ts`, `src/holds/holdLetter.ts`, `holdPdf.ts`, `GET /:id/pdf`)
- A PDF with a **print preview**; four **Hide** boxes (**slab list · unit price · pricing · totals**) all go through `holdLetter.ts`' `HIDE_KEYS` / `parseHide` (nothing is hidden by default; hiding pricing also hides the unit price). The branch's own address is on the letterhead (as on its selection sheets, Kent when it has none). **Email as PDF is NOT built** (waiting on the owner: who gets the permission, the sending account, an editable To address).

## The expiry job (`'hold-expiry'` in `src/jobs/registry.ts`, `src/holds/expiry.ts`)
- Every 5 minutes: **notes what expired** and **frees slabs 7 days after expiry**. It runs on Render's timer while Lambda schedules stay paused (`CLAUDE.md` → Deploying server code). **Never free a slab any other way** (a hand edit of a hold's lines goes through `changeHold`).

## Inventory screens the cart is ticked on
- The inventory table's tick, scan and "add to hold" are `useSlabLocks` + `cartStore` (above). **Stock is published by `src/services/inventoryStockImport.ts` in one transaction** (`CLAUDE.md` → Inventory stock imports): keep its shared publication state, backup and replacement writes in the same transaction; **never restore insert-then-delete-by-timestamp cleanup**; the existing `InventoryItems` collection stays the read surface for inventory, holds and purchasing; previous records are archived for seven days (import metadata remains); transactions need a replica set. The ordered inventory correction plan is `INVENTORY_MODULE_PLAN.md`; purchasing's architecture is `docs/purchasing-architecture.md` (+ `purchasing-workbench.md`, `purchasing-stock-overview-design.md`).

## On a phone
- Under 640px the cart is a sheet / full-screen, the list is cards with the pager after the last card (`CLAUDE.md` → Pagination, Phone tab bar). **Never opened on a real iPhone**: the cart with the keyboard, scanning, the selection bar.

## Not built / open
- **Deferred by the owner:** Sales Orders (a separate number count and the SO page; "Converted" waits for it), payment terms and tax, automatic pricing, camera barcode scanning, SPS sync ("leave SPS for now"), **Email as PDF**. **Not verified in the real app with real logins** except that the first real-login test of Holds happened on live (no staging).

## Where the rules live (never re-implement)
`src/holds/holdRules.ts`, `permissions.ts`, `holdLetter.ts`, `expiry.ts`, `schemas.ts`, `router.ts`; `src/utils/holdView.ts`; `src/features/holds/` (`cartStore.ts`, `useSlabLocks.ts`, `holdLink.ts`, `cart/`, `hold/`, `forms/`, `list/`, `print/`); `src/services/inventoryStockImport.ts`.
Tests: `holdRules.test.ts`, `holdLetter.test.ts`, `src/holds/router.test.ts`, `cartStore.test.ts`, `cartLines.test.ts`, `holds.test.tsx`, `holdView` tests.
