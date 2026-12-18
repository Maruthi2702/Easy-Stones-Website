# Supplier POs, Incoming Material and the Supplier Portal: rules and guidelines

Purchasing → **Supplier POs** (`src/features/suppliers/`, nav `supplier_pos`, module **Purchasing**), Products → **Incoming Material** (`incoming_material`) and
the separate **supplier portal** at `/supplier` (`src/features/supplierPortal/`). A **PO** is assigned to a supplier; the supplier offers **blocks** against a material
line, each with **bundles, one photo each**; two staff steps approve them. This file is organised by **screen and flow**: the staff page (POs · Waiting for review · Final approval ·
Suppliers), Review / Final approval, Unlock, staff-entered blocks, Incoming Material, and the portal (Sign-in, Home, PO, Block). The Purchasing **workbench** (inbound CSV, stock overview, policy CSV)
is a different screen: `docs/purchasing-architecture.md`, `purchasing-workbench.md`.

**How to use this file.** Before adding, changing or removing anything here, read "Rules that never change", the heading you are touching, and check each line against the diff.
A change to what a supplier sees is a privacy change: re-read "What each side sees". If the diff makes a line false, fix the line in the same commit.

**Source of truth.** The by-screen reading of `CLAUDE.md` → **Supplier POs and the supplier portal (2026-11-07)** and **Purchasing can enter a block for its supplier**, plus `src/utils/supplierBlocks.ts`,
`supplierAccess.ts`, `supplierI18n.ts`, `src/services/supplierSession.ts`, `supplierViews.ts`, `src/routes/suppliers.ts`, `supplierPortal.ts`, `supplierBlockEntry.ts`. Design and the owner's answers: the claude.ai artifact **Supplier Portal Design**
(https://claude.ai/artifact/KbEE97GomxC1ANhshGNwoU); memory *supplier-portal* (live on main 3662b5c 2026-11-07; staff-entered blocks 0cf4c7f). If this file and `CLAUDE.md` disagree, `CLAUDE.md` wins and this file is fixed.

Standing rules that apply here too: push to `main` only when told; server changes need the Lambdas redeployed; ≥ 90 % coverage per pushed source file; Suppliers are on **Postgres** (rest cutover 2026-11-15); **no reminder email or push is added without the owner saying**;
nothing below has been opened in the real app with real logins unless a line says so.

---

## Rules that never change

**The owner's model (2026-11-06)**: PO → material lines → a **block** (a lot of 50–89 slabs) → **7–8 bundles, one photo per bundle** (the form starts with 7 bundles; at most **20** per block; **1–40 slabs per bundle**; `MIN_SLABS` / `MAX_SLABS` / `MAX_BUNDLES` / `STARTING_BUNDLES`). **One PO # is one PO** (`poKey`), typed or filled from the SPS import (`InventoryTransitShipment`, "Fill from SPS").
**No prices anywhere in this module**, in either direction.

**Two steps, bundle by bundle or the whole block**: **1 Approve** (`review_supplier_blocks`: managers with purchasing access, directors, admins) → **2 Final approval** (`final_approve_supplier_blocks`: the purchasing team, directors, admins). **A person who approved a bundle in step 1 doesn't give it step 2**
(`SAME_PERSON_BOTH_STEPS = false`, **my default, the owner hasn't answered**), **with one exception**: whoever entered a block for the supplier **may give it step 1** (owner's call). Either step may **reject** a bundle (a reason from `REJECT_REASONS`; "other" needs a comment) or **ask for a new photo** (`RETAKE_REASONS`). **Only after step 2 may the supplier load.**

**Bundle status** (`BUNDLE_STATUSES`): `draft` (supplier still adding) · `review` (waits for step 1) · `final` (passed step 1, waits for step 2) · **`approved` (locked)** · `rejected` (stays rejected, with a reason) · `retake` (new photo asked) · `unlocked` (was approved, a manager unlocked it). **A supplier may edit only `draft`, `retake` and `unlocked` bundles** (`supplierMayEdit`). **Approved = locked.**
**Unlock** (`unlock_supplier_bundles`, with a reason) sends the changed bundle back through **both** steps. A block can't be sent until **every bundle the supplier may still change is complete** (photo and slab count; `sendProblems`): a draft bundle with no photo is photographed or removed.

**Permissions (Users & Roles card "Purchasing · Supplier POs"; one switch per action, never a role name; `supplierAccess.ts`)**: `view_supplier_pos`, `manage_supplier_pos` (add / edit / close / cancel POs, assign, enter blocks), `review_supplier_blocks`, `final_approve_supplier_blocks`, `unlock_supplier_bundles`, `manage_suppliers` (suppliers and their portal logins), `view_incoming_material` (Sales). **Admin holds all; directors start with view / both steps / unlock / incoming**
(`DIRECTOR_SUPPLIER_GRANTS`); everyone else is ticked by an admin. **The server checks every one** (`anyOf`); screens mirror them. **A supplier never holds any of these.**

**The supplier portal has its own sign-in** (`src/services/supplierSession.ts`): a token on a key **derived** from `JWT_SECRET`, in a cookie scoped to `/api/supplier-portal`, so **no staff route accepts it and no portal route accepts a staff token: keep it that way.** **One login per supplier** (`MAX_LOGINS_PER_SUPPLIER = 1`, "for now"), invite / reset links are **single-use, 7 days**
(only their hash stored), **five wrong passwords lock the login 15 minutes**. **Every portal read and write is limited to the login's own supplier.** The sign-in routes are rate-limited (`loginLimiter`).

**What each side sees** (never widen without the owner): a **supplier** sees material and quantities and its own blocks via `supplierBlockView` / `supplierPoView` (`src/services/supplierViews.ts`) — **never a staff name** (notes go out without `by`); **Sales** sees `incomingView` — **never the supplier or the PO**. Staff names stay inside purchasing. A block entered by staff is marked `enteredBy` ("Added by …" on the block, **never shown to the supplier**).

**Languages**: the portal's words, reasons and emails are `src/utils/supplierI18n.ts` in **9 languages** (English, Português, Español, Italiano, Türkçe, Bahasa Melayu, हिन्दी, Tiếng Việt, 中文; **my translations — have native speakers check them**); `supplierI18n.test.ts` **fails if a language misses a key**. Free-text notes keep the original and are machine-translated only when `GOOGLE_TRANSLATE_API_KEY` is set (`src/services/translate.ts`); neither side ever loses the original.

**Photos**: shrunk on the phone (1800 px), **upload the moment they're taken**, wait for signal when there is none (`usePhotoUploads.ts`); stored only in **our own file store** (`isStoredPhotoUrl`; `CLAUDE.md` → File storage); an earlier photo is kept when a retake or unlock replaces it (`previousPhotos`).

**Shared pieces (reuse, never rebuild):** `supplierBlocks.ts` (every status, reason, size and send rule), `supplierAccess.ts`, `supplierViews.ts`, `supplierI18n.ts`, the shared `Pagination`, `DashboardSearch`, `RowMenu`, `FormModal`, `sendEmail` (emails), `fileStore`.

---

## Staff: Supplier POs page (`SupplierPosPage.tsx`, `useSupplierPos.ts`, `supplierPosView.ts`)
- Title **Supplier POs**; a search ("Search PO #, supplier, material"), Filters (Location = ship-to, Supplier, and on POs a Status, default Open), **⋯** (Refresh) and the add buttons (a new PO, a new supplier) by tab. **Tabs**: **POs** · **Waiting for review (N)** · **Final approval (N)** · **Suppliers**. The subtitle counts ("N open · X of Y slabs approved", "N blocks waiting for step 1"). The shared `Pagination` (25 / 50 / 100) applies, and filters / tab changes reset to page 1.
- **POs** (`PoList.tsx`, `PoDrawer.tsx`, `PoForm.tsx`, `PoStatusForm.tsx`): a PO's material lines, supplier, ship-to, its blocks and their state. **Add / edit / close / cancel** need `manage_supplier_pos`; **Notify** (`POST /pos/:id/notify`) emails the supplier about an **open** PO (409 if it isn't open, or if the supplier has no portal login set up yet: invite first), and writes a history line; the PO's buyer is emailed when a block is sent. **Fill from SPS** (`GET /sps-lookup`) reads the transit shipment by PO #.
- **Waiting for review / Final approval** (`BlockQueue.tsx`, `BlockReview.tsx`, `BundleViewer.tsx`): a queue of blocks; opening one shows its bundles with the photo, slab count and the supplier's note. Approve / Reject / New photo **per bundle or the whole block**, each with the reason list; `POST /blocks/:id/decide` checks the step's switch **and the same-person rule**. The supplier is emailed on decisions that need them.
- **Suppliers** (`SuppliersPanel.tsx`, `SupplierForm.tsx`, `LoginForm.tsx`): add / edit a supplier and its **portal login** (invite, turn off, unlock; `manage_suppliers`). A supplier with **no portal login** gets the decision and unlock emails at the supplier's own email, **in its language**, with the bundle photos instead of a portal link (`supplierRecipients`).
- **Unlock** (`UnlockForm.tsx`, `POST /blocks/:id/unlock`): a reason is required; the bundle goes back through both steps; the supplier is emailed.

## Staff-entered blocks ("Enter what they sent": `components/BlockEntryForm.tsx`, `src/routes/supplierBlockEntry.ts`, owner's ask 2026-11-07 — suppliers who email or WhatsApp the photos)
- A PO's **Add block** and a block's **Enter what they sent**, for anyone with `manage_supplier_pos`. Photos upload when picked (`POST /block-photos`); **several at once fill the bundles in file-name order**; `PUT /blocks/:id/entry` carries `expectedUpdatedAt` (a stale save is refused).
- **Only the bundles the supplier could change** (draft, new photo asked, unlocked, a new bundle), **only photos we stored**, **never a block the supplier is still putting together** (`applyEntry`). The block stays the supplier's (their portal shows it) and goes through both steps.

## Staff: Incoming Material (`incoming/IncomingMaterialPage.tsx`, `GET /api/suppliers/incoming`)
- For Sales (`view_incoming_material`): the material on its way — **approved bundles, photos and sizes, no prices, no supplier, no PO** (`incomingView`).

## Supplier portal (`/supplier`, `SupplierPortal.tsx`, `screens/`)
- **Sign in** (`SignIn.tsx`, `POST /sign-in`, `forgot`), **Set password** (`SetPassword.tsx`, `GET /link/:token`, `POST /link`; single-use links). A language choice (9 languages) is the login's own setting (`PATCH /me` saves `language`). **Suppliers use `/supplier` directly**: the staff `/login` has no supplier fallback (removed 2026-11-22 at the owner's request; the owner will handle suppliers' sign-in later).
- **Home** (`Home.tsx`, "My POs"): the supplier's POs grouped by state, search, refresh, sign out. **PO** (`PoScreen.tsx`): material lines, ship-to, "a note from us", and **Add block**. **Block** (`BlockScreen.tsx`): block number, size (length × height, in or cm: `parseSize`, shown in both), per-bundle photo (camera or file; thumbnail opens large) and slab stepper,
  the decision per bundle with its reason in the supplier's language, "a message from us", and **Send**. **A block that was ever sent can't be deleted** (409 "A block that was sent stays on record.").
- Built for a **phone first** (photos taken on site); every sheet / pop-up follows `CLAUDE.md` → Phones: pop-ups, sheets and the iPhone keyboard.

## Emails (all through `sendEmail`; **never its own transport**)
- The supplier: on **PO assigned**, on **decisions that need them** (reject / new photo), on **unlock**, and on **final approval**. The PO's buyer: when a block is **sent**. Words are in `supplierI18n.ts`. **No new automatic email without the owner saying.**

## Not built / open
- **Canvas phase 3 not built**: loading documents (container, seal, B/L) and the **arrival check** against the photos. **Open decisions**: `SAME_PERSON_BOTH_STEPS` (my default "no" while the owner hasn't answered); the 9 languages are my translations; one login per supplier is "for now". **Never opened in the real app with a real supplier**: the portal's photo flow on a real phone, a two-step approval end to end, the invite email, a supplier with no portal login.

## Where the rules live (never re-implement)
`src/utils/supplierBlocks.ts`, `supplierAccess.ts`, `supplierI18n.ts`; `src/services/supplierSession.ts`, `supplierViews.ts`, `translate.ts`; server `src/routes/suppliers.ts`, `supplierPortal.ts`, `supplierBlockEntry.ts`; models `src/models/Suppliers.ts`; staff screens `src/features/suppliers/`; portal `src/features/supplierPortal/`.
Tests: `supplierI18n.test.ts`, `supplierPosView.test.ts`, `suppliers.test.tsx`, `portal.test.tsx`, the route tests beside each router.
