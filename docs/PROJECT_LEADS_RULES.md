# Multifamily Leads: rules and guidelines

Sales → **Multifamily Leads** (`src/features/projectLeads/`, nav `project_leads`; server `src/routes/projectLeads.ts` at `/api/project-leads`): construction projects from a **ConstructConnect** export
(apartments, single family, townhomes) with the owner, developer, architect, designer and contractor on each, so sales can phone or email them to onboard or send samples. **Renamed from "Project Leads" on 2026-11-27: only
what people read changed** — the nav label, page title, Users & Roles card, import / Excel names and the note on a customer created from a company. **Code, files, `project_leads` ids, `/api/project-leads`, permission keys (`view_project_leads` …) and tables keep the old name.**
This file is organised by **view and flow**: Companies, Projects, the two drawers, Filters, the three-step Import (and its Undo), Export, and Take / Release.

**How to use this file.** Before adding, changing or removing anything here, read "Rules that never change" and the heading you are touching; check each line against the diff. If the diff makes a line false, fix it in the same commit.

**Source of truth.** The by-view reading of `CLAUDE.md` → **Multifamily Leads (was Project Leads): ConstructConnect projects to contact (2026-11-20, on `feat/project-leads`)** (including the Companies view of 2026-11-27) and the code: `src/utils/projectLeads.ts`,
`projectLeadCompanies.ts`, `projectLeadAccess.ts`, `projectLeadsWorkbook.ts`, `src/db/projectLeads/`. Memory: *project-leads*. Design canvas: **Project Leads — all screen sizes** (https://claude.ai/artifact/8jKDapsQW5FiLFj3875VCi). If this file and `CLAUDE.md` disagree, `CLAUDE.md` wins and this file is fixed.

Standing rules that apply here too: push to `main` only when told; server changes need the Lambdas redeployed; ≥ 90 % coverage per pushed source file; **Postgres only** (tables `project_leads`, `project_lead_companies`, `project_lead_imports`, migration `0020`; `project_lead_import_backups` migration `0021`; `assigned_to_id` migration `0022`;
`project_lead_company_work` migration `0041`): **apply migrations on Render (`npm run pg:migrate -- --apply`) BEFORE the code reaches `main`** (the Companies list joins `0041`), and redeploy the Lambdas; nothing here has been browser-checked unless a line says so.

---

## Rules that never change

- **Permissions** (Users & Roles card "Multifamily Leads", `projectLeadAccess.ts`; **admin only to start**, an admin ticks the rest; admin holds all four at start-up): `view_project_leads` (the projects and companies with their phones and emails), `edit_project_leads` (status, who has it, note), `import_project_leads`, `export_project_leads`. Edit / Import / Export each need View too.
  The server checks every route; the screen hides what it refuses. Every lead the API sends carries `canTake` / `canRelease` for the caller.
- **Taking and releasing** (owner, 2026-11-20): **taking is for yourself, by anyone with Edit, only while nobody has it** (`canTakeLead`; "Take this lead" saves their name: my default, not the Rep picker). **Releasing is the person it's with or their superior** — the existing Visits rule (`canModifyVisit`: **Edit all**, or **Edit branch** over someone on your team), so **no new switch** (`canReleaseLead`). The assignee's id is `assigned_to_id` (an older lead without an id falls back to the name).
  **Every take and release is a line in the lead's history.** There is no rep dropdown for assigning.
- **Staff own status, assignee, note and history; an import never writes them** (and **projects missing from a file stay**). Statuses: **New · Contacted · Samples sent · Onboarded · Not a fit** (`LEAD_STATUSES`), **every change kept in `history`, never trimmed**.
- **A Postgres-only module**: it has no copy to keep in step with MongoDB (new tables, no link to a copied table).
- **Shared pieces (reuse, never rebuild):** `projectLeads.ts` (the workbook reading, `roleGroup`, status words), `projectLeadCompanies.ts`, `DashboardSearch`-style search, `StatePicker` (state is **one multi-select dropdown on every screen size**, owner 2026-11-20), the three-step import styles (`spsi-*` / `spsc-*`, shared with Import from SPS and Import Sales), `customerPrefillForCompany`
  (the Permits contractor pop-up's route into Add customer), the shared `Pagination`.

## Page (`ProjectLeadsPage.tsx`)
- Title **Multifamily Leads**; a search box; **Filters**; **More** (see Export and Import). A **Companies | Projects** switch: **opens on Companies**; Projects is the original list.
- **Phone (under 640px)**: Filters is a **bottom sheet** (`FilterSheet.tsx`, the same fields as the desktop panel, a live "Show N projects" button, the page locked behind it, pinned to the screen). The State dropdown **opens inline under its field** because the panel and the sheet both scroll and would clip a floating one. Phone sheets follow `CLAUDE.md` → Phones: pop-ups, sheets and the iPhone keyboard.

## Companies view (owner, 2026-11-27: "the team wants the designers, contractors / builders and owners / developers listed, not the project data")
- **One row per company across all its projects, owners and developers included.** A company is keyed by the lower-cased ConstructConnect company id, else its name (`KEY` in `src/db/projectLeads/companies.ts`); the list is worked out **in SQL** from `project_lead_companies` joined to its project, so an import shows up at once. **Engineers and consultants (role group `other`) are not in it.**
- A row: **roles** ("Contractor · Owner / developer"), city, how many projects and the latest, **the best person to call** (the contact with the most ways to reach them), the biggest project, status, who has it, and round **Call** / **Email** links.
- **Tabs: All · Contractors · Architects · Interior designers · Owners & developers** with counts (a company with two roles is in both tabs and counted once under All; in a role tab only that role's projects are counted); a **Status** dropdown with counts. **Sorts**: Recently updated, Most projects, Biggest project, Name A–Z.
- **Filters are shared with Projects**: state / city / stage / type / value / updated are about the **projects** (a company stays if it is on at least one matching project; its counts then cover only those); **Lead is with / status / Only reachable** are about the company.
- **Status, who has it, the note and the history belong to the company** (`project_lead_company_work`, migration 0041, keyed by the same key; **an import never touches it**; the project's own status stays on the Projects view): same Take / Release rules as a project.
- **Company drawer** (`CompanyDetail.tsx`): "Where this lead stands" (status, who has it, note), **Who to contact** (every person with Call / Email / **Create customer**), **Projects** (each with the role the company plays there; a tap opens the project's own card) and **History**. Routes: `GET /companies`, `GET /companies/export`, `GET|PATCH /company?key=` (**the key goes in the query: it can hold slashes**).
- **Not built:** a company-level "last contacted" date, merging two spellings of one company, a role the owner can set by hand.

## Projects view (`LeadDetail.tsx`)
- Tabs by status with counts; a row per project; the **project drawer**: "Where this lead stands", **Project** (the file's fields), **Who to contact** (each company with `tel:` / `mailto:` links and **Create customer**, which opens Add customer pre-filled by `customerPrefillForCompany`), **History**. "Custom" adds units and owner type, matched by title + street.
- `roleGroup` sorts roles into owner / architect / designer / contractor / **other** (engineers and consultants, folded away on the screen).

## Import (three steps; `LeadImportModal.tsx`; `POST /import/preview`, `POST /import`, `POST /import/:importId/undo`; needs Import)
- **Like Import from SPS / Import Sales**: **1 Upload + file check → 2 Review → 3 Results.** The workbook is read in a **worker thread** (`runWorkbookParse` kind `project-leads`, `projectLeadsWorkbook.ts`): the export's **"Design Team" sheet is one row per company per project**; "Custom" adds units and owner type.
- **Review (`/import/preview`) writes nothing**: new / changed / the same, contacts added / dropped, samples of what changes, and **a warning when the file looks older than what's stored.**
- **An import adds new projects and refreshes the file's own fields on ones it already has (matched by Project Id; companies replaced); it never writes status, who has it, note or history.** The first file was "Construct Connect Data 6-25-26" (2,195 projects, 18.5k companies); it goes back to 2012 (the Updated filter narrows it).
- **The latest import can be undone, once** (Results, or More → **Undo last import**; `undoImport`): every touched project is saved first in `project_lead_import_backups` (**only the latest import's are kept**); undo puts refreshed projects and their companies back and removes the ones the import added — **unless staff already set a status / note / assignee on them, which stay.**

## Export (needs Export)
- **More → Download as Excel** (`GET /export`; the Companies view has its own `GET /companies/export`, **one row per company**). Disabled when nothing is shown.

## On a phone
- Described above (Filters sheet, inline State list); check `ProjectLeads.css` before changing the rows or the drawers at phone width. **Never opened on a real iPhone.**

## Not built / not verified
- Not built: a rep dropdown for assigning; a reminder when a lead goes quiet; relevance of the old projects (the Updated filter only narrows); a company-level "last contacted" date; merging company spellings. **Not browser-checked, never opened with real logins**: the Companies view, the phone Filters sheet, the three-step import on a real file, Undo. **Run `npm run pg:migrate -- --apply` on Render for 0020–0022 and 0041** (the list joins 0041).

## Where the rules live (never re-implement)
`src/utils/projectLeads.ts` (workbook, `roleGroup`, `LEAD_STATUSES`), `projectLeadCompanies.ts`, `projectLeadAccess.ts` (`canTakeLead`, `canReleaseLead`), `projectLeadsWorkbook.ts`; data `src/db/projectLeads/` (`companies.ts` tested on PGlite); server `src/routes/projectLeads.ts`; screen `src/features/projectLeads/`.
Tests: `projectLeads.test.ts`, `projectLeadCompanies` tests, `projectLeadAccess` tests, the route test, `src/features/projectLeads/projectLeads.test.tsx`.
