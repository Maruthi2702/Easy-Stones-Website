# Users, Roles, Locations and the Side Nav: rules and guidelines

Admin → **Users & Roles**, which is **three pages of one screen** (`users`, `roles`, `locations` in `src/utils/navPins.ts`; one
component, `UsersRolesTab`, with a `section`) plus **Side Nav Order** (`NavOrderTab`) and the **Send Notification**, **Team
Location** and **Email Log** (`view_email_log`, CLAUDE.md → Email log) pages that hang off the same permissions. Module `src/features/users/`; server routes under `/api/admin/users`,
`/api/admin/roles`, `/api/admin/locations` in `server.ts`, onboarding in `src/routes/userOnboarding.ts`, team access in
`src/services/teamAccess.ts`. This file is organised by **page and flow**: Users (list, Add, Edit, sign-in, online, team access),
Roles & Permissions, Locations (form sections), Side Nav Order.

**How to use this file.** Before adding, changing or removing anything here, read "Rules that never change", the heading of the
page or flow you are touching, and check each "never / always / only" line against the diff. A **new permission** goes in the
file that owns its card (below), never a hand-typed `requirePermission('manage_users')`. If the diff makes a line false, fix
the line in the same commit.

**Source of truth.** The by-page reading of `CLAUDE.md` → **Users, Roles & Permissions, Locations; team access (2026-10-16)**,
**Who is online (2026-10-16)**, **Staff sign-in: temporary passwords and invites (2026-10-15)**, **Passwords: one hasher (2026-12-04)**,
**Sales reps: one rule, one list** (the Location's Sales person), **Locations: one dropdown** (the hidden "Demo" location), **Check In
permissions**, and the code in `src/utils/usersAccess.ts`, `userForm.ts`, `locationForm.ts`, `teamAccess.ts`, `userPresence.ts`. Memory notes
behind it: *staff-first-sign-in*, *staff-cutover*, *daily-report-email-list*, *side-nav-option-c*. If this file and `CLAUDE.md` disagree,
`CLAUDE.md` wins and this file is fixed.

Standing rules that apply here too: push to `main` only when told; server changes need the Lambdas redeployed; ≥ 90 % coverage per
pushed source file; **Users, Roles and Locations are on Postgres since 2026-11-16 and locked** (read through `src/db/staff/`; the Mongo copy is
stale; never re-run the staff copy); never keep a live-site login; nothing below has been opened in the real app with real logins or on a
real phone unless a line says so.

---

## Rules that never change

**A role's name decides nothing (owner, 2026-12-18).** No screen, route or rule compares a role to `'admin'`, `'director'`, `'manager'`,
`'driver'` and so on: who may see or do something is a switch on the role, so renaming a role (or building "Head of Sales") can never
silently take access away. `src/utils/noRoleNames.test.ts` reads the app's source and fails on a comparison with a role's name; its three
exceptions are listed in its header (`startupSeeds.ts`, the old Admin page's badge colours). What the names used to give
is handed to the roles that had it, **once**, by `NEW_PERMISSION_GRANTS` in `startupSeeds.ts` (recorded in `seededPermissions`, so a switch an
admin turns off stays off). **Where a name used to stand in for something, the replacement is:** Lost Sales, product prices, the Crossover
Sheet and its colours, and four side-nav pages (Crossover, Delivery Schedule, Daily Report, Inventory Analysis) — their own switches;
Voice Assistant — `manage_voice_words`; the Check-In QR address — `change_checkin_qr_domain`; the Route Planner's scope — an all-locations
login (`'*'`, which start-up gives every administrator) and its default rep filter — that scope, then **View team calendar**; who a team
manager can never reach — a role holding Full access; the card-receipt approvals — the four switches in `docs/CC_RECEIPTS_RULES.md`;
who counts as a sales rep (can own customers, appears in rep pickers, goals, visit schedule, reminders) — **Sales rep** (`is_sales_rep`); check-in push to a branch's reps when none is named — Sales rep and not **View team calendar**; landing on `/sales` at `/` — having at least one Sales page (`hasSalesPage`); being signed in as staff — `type === 'internal'`.

**One permission per action.** Every Users & Roles action has its own switch (`src/utils/usersAccess.ts`, `USERS_ROLES_SECTIONS`; the card
is built from it and `usersAccess.test.js` fails if a key has no switch). **`manage_users` is "Full access"**: it holds every action, so no
existing role lost anything. Any action in an area opens that area's page and loads its list (no separate "view" needed):
- **Users**: view · add · edit · reset sign-in (temporary password / invite link) · deactivate / reactivate · unlock · delete.
- **Roles & Permissions**: view · edit permissions · add · delete (custom roles only).
- **Locations**: view · add · edit · delete.
- **Visit & resource types** (one switch, `manage_type_lists`, or four per list: add / edit / reorder / delete) — see `docs/DASHBOARD_RULES.md`.
- **Side nav**: Side nav order.
Routes use `requireAction(key)` / `requireArea(area)` / `usersAccess(key)`, **never a hand-typed `requirePermission('manage_users')`**; screens use
`can(user, key)`. **Left on `manage_users` on purpose:** the Delivery Schedule's column arranging (a separate `arrange_delivery_columns` switch now exists too).

**Team access is not Users & Roles.** `manage_team_users` (Users & Roles card → Team) lets a manager / director **see the people at their own
locations, who is online, and deactivate / reactivate / unlock them — nothing else** (no add, edit, delete, passwords, Roles, Locations).
**Which people**: the role's `manageableRoles` (Roles & Permissions → "People … can manage", chosen per role by an admin), only those whose locations
are **all** the manager's, **never themselves, and never a role holding Full access (`manage_users`)** — by that switch, not by a role's name (`protectedRoleNames`, `src/utils/teamAccess.ts`, the guard `src/services/teamAccess.ts`). **Nobody holds
`manage_team_users` until an admin ticks it.** A new Users action for managers goes through `usersAccess` / `memberAllowed`.

**Every permission on a route is checked on the server**; no route answers "any login" (`CLAUDE.md` → No route answers "any login"). A list many
screens share uses `requireSalesPage`. Left open on purpose: `/api/admin/locations` (trimmed for non-managers, the check-in page needs it),
`/api/user/me`, change-password, and the pinned-tabs and route-planner-filter routers (the user's own data).

**Sessions end when a password changes.** Every password change — their own, a first password, an invite, an admin reset — bumps `sessionVersion`
(`sv` on every staff token, checked by `authenticate`), so older sessions end. `authenticate` also refuses any account still on a temporary password.

**Shared pieces (reuse, never rebuild):** the form template (`FORM_TEMPLATE.md`, `FormModal`, `FormSection`, `FormField`, `FormPicker`),
`LocationPicker` / `orderLocations`, `RowMenu`, `src/services/passwordHash.ts` (the one hasher), `src/services/staffSession.ts` (setup sessions),
`src/utils/dailyReportRecipients.ts`, `src/utils/hiddenLocations.ts`.

---

## Users (`userList/PeopleList.tsx`, `PersonPanel.tsx`, `personSummary.ts`, `useUserActions.ts`, `usePresence.ts`, `usersList.ts`; redesign 2026-12-25, owner approved the mockup, **not merged**)

Design: claude.ai artifact **Users and Roles redesign** (https://claude.ai/artifact/EDpK1Rn4NhLQXh4gSCiKXT), built from these screens with a fake server. **The page uses the Customers list's own pieces and styles** (`.cl` / `cl-*` from `customers/list/CustomerList.css`, `FilterDropdown`, `LocationTag`, `RepBadge`, `LETTERS`, the shared `Pagination`): a change to those changes Users too, so check both screens.

- **Header row** (as on Customers): title and count, search (name, username, email, role; **/** jumps to it), a **filter icon**, a **⋯** and a gold **Add user** (the round + on a phone). Under it the **People | Org chart** tabs; what is filtered shows there as removable tags with Clear all.
- **Filters and ⋯ are one component on every size** (`components/HeaderMenu.tsx`, tested): a panel under the icon on desktop and tablet (bigger rows from 640 to 899px), the Customers bottom sheet (`cl-sheet`: full width, handle, ✕, safe-area footer) under 640px. **Each filter is a Customers `FilterDropdown`** under its label (Role · Location · Online · Needs attention; "All roles" / "All locations" / "Anyone" / "Everyone" until picked, a count per choice, search past 8); its list opens in place inside the panel or sheet, so the scroll box never clips it. Footer: **Reset** and **Show N people**. ⋯: Copy emails of this list, Show who’s online, Show the org chart / the list.
- **Table** (`cl-table`): tick box · Name (username under it, **Locked** tag) · Email & phone · Role · Locations (tags, +N, All locations) · Reports to (rep badge, then the warning words, see *Who sees whom*) · Online · row ⋯. The A–Z strip filters by first letter; ticking people shows the Customers selection bar (Copy emails, clear). A phone gets a card per person.
- The row ⋯ has **View details · Edit user (View account without the switch) · Unlock account (only when locked) · Deactivate / Reactivate · Delete…**, each only with its own switch (`allow.*`, `usersAllow.ts`). Team access (`manage_team_users` alone) gets Unlock / Deactivate only, no Add user.
- **Person panel** (`PersonPanel.tsx`, the Customers drawer): ↑ ↓ through the list as filtered, Edit user, the person's warnings, their Reports to chain (a deactivated manager marked), their people, and **whose work they see** per feature, counted by `scopeOf` (`personSummary.ts`, tested).
- `UsersSection.tsx` and `useUserFilter.ts` are the old list; nothing renders them now. Delete them once this is merged and nothing imports them.
- **Delete** is permanent (its own switch) and the server refuses **deleting your own account**; **Deactivate** is the reversible choice ("Stop this person signing in, keep their history"). Check what delete leaves behind before changing it: it is not documented.
- **Online** (`CLAUDE.md` → Who is online): every signed-in tab opens a socket (`PresenceReporter` → `src/api/presence.ts`) that says who it is (`presence_hello`, **a staff token only**, customers are refused)
  and, at most once a minute while the mouse / keys / touch are used in a visible tab, `presence_active`. The server keeps the list **in memory** (`src/services/presence.ts`: one entry per tab, **Active** until 10
  minutes without activity, then **Idle**; device from the User-Agent) and pushes `presence_update` **only to sockets whose user has `manage_users`**; `GET /api/admin/users/presence` is the first load.
  `lastSeenAt` is written at most every 5 minutes while online and when the last tab closes; `lastLoginAt` is on the record. **One server instance only** (two would each hold half the list); a phone's background tab
  disconnects and shows "Last seen". Display rules: `src/utils/userPresence.ts`.

## Add user / Edit user (`userForm/AddUserForm.tsx`, `EditUserForm.tsx`; FORM_TEMPLATE; rules `src/utils/userForm.ts`)

- Four sections: **1 Who are they?** (Full name\*, Work email\*, Phone number, Username, Joining date\*), **2 What do they do?** (Role\*), **3 Where do they work?** (Locations\*, with a **home location**), **4 How will they sign in?** (Sign-in
  method; Temporary password). Edit has the same with **Sign-in** and **Unlock now**.
- **Username**: 3–32 characters, format-checked, suggested from the name ("Alex Rivera" → `alex.rivera`), **availability-checked**, and **can't be changed on Edit** ("a driver's deliveries are linked to theirs"; older names with spaces / capitals would fail the new format).
  **Password**: at least 8 characters, **enforced when a password is set** (older shorter ones still sign in); a customer's and a supplier's too.
- **Phone** is optional, stored in international form (+12065550142): a 10-digit or 1+10 number is a US number, anything else starts with `+` and has 8–15 digits.
- **Edit sends only what changed** (`userEditFields`): role and home branch always, the rest only when changed, so an older account with no email or joining date isn't made to invent one (owner, 2026-10-05).
- **A temporary password is handed over in person or by phone** (an easy-to-read-aloud one like "Granite-4821-Ridge", `generateTempPassword`), expires after **7 days**, and gives a **setup session** only; an **invite link** works once and signs them straight in.
  Copy buttons and `SignInHandover` are the hand-over. The footer says "Last changed by … · Oct 3" or "Added Sep 12".
- **Reports to** (2026-12-22, Edit user, section 2): who a person's Weekly Report goes to **and, since 2026-12-23, who is in a manager's "My people"** (`users.reports_to_id`; a searchable list with "No one"). The form and the server ask the same function (`reportsToProblem`, `src/utils/orgChart.ts`): **never themselves, someone on the list, active, and never a loop** (400 on field `reportsToId`); deleting the manager clears it. Sent only when changed like the other fields. Every change is kept (see *Who sees whom*). Weekly Report rules: `docs/WEEKLY_REPORT_RULES.md`.
- **Which locations**: the Locations picker is `LocationsPicker` (a person assigned `*` is company-wide). A user's `assignedLocations` is what every branch-scoped screen reads, and the **home location** is the one filters open on. The hidden **Demo** location is offered
  only to a login already assigned to it by name.

## Who sees whom: access levels, Reports to, the org chart (2026-12-23, built on `claude/project-thread-gmxdul`, **not merged**; `CLAUDE.md` → *Who sees whom*)

Design: claude.ai Doc **Who sees whom** (https://claude.ai/artifact/6Stcvjbx6sz5YesCayZQRC). Rules (`src/utils/accessLevels.ts`, `teamScope.ts`, `orgChart.ts`, `accessCheck.ts`):

- **One level per people feature, per role**: Own · My people · My locations · Everyone (Off where the feature is an action). The level is **the switches the role already held** plus one new **My people** key per feature; **no migration gives a My people key to anyone** and no role's access changed when levels arrived (`accessParity.test.ts`). **A new people feature is a row in `FEATURES`** (keys, card, base level) and asks `scopeOf(viewer, id, staff)`; **never a hand-built team** (`accessGuard.test.ts` fails). Never read a role's name.
- **My people** = the person and everyone below them in Reports to, **however many levels down**. A deactivated manager is passed through (their people count under that manager's manager). **My locations** = everyone who works at the viewer's home or assigned locations (All locations = everyone); someone assigned All locations is on no branch's team.
- **Reports to is validated twice by one function** (`reportsToProblem`): the Edit user list refuses a loop, a deactivated person and themselves before saving, and the server answers the same 400. **Every change is kept** in `reports_to_log` (who, from → to, by whom, when; append-only; the newest 2 under the field in Edit user and **Show all** up to 50; nothing shows until there is a change or if the log can't be read, `GET /api/admin/users/:id/reports-to-log`, Users area). Writing the log never undoes the save.
- **Users page**: a **Reports to** column; chips (`peopleFlags.ts`): *has a deactivated manager* (red), *on a Reports to loop* (red), *need a Reports to* (amber: Weekly Report writers, and people at a location of a My people manager, except that manager's own managers and All-locations people), *skip their branch manager* (blue, only where someone at their location who sees by My locations would lose sight of them). Deactivated people are never flagged. Each row carries the same word.
- **Org chart** (`orgChart/OrgChartView.tsx`, `orgChartRows.ts`; `buildOrgTree` in `orgChart.ts`): a tree from Reports to, a location filter (a person is shown if they work there, and the people above them so the line to the top stays), Collapse / Expand all, "N below" per manager. Deactivated people are left out and their reports hang under the next active manager up; someone on a loop is shown once, cut at the first by name. A manager who is deactivated shows their people with a **Manager deactivated** tag.
- **The skip-a-level rule is OFF** (`SKIP_RULE_ON = false`, `teamScope.ts`). Edit user still *says* when a Reports to skips a branch ("X isn't a manager at Kent, so Y skips the branch manager there. Place screens … don't change"); that note is structural and shows for **any** branch person reporting to an All-locations manager, so it can appear while nobody is hidden. Turn the rule on only after reading `scripts/access-levels-check.ts` on the live staff list.
- **Left on their own rule (a later phase)**: card receipts, Weekly Report reading, the Users page's team access, the Route Planner. The $150 second-approval limit stays a constant in `receiptApproval.ts`; **room is left for a per-role setting**, not built.
- **Not verified**: none of this in the real app with real logins or on a real phone (checked in Chromium, desktop / 390px, light and dark, on a scratch Postgres with an invented company: Users, Org chart, Roles panel, Duplicate role, Edit user's loop refusal, save and history). `0065` is **not applied anywhere** that matters; apply it only when the owner says.

## Sign-in rules these screens drive (`src/services/staffSession.ts`, `src/routes/userOnboarding.ts`; `CLAUDE.md` → Staff sign-in, Passwords)
- Staff sign in on `/login` (`/admin/login` still works). A **temporary password** gets only a **setup session**: a 30-minute token signed with a key *derived* from `JWT_SECRET` and a cookie scoped to `/api/auth`, so no other route accepts it
  (**keep it that way rather than adding "refuse setup tokens" checks elsewhere**). The app opens on "Choose your password" (`ChoosePasswordPage`, via `ProtectedRoute`); saving it signs them in for real. A new way to sign in or set a password goes through these two files.
- **Five wrong passwords lock the account for 15 minutes** (`User.incLoginAttempts`); any password reset or chosen password lifts it (`clearSignInLock`); **Unlock now** is `POST /api/admin/users/:id/unlock` (Unlock switch, or team access within scope).
- Hashing is `passwordHash.ts` only (argon2id behind `PASSWORD_HASH=argon2id`, bcrypt still read; **never roll back past it**; `CLAUDE.md` → Passwords).

## Roles & Permissions (`roles/RolesSection.tsx`, `PagePermissionDialog.tsx`, `CreateRoleDialog.tsx`, `pagePermissions.ts`)

- **Header row** (the Customers one, 2026-12-25): title and count, **Find a role**, a filter icon (**Show**: all roles, has people, no one yet, built in, made here, one `FilterDropdown`), a **⋯** (Add role, Duplicate the open role, Delete it when it isn't built in, each with its switch) and **Add role**; the same `HeaderMenu` as Users. Each role in the list shows how many active people hold it. Unsaved changes sit in a bar at the bottom (Discard / Save, "affects N people") and switching roles with unsaved changes asks first (Keep editing / Discard / Save and switch).
- Left: the **Roles** list (**Add Custom Role**, e.g. "Lead Generator"); right: **"<Role> Access Permissions"**, grouped by page / module (`pagePermissions.ts`, `permissionGroups.ts`), and **"People <Role> can manage"** (the team-access list; a role holding Full access is never offered).
- **System roles can't be deleted** ("Cannot delete system roles"); a custom role can, with the delete permission. **A role's permissions decide who counts as a delivery driver** in the staff list (`/api/salesreps`), so that list can't be served stale after a role change.
- **"Whose work <Role> sees" panel** (top of the role's permissions, `roles/AccessLevels.tsx`): one Off / Own / My people / My locations / Everyone picker per people feature (`FEATURES` in `src/utils/accessLevels.ts`), saved as ordinary switches. **Duplicate role** (the copy icon on a role) starts a new, non-system role with every switch and level the original has and its "People … can manage" list; nobody is moved to it.
- **Weekly Report card** (`pagePermissions.ts`): Write my own / See my team's / See everyone's (`src/utils/weeklyReport.ts`). Nobody holds them until an admin ticks them; no migration grants them.
- **A new permission** is added to the file that owns its card (`pagePermissions.ts` for a page card; `usersAccess.ts` for the Users & Roles card; `checkInAccess.ts` for the Check In card, `supplierAccess.ts`, `projectLeadAccess.ts`, `paymentsReceived.ts`'s `PAYMENTS`, etc.), with a test that fails if a key has no switch,
  and **any "give once to roles that already hold X" is a named migration constant** (`CHECKIN_MIGRATION`, `PAYMENTS_MIGRATION`, `TEAM_FILES_MIGRATION`…) so existing roles lose nothing. Never assume a role has a new switch.

## Locations (`locations/LocationsSection.tsx`, `LocationForm.tsx`; rules `src/utils/locationForm.ts`; **shared by the form and the server**, so a location can't pass one and fail the other)

- **List**: Name, Address, Primary contact, Region · RDC, Edit / View and Delete (own switches).
- **Form sections**: **1 Which location is it?** (Full name, Short name, Short code, Region, RDC, profit center / warehouse), **2 Primary contact**, **3 Accounting contact** ("same as primary" or its own), **4 Defaults for customer sales** (Sales person, Price level 1–4, Payment terms
  C.O.D, Sales tax area / rate, `startingRepFor`), **5 Cost overrides** (avg unit freight, unit overhead %), **6 Who gets the Daily Report PDF every day** (people with a login + other emails, up to 25; `docs/DAILY_REPORT_RULES.md`).
- **The short name (`name`, e.g. "Charlotte") is the key every other record uses** (assignedLocations, check-ins, Daily Reports…): **set once on create, never renamed** (a renamed location leaves its old Team Files folder and gets a new one). Short code and short name are unique; the **RDC is another location**, and deleting a location clears every other
  branch's RDC that named it. Address (street, city, 2-letter state, 5-digit ZIP) is required; phone and fax are 10 digits; every text field has a length ceiling.
- **A location's address and phone print on the Selection Sheet's letterhead** (`letterheadFor`, Kent fallback); the contact line is switched off for now (2026-10-04).
- **`GET /api/admin/locations`**: the full record (accounting, sales defaults, cost overrides) goes **only to people who can manage locations**; everyone else gets just what prints on a selection sheet and the default sales person. The hidden **Demo** location is sent only to a login assigned to it by name; **a new location read that feeds a dropdown or per-branch screen goes through `locationNames()` / `locationsList()`** (`CLAUDE.md` → Locations: one dropdown).

## Side Nav Order (`navOrder/NavOrderTab.tsx`, `src/utils/navPins.ts`)
- Admin → **Side Nav Order** (switch `NAV_ORDER`): move modules and pages up / down **for everyone** (Option C + pins; the desktop panel is a fly-out that closes after picking). **Adding a page or module is `navPins.ts`** (and its icon in `src/components/sales/navIcons.ts`);
  **the phone tab bar and More menu follow it with no phone-specific change** (`phoneNav.ts`, `CLAUDE.md` → Phone tab bar). Personal pins are set on desktop (the user's own data). Anyone who can check in but open no Sales page is sent to `/checkin` (`isCheckInOnly`).

## On a phone
- Under 640px Users is a card per person, the filters and ⋯ are bottom sheets, and Add user / Add role is the round +. Roles' list scrolls sideways above the role. Checked in Chromium at 390px, light and dark; **not verified on a real phone.**

## Not built / not verified
- Nothing in the code or `CLAUDE.md` provides a person-level (not role-level) permission override or an audit log of permission changes. **Not verified in the real app with real logins**: the Team access path with a real manager, an invite link end to end,
  a locked account's Unlock now, the presence list over a day, the location Daily Report list after a rename.

## Where the rules live (never re-implement)
`src/utils/usersAccess.ts`, `accessLevels.ts`, `teamScope.ts`, `orgChart.ts`, `accessCheck.ts`, `teamAccess.ts`, `userForm.ts`, `locationForm.ts`, `userPresence.ts`, `dailyReportRecipients.ts`, `hiddenLocations.ts`, `navPins.ts`, `phoneNav.ts`; `src/services/teamAccess.ts`, `staffSession.ts`, `passwordHash.ts`, `presence.ts`;
routes `server.ts` (`/api/admin/users|roles|locations`), `src/routes/userOnboarding.ts`; data `src/db/staff/`; screens `src/features/users/`. Tests: `accessLevels.test.ts`, `accessParity.test.ts`, `accessGuard.test.ts`, `accessCheck.test.ts`, `orgChart.test.ts`, `teamScopeLevels.test.ts`, `peopleFlags.test.ts`, `orgChartRows.test.ts`, `reportsToLog.test.ts`, `usersAccess.test.js`, `teamAccess.test.ts`, `userOnboarding.test.ts`, `src/features/users/users.test.tsx`, `permissionGroups.test.ts`, `usersList.test.ts`.
