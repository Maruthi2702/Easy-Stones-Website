# Permits (Sales → Permits): rules and guidelines

Sales → **Permits** (`src/components/sales/permits/`, nav `permits`; server `src/permits/` at `/api/permits`): building permits pulled each morning from public permit offices in
**King, Snohomish, Whatcom, Skagit, Pierce, Kitsap, Clark, Benton, Franklin and Yakima**-area offices, filed as **leads** for sales to phone. Permits is **one page with kind-of-work tabs**, and
its depth is in the **sources**, so this file is organised by **page, the daily pull and the accuracy checks, then one row per source**. The dated detail and every owner quote for each source is
in `CLAUDE.md` → **Permits: sources and the accuracy rules (2026-10-11; King County 2026-10-14)**; this file is the quick reading of it, and **the section wins if they disagree**.

**How to use this file.** **Adding an office** is a rules file (`src/permits/rules/<id>.ts`), a reader (`src/permits/sources/<id>.ts`), both listed in `RULES` (`permitRules.ts`) and `readers.ts` under the **same id**, and tests —
`rules.test.ts` checks every source keeps the contract. `sync.ts`, the API and the screen are generic over sources: **never special-case a source in them**. Before changing a source, read its row below and its paragraph in `CLAUDE.md`.
A change to a lead-type rule re-checks the accuracy checks. If the diff makes a line false, fix the line in the same commit.

Standing rules that apply here too: push to `main` only when told; server changes need the Lambdas redeployed; ≥ 90 % coverage per pushed source file; **Permits live in their own collections / tables**; **a reader that scrapes a public site may break without warning**
(the run fails loudly and the page's Detailed Checks says so); **not verified in the real app with real logins** unless a line says so.

---

## Rules that never change

- **Lead types are decided by each source's exact type names**, **never by a source-side filter** (the Whatcom EnerGov search ignores its date and type filters) and **never guessed from the description**. An office that publishes only a broad type ("BUILDING", "Building - Residential", Bellevue's BT) files it as **Other building** (`building_other`).
  **A building type nobody has sorted is reported** (Detailed Checks), never silently dropped or filed.
- **Nothing is ever deleted** by a pull. A source that fails **leaves what is saved untouched and records the error**. A cleared issue date is saved as null (retained, but out of issued leads, exports and contractor counts); an unexplained disappearance stays a warning.
- **Accuracy checks** (the owner wants "100 % accurate"): Whatcom against the county's monthly "Permits Issued" PDF number by number; King County against its monthly "Issued Permits" spreadsheet (`kingCountyReport.ts`, which also fills value / city / units, **never over the pull's own values**); every other source's **month so far found a second way** (`recheck`, or a second read of the same report when no second source exists).
- **Contractor phones** come from the **WA L&I registry** (data.wa.gov `m8qx-ubtq`, `contractors.ts`): by license number, or by exact business name with exactly one active license. **Kept in their own collections and shown beside the source's contact, never written into it.**
- **The warning banner is not on the page** (owner, 2026-11-21): warnings live only in **More → Detailed Checks**, for people who can refresh.
- **Permissions** (`src/permits/permissions.ts`; **admin only to start**, an admin ticks the rest in Users & Roles): `view_permits`, `export_permits`, `refresh_permits` (run the morning pull now and see each source's last run). The server checks every route (`requireAll`); the screen mirrors it.
- **Terms**: Snohomish County's page says its data **may not be used commercially** (RCW 42.56.070(8)); **the owner chose to use it for leads anyway (2026-10-20)**. **The GIS terms of use for Pierce, Kitsap and Clark were not read** — read them before relying on those.
- **Shared pieces (reuse, never rebuild):** `permitRules.ts` (`RULES`, `categoryFor`, `isUnsortedBuildingType`, `pacificNow`, `monthlyReadFrom` in `common.ts`), the shared readers (`createShorelineSource`, the EnerGov reader used by Whatcom / Renton / Skagit / Richland / Kennewick / City of Snohomish, the ArcGIS reader, `smartgovReport.ts`' `createExagoRunner`), `places.ts` (all 39 WA counties), `ContractorDialog` on `FormModal`.

## The page (`PermitsTab.tsx`, `CountyFilter.tsx`, `PermitParts.tsx`; rules `src/utils/permitView.ts`)
- Title **Permits**; one search box ("Address, permit #, contractor or license #"): **a license number + Enter opens the contractor pop-up**; **Filters** (the county tree, place, date range and more: see `PermitsTab.tsx`; a dot when some are set); **More** (Export — a spreadsheet and a PDF — with `export_permits`; **Detailed Checks** with `refresh_permits`; a mark when a check needs a look).
- **Tabs by kind of work** ("Permits by kind of work": the categories `categoryFor` gives each lead type), a sortable table (Issued, Value, …) with counts and the shared pagination rules (`CLAUDE.md` → Pagination). Empty states say "No permits yet" / "No permits match". The county filter lists **all 39 WA counties**; a county is "covered" once a source names it.
- **Contractor pop-up** (`ContractorDialog.tsx`, `GET /contractor/:license`): the registry's license, insurance, bonds and principals read **live**, **their permits here** (the `license` list filter, which also covers names the registry matched), and **Open customer profile** if they're a customer, else **Create customer** (Add customer pre-filled by `customerPrefillFor`; the registry has no email, a permit's is used when there is one;
  a save without details never overwrites a details-derived field: `categoryIfNew`). Built on `FormModal`; **any change to `ContractorDialog` or its `.pm-ct-*` CSS also updates the claude.ai artifact** **Contractor pop-up canvas** (https://claude.ai/artifact/4PJbcGViAbRqCCb6iqKUkC; owner's rule, 2026-10-14).
- **Detailed Checks** (`ChecksDialog.tsx`): each source's last run, the accuracy checks (missing / extra against the county report or the second read) and unsorted types, for people who can refresh. **Refresh** runs the pull now (`POST /refresh`).

## The daily pull (`src/permits/sync.ts`, `readers.ts`)
- **First run per source reads 6 months, straight away; then 5:00 AM Pacific daily, re-reading the last 30 days**; details are re-read once a week where `detailsFreshDays` is set. A server asleep at 5 runs when it wakes; **a failed run tries again 30 minutes later**. Each source in turn: read, keep the lead types, save by permit number (new added, known updated); then the counties' monthly reports, each source's month so far, and the contractor registry.
- A reader returns `issuedSince(since)` → `{ rows, pages, total }`, optionally `details(id)` (a lead's contacts) and `recheck(from)`. **A row outside the asked window, a missing column or a non-expected file type stops the run loudly** (each reader's rules): that is how a changed page shows up.
- **Not run on Lambda's timer**: the refresh route is the one `LAMBDA_ROUTES` leaves on Render (`/api/permits/refresh`).

## Sources (id → what it reads; the exact lead-type lists are in `rules/<id>.ts`)

| Source | Reads | Contacts | Notes (owner's calls in bold) |
|---|---|---|---|
| **Whatcom County** (`whatcom`) | Tyler EnerGov API, unincorporated | names, phone, email | the search **ignores its filters**: the reader walks newest-issued-first; checked against the county's monthly PDF |
| **Bellingham** (`bellingham`) | ArcGIS permit layer | names only | the month check looks a saved permit up by number if it drops out of the issued-date query; only a source-confirmed correction updates it |
| **King County** (county outside cities + Auburn, Bellevue, Burien, Issaquah, Kenmore, Kirkland, Mercer Island, Sammamish, Snoqualmie) (`kingCounty`, `mbp`, `mbpCities`) | **MyBuildingPermit** public search (no published API: the calls its page makes) | license numbers (registry phones) | refuses big searches, so a week at a time, split to a day, then by status; its "to" date is midnight, so only offices that stamp a time of issue (Kirkland, `stampsTime`) are asked a day further. **Bellevue's own layer lags on status; its list comes from MyBuildingPermit** and the layer only adds value / owner / units |
| **Seattle** (`seattle`) | open data + each permit's portal page for the contractor's license | license | |
| **Renton** (`renton`) | EnerGov (Whatcom's reader) | names | |
| **Shoreline** (`shoreline`) | eTRAKiT's CSV export, a day at a time | names | a 100-row cap **fails loudly** |
| **Snohomish County** (`snohomishCounty`) | the county's monthly **Issued Residential / Commercial Permits** spreadsheets (`Archive.aspx?AMID=132 / 133`, no login) | the applicant only (no phone or email; the `PDS_Contact_*` columns are the county's own staff and are **never copied**) | each file holds only its own month, posted some days into the next: up to a month behind; months read **whole**, the newest posted month re-read while the window's month isn't posted (`monthlyReadFrom`); my defaults: duplex / townhouse → Multifamily, guesthouse → Other building, repairs / outbuildings / decks / foundation-only skipped. **Terms above** |
| **Edmonds** (`snohomishCities`), **Marysville** (`marysville`), **Monroe** (`monroe`), **City of Snohomish** (`snohomishCity`) | MyBuildingPermit; eTRAKiT (Shoreline's reader); monthly "Issued Permits Report" spreadsheets; EnerGov `modern` | applicant / contractor names (Monroe: phone in the report) | Monroe's valuation lines are added up; the page lists only the last few months |
| **Skagit County** (`skagitCounty`) | EnerGov (tenant `skagitcountywa`) | contractor / owner / applicant with phone and email (an all-zero phone is a placeholder) | **skipped by the owner: accessory buildings, manufactured homes, trades**; one flood permit is dated 2028 |
| **Anacortes** (`anacortes`) | SmartGov **Issued Permits with Valuation** report, run **with no browser** (Exago `wrajax/*.ashx` calls → CSV) | contractor name (registry supplies phones) | the range's end is midnight and leaves out its own day, so it asks to tomorrow; if the city or Granicus changes the page the run **fails loudly and this is the first place to look** |
| **Yakima** (`yakima`) | SmartGov **Issued Permits for New Buildings** (`createExagoRunner`) | applicant's name, description | **new buildings only**; no value, contractor or phone |
| **Pierce County** (`pierceCounty`) | public ArcGIS layer `Permits_Pierce_County` | **none** (no contractor, owner or applicant) | a blank work type or "Replacement Permit" → Other building; **GIS terms not read** |
| **Tacoma** (`tacoma`) | open-data Accela layer, updated daily | an applicant name (homeowner, contractor or solar company: it doesn't say) | **Alteration → Other building** (never guessed); dates are midnight UTC, read as UTC (Pierce's are real times, read as Pacific) |
| **Lakewood** (`lakewood`) | the Clariti / OnCamino portal's **public GraphQL API**, organisation 450 | names (no phone or email) | list newest change first (checked as read); **issue day from each lead's status history**; no project value published; **undocumented API: if the city or Clariti changes it the run fails loudly (`sources/lakewood.ts`)** |
| **Kitsap County** (`kitsapCounty`) | the county's DCD ArcGIS layer (unincorporated + UGAs only) | **none** | Bremerton, Port Orchard, Poulsbo, Bainbridge not read; the county refreshes in batches; **GIS terms not read** |
| **Clark County** (`clarkCounty`) | the county's one "Permits - Building" layer | the applicant's name | Clark County and Vancouver refresh weekly, **the other cities only quarterly**; the layer has no address, so the reader looks each lead's address up by parcel (a failed lookup fails the run); **GIS terms not read** |
| **Richland, Kennewick** (`richland`, `kennewick`), **Pasco** (`pasco`) | EnerGov (valuation, sq ft, contacts with phone / email); Pasco's eTRAKiT (CentralSquare), names only | | Kennewick's "Alteration/Addition" → Other building; "OWNER BUILDER" / "NONE" / "INFORMATION PROVIDED AT A LATER DATE" are not companies |

**Not covered** (checked; don't assume): Everett, Lynnwood, Mukilteo, Arlington, Stanwood, Lake Stevens, Mill Creek, Bothell, Sultan, Mountlake Terrace, Brier, Granite Falls, Gold Bar, Darrington, Woodway (Snohomish); Mount Vernon, Burlington, Sedro-Woolley (Skagit); Puyallup (Cloudflare 403; ArcGIS stops at 2023-10-12: ask the permit center); **Thurston** (only an annual layer; the county's new portal launched 14 Oct 2026: recheck); Benton County outside cities, West Richland, Franklin County outside Pasco, **Yakima County**; Kent, Redmond, Federal Way, Bothell (King); every other WA county.

## Not built / not verified
- Not built: a source for any "not covered" office; per-user lead assignment on this page (the Multifamily Leads page has Take / Release; Permits has not). **Never opened in the real app with real logins**: the latest sources' first live pulls (Lakewood, Pierce, Tacoma, Kitsap, Clark, Tri-Cities, Yakima), Detailed Checks on a real failure.

## Where the rules live (never re-implement)
`src/permits/permitRules.ts` (`RULES`), `rules/<id>.ts`, `sources/<id>.ts`, `readers.ts`, `sync.ts`, `common.ts`, `contractors.ts`, `countyReport.ts`, `kingCountyReport.ts`, `places.ts`, `permissions.ts`, `router.ts`, `permitsPdf.ts`; data `src/db/permits/`; `src/utils/permitView.ts`; screen `src/components/sales/permits/`.
Tests: `rules.test.ts` (the per-source contract), `permitRules.test.ts`, `readers.test.ts`, `sources.*.test.ts`, `router.test.ts`, `permitsPdf.test.ts`, `PermitsTab.test.tsx`.
