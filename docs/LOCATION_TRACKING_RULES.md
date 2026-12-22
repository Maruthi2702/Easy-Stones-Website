# Location tracking, Team Location, Send Notification and the phone app: rules and guidelines

Three admin screens and one phone-side collector that share one set of permissions and one privacy contract:
**Admin → Team Location** (`src/features/teamLocation/`, nav `team_location`: **Map** and **Access log**, with a person panel
**Day · Phone · Requests**), **Admin → Send Notification** (`src/features/notifications/`, nav `send_notification`), the
**phone collector** (`mobile/src/collector/`, `mobile/src/location/`, `mobile/src/locate/`; the website's `src/features/locationCollector/`
is the older Capacitor path) and **Locate now**. This file is organised by **screen and flow**. The long dated history and owner quotes are in
`CLAUDE.md` → **iOS app and Team Location**, **Location tracking v2**, **Send Notification**, and `mobile/README.md`, `docs/ANDROID_LAUNCH.md`,
`docs/IOS_APP_STORE.md`.

**How to use this file.** Before adding, changing or removing anything about who is tracked, what is collected, who may see it, the consent
wording or a push, read "Rules that never change" and the heading you are touching. **This is the most privacy-sensitive module in the app**: a
change that shows more, collects more, or shows it to more people needs the owner's say-so and HR / legal sign-off first. If the diff makes a line
false, fix the line in the same commit.

**Source of truth.** The by-screen reading of the three `CLAUDE.md` sections above plus `src/utils/locationTracking.ts`, `locationRequests.ts`,
`locationHealth.ts`, `pushSend.ts`, `src/routes/locationTracking.ts`, `locationRequests.ts`, `pushSend.ts`. If this file and `CLAUDE.md` disagree,
`CLAUDE.md` wins and this file is fixed. Memory behind it: *location-signoff-done* (HR/legal sign-off on consent v2, 2026-11-21), *location-tracking-v2*,
*push-notifications-working*, *app-on-testflight-in-use*, *app-submitted-for-review*.

Standing rules that apply here too: push to `main` only when told; server changes need the Lambdas redeployed; **tracking tables are Postgres
only** (`location_points`, `location_consents`, `location_latest`, `location_device_health`, `location_view_log`, `location_requests`; migrations 0017,
0019, 0029) and **a new migration is applied on Render before the push**; **a new app build is needed before any native change exists on a phone**;
≥ 90 % coverage per pushed source file; **nothing here was verified on a full real day** (see "Not verified").

---

## Rules that never change

**Who is tracked**: a role holding `track_location` (Users & Roles → **Location Tracking**). **Nobody holds any tracking switch until an admin ticks it.**
- **When**: **7 AM–6 PM on the person's workdays, on their branch clock** (`locationTracking.ts`). Workdays = Monday–Friday, minus a day they logged **Personal Time Off**, plus a Saturday / Sunday when they
  have a non-cancelled calendar entry or (a driver) a delivery on their `drv_<username>` column; an In-office admin day is a normal workday. **The server enforces it** (`POST /points` drops anything outside)
  as well as the app. Points are kept **90 days** (`src/jobs/locationRetention.ts`).
- **Consent first, recorded on the server** (`location_consents`, one row per person per `CONSENT_VERSION`; **bump it when the wording changes**; **the code says 4** (`CONSENT_VERSION` in `locationTracking.ts`, the owner's canvas wording); `CLAUDE.md`'s older text still says 3 and is out of date: fix it when next touching that section). Until the row exists the server **refuses their points (403, code `consent`)**; `/status` says `consented`; the record is **never deleted with the points**. Team Location says "Hasn't agreed to share location yet".
- **No 24/7 tracking.** The owner asked once; it was advised against (privacy law, App Review, HR's sign-off covers 7–6 only). If it is ever built it is an opt-in tier with its own consent wording and per-person window.
  The only thing outside 7–6 is **Locate now** (below).

**Who sees it**: `view_team_locations` sees the **tracked people on their team** (`teamScope.ts`); anyone else answers **404**, a person outside the team answers 404. **The server decides, the screen mirrors.** `view_location_audit` (Access log) is separate; `locate_on_request` is separate;
`skip_always_location_prompt` only changes whether a tracked person can dismiss the "Set location to Always" card. **A reading of a visit location leaves the server only through `POST /api/visit-locations`** for `see_visit_locations` (that is the Dashboard's stamp, `docs/DASHBOARD_RULES.md`).

**The access log is admin-only and the tracked person never sees it** (owner). **Every trail is logged and fail-closed** (no trail is returned if its log line can't be written), every Locate now is logged, and the live map once per viewer and person per 12 h (best effort). Kept **1 year**
(`VIEW_LOG_RETENTION_DAYS`), not deleted with the points. Append-only: never add an edit or delete.

**Completeness over battery** (owner): all the window, Low Power Mode doesn't reduce it; a dead phone is the only gap and the screen says so. Live view is by **polling, not push** (Lambda can't hold sockets; 150–200 people).

**Bad data is dropped, not shown**: a jump over 300 m faster than 90 m/s from the previous / newest saved point is dropped as a bad fix; a point may be up to 48 h old (`MAX_POINT_AGE_MS`) but is read on its **own** time; a gap of 12+ minutes breaks the line (no line is drawn across a gap, miles are summed per segment).

**Never log or store text that shouldn't be**: no location point is written to an ordinary log line; the person is **not notified** when an admin asks to locate them (owner, 2026-11-22; the wording says so and a manager may request outside work hours).

**Shared pieces (reuse, never rebuild):** `teamScope.ts` (who is on whose team), `locationTracking.ts` (`TRACKING`, the window, the workday facts), `locationRequests.ts`, `locationHealth.ts` (`quietReason`), `pushSend.ts`, the shared `DashboardSearch`, `RepFilterPicker`-style people filter, `DatePicker`, `FormModal`.

---

## Team Location → Map (`TeamLocationPage.tsx`, `TeamMap.tsx`)

- Header **Team Location** with "N live · M tracked on your team · 7 AM – 6 PM on workdays, branch time" and a Refresh (the screen polls every **15 s**, never two at once, refetches when the tab returns). **Map | Access log** tabs show only with both switches.
- **Controls** (floating over the Google map): a search ("Search name, branch or role"), a **People** picker (All people / No one / a name / "N of M people") and **Show: Everyone · Live now · Needs a look · Hasn't agreed yet**. Empty states: "No one is being tracked on your team" ("Turn on Share location for a role in Roles & Permissions"), "No one matches".
- **`GET /team` is one small snapshot per poll** (`location_latest` + health + the day's facts: three queries for everyone). `location_latest` is written in the same transaction as the points and **only forward in time**, so a late backlog never moves anyone back.
  **Why-quiet (`quiet`)**: for someone who should be reporting and isn't: permission, battery ≤ 15 % / ≤ 5 %, Low Power, a backlog, or plain silence — **only on a day tracking is on**. "No data" says the app may not have been running.
- **Not built:** marker clustering, stops (dwell) on the map, a silent-push wake before 7 AM.

## Team Location → person panel (`PersonPanel.tsx`)

- Head: name, role · branch and a status pill. A banner shows the current Locate now ask. Tabs **Day · Phone · Requests** (Requests only with `locate_on_request`).
- **Day**: a date picker (never after today), a summary line (miles, first and last point, count), **Stops**, and the trail on the map. **Opening a trail is logged first**; miles are per segment; the access log records the view.
- **Phone**: the device's health (battery, charging, Low Power, permission, queued points, app version, last heartbeat), and a **reminder** button when something needs the person to act (battery, permission). A **Locate now** button is greyed until the person has agreed to the **current** wording.
- **Requests**: the log of asks about this person (who, why, when, answered / expired).

## Locate now (`LocateDialog.tsx`, `locationRequests.ts`, `src/routes/locationRequests.ts`)

- The one way to see a position outside 7–6, **only when an admin asks** (owner's choice over 24/7). Rules: the asker holds `locate_on_request`; the person is **tracked, on the asker's team (404 otherwise) and has agreed to the current wording**; a **reason of 5–200 characters is required** and kept; **one open ask per person**
  (it expires after 15 minutes, `REQUEST_TTL_MS`); **you can't ask about yourself**.
- Routes: `POST /locate`, `GET /locate?userId=` (the log), `GET /locate/:id`, and for the phone `GET /locate/pending` (who asked and when, **never the reason**) and `POST /locate/:id/answer`. **The answer is kept with the ask in `location_requests` (90-day cleanup) and never in `location_points`**, so ordinary points are still dropped outside 7–6.
- **Screen**: a form ("Why do you need it?", required), a status line while it waits (checked every 4 s), the answer as a blue ring on the map with accuracy ("Accurate to about 40 m"). **Phone**: the app answers an open ask **silently** whenever it is in front (at start, on resume, at most once a minute) with one reading; **nothing is shown on the person's phone**.
- **Limit:** an ask to a force-quit or Low Power phone stays **Waiting** until the app is next opened (a silent push needs native code and the APNs key: the next phase).

## Team Location → Access log (`AccessLogPanel.tsx`, `GET /access-log`)
- Needs `view_location_audit` (**404 without it**; that switch alone opens the page). Search ("Search a viewer or a person"), refresh, rows of who looked at whom and when (trail, map, Locate now). Empty: "Nothing logged yet: every look at a map or trail is recorded here".

## Send Notification (`SendNotificationPage.tsx`, `pushSend.ts`, `POST /api/push-send`, `GET /api/push-send/people`)

- Admin → **Send Notification**: pick people (search by name, role or branch; **a branch heading ticks only those with a phone**) and send a message of **up to 120 characters** (`MESSAGE_MAX`) under the **fixed title "Easy Surfaces"**. Up to **200 recipients** per send.
- Switch `send_notifications` (Users & Roles → **Notifications**; nobody holds it until an admin ticks it). **Recipients are limited to the sender's team** (`teamScope.ts`; all-location logins reach everyone); **deactivated people excluded; an id outside the team is dropped, never confirmed.**
- **Only people with a registered phone** (signed in to the app, notifications allowed) receive it: the list greys the rest ("No phone set up") and the answer names who had none and how many Apple refused. `POST /api/push-devices/test` also takes an optional `message`.
- **Not built:** a log table (each send is only a server log line), scheduling, templates, sending to a role, opening a specific screen on tap (every push opens `/sales`). **No new automatic push or email is added without the owner saying** (visit-due reminders, receipt reminders and the receipt digest are all switched off or not built).

## The phone collector, consent and health (`mobile/src/collector/`, `location/`, `locate/`, `host/`)

- The iPhone / Android app is **the live website in a WebView plus native screens** (`mobile/`, Expo). **The collector runs in React Native, not the page**: `core.ts` is its rules in plain TypeScript (tested, run by the root `npm test`), driven by the background task and a 30 s timer, resumed from saved state on a launch with no page. **Never remove** the web view's `keyboardSafeProps` (`CLAUDE.md` → Phones).
- **Consent, the "location is off" banner and answering Locate now are native** (the website draws none of them inside the app: `phoneOwns`). **The wording has one version number; change the text and the number together.** A point per ~45 s inside the window; unsent points queue per person and go in batches of up to 200 every 30 s / 10 points; a **heartbeat** every 5 minutes and at once when the battery falls to 15 % / 5 %;
  a "still here" position after 5 quiet minutes; the "Location on until 6 PM" pill.
- **"Set location to Always" can't be closed** for a tracked person on While Using / Ask Next Time (Open Settings is the only button) unless the role holds `skip_always_location_prompt` (then ✕ and Later).
- **A closed iPhone app is restarted by a 200 m geofence** around the newest in-window position (`wake.ts`); Android is not restarted. **The page's own `navigator.geolocation` is answered by the phone** (`geolocationShim.ts`) so WKWebView doesn't ask a second time.
- **Battery** (2026-12-01): `High` accuracy (≈10 m), 50 m distance interval, `pausesUpdatesAutomatically`, "still here" at `Balanced`; a still phone sends only "still here" points. **Needs a new build; compare a full day's trail and battery on a real iPhone against build 18 before trusting it** (fallback: `Balanced` and 100 m).
- **Android**: the Capacitor `android/` project with a Java `LocationHealth` plugin; pushes are Apple-only until FCM is built; Google Play's background-location declaration is the slow step (`docs/ANDROID_LAUNCH.md`).
- **The older Capacitor path** (`ios/`, `android/`, `plugins/location-health/`, `src/features/locationCollector/`) stays in the repo until the React Native app is proven; nothing is deleted. Every call into a native plugin is guarded because the live site also runs inside older builds.

## On a phone
- Team Location and Send Notification are admin screens (a computer); the phone side is the collector above. **Not verified on a real phone**: a full tracked day, a force-quit relaunch by the geofence, how long "Always" stays granted, a relaunch by significant change, the keyboard on the Locate dialog.

## Not built / not verified
- Not built: marker clustering, stops (dwell), an access-log Excel, a silent-push wake, a Send Notification log table, FCM for Android. **Run `npm run pg:migrate -- --apply` on Render for any new migration before the push.** The retention job is in-process (`startLocationRetention`; it also deletes Email log rows older than a year and their messages after 30 days, `src/jobs/locationRetention.ts`) and needs an EventBridge schedule when the server moves off Render; Lambda needs RDS Proxy (or connection reuse) for ~200 phones posting every 30 s (the owner will do the RDS Proxy work later; memory *lambda-capacity-plan-later*).

## Where the rules live (never re-implement)
`src/utils/locationTracking.ts`, `locationRequests.ts`, `locationHealth.ts`, `pushSend.ts`, `teamScope.ts`, `trailSegments` / `quietReason` helpers; server `src/routes/locationTracking.ts`, `locationRequests.ts`, `pushSend.ts`, `src/db/locationPoints/`, `src/services/apns.ts`; screens `src/features/teamLocation/`, `src/features/notifications/`;
phone `mobile/src/` (`collector/core.ts`, `host/`, `location/`, `locate/`); web side of the Capacitor path `src/features/locationCollector/`. Tests: `locationTracking.test.ts`, `locationRequests.test.ts`, `teamLocation.test.tsx`, `notifications.test.tsx`, `mobile/src/collector/core.test.ts`, `answerRequests.test.ts`.
