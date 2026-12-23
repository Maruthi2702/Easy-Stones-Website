# Retiring Render (checklist)

Written 2026-12-20. Read by whoever changes Render's settings (the owner) and by whoever finishes the code clean-up.

**Where things stand (checked 2026-12-20, not from notes):** `app.easystones.com` is CloudFront (site from S3) with `/api` going
straight to the Lambdas and `/ws` to the WebSocket API. Render (`easystones.onrender.com`, service `easystones`) still answers and
still does everything below that is **not yet moved**. `easystones.com` is the unrelated Next.js marketing site on Netlify and is
not part of this.

**Done so far (2026-12-20, checked against the live hosts, `git log` and AWS):**
- `main` is `a4e2a48d`; Render runs it. **The Lambdas run it too**: realtime, jobs and all 7 API modules were deployed from a clean
  checkout of that commit (`lambda-deploy.ts --all`, exit 0), and `app.easystones.com/api/health` answered `commit: a4e2a48` six
  times in a row. A second deploy of the same commit followed at 20:59 UTC (not mine; harmless).
- In that commit: the permits Refresh handed to the jobs function (`361e2feb`), the online list forwarded (no `!` left in
  `src/lambda/modules.ts`), the quiet relay and `lambda-secrets.ts --no-relay`, and the jobs function's cap 4 → 6 (`93018b5c`;
  the real limit is 6 since the CDK deploy, see 1a).
- `render.yaml`'s `FRONTEND_URL` is `app.easystones.com` (`5c9e483e`). The Lambda secret already had it.
- `app.easystones.com/privacy`, `/supplier` and `/.well-known/apple-app-site-association` answer 200.
- Signed out, `/api/user/me`, `/api/admin/users/presence`, `/api/permits/meta` and `/api/customers/dropdown` answer 401 from the
  Lambdas (not the 503 placeholder).
- **Update, evening of 2026-12-20 (checked against the live hosts and CloudWatch):** the owner set Render's `REALTIME_MODE` to
  `websocket` and removed both `!` entries from Render's `LAMBDA_ROUTES` (`!/api/permits/refresh`, `!/api/admin/users/presence`).
  Through `easystones.onrender.com`, signed out, both routes now reach the Lambdas (a request line in the auth / permits module log);
  before the edit neither did. The Permits Refresh and the online list were then tried signed in (see 1c and 1e). All nine Lambda
  functions were redeployed from a clean checkout of **`5633be2`** (the commit Render runs; `lambda:verify` first, `--all`, aliases
  auth 72, sales 70, ops 68, heavy 70, public 68, files 69, permits 71, no leftover weights, errors / throttles 0, API Gateway 5xx
  0). Both hosts answer `commit: 5633be2`. Nothing in `LAMBDA_ROUTES` stays on Render any more.

**The rule for the whole list:** each step is reversible until step 6. Do them in order, one per quiet window, and don't start the
next until the checks of the one before pass. Steps marked **(owner)** are changes in Render, GoDaddy, Google, Apple or AWS
consoles that only the owner can make. Steps marked **(code)** are commits.

---

## 0. Gate: is anyone still using Render?

Nothing below may start until this is answered. Render's logs are not readable from here; the owner reads them.

- [ ] **(owner)** Render → `easystones` → Logs / Metrics: over at least **7 days**, what still arrives at Render
      (`/sales`, `/api/...`, `/socket.io`, `/ws`-less sockets, `/privacy`, `/supplier`, `/checkin`)? Note the busiest paths and the
      hours. Anything on `/api` is staff on an old tab, an old iOS build, or a link someone saved.
- [ ] **(owner)** iOS builds: **build 24** (the first that shows `app.easystones.com`) is submitted, approved and installed by
      every tracked / app-using person. App Store Connect → TestFlight / Builds → who is still on 23 or older? Builds 23 and
      older load `https://easystones.onrender.com` inside the app; they break the day Render stops answering. Either everyone
      updates, or the old host stays up as a redirect (step 5).
- [ ] Decide: **hard stop** (older builds break) or **redirect host** (step 5). Write the answer here: ______

## 1. Move what only Render does

### 1a. Timers still on Render

**State checked 2026-12-20 (EventBridge, CloudWatch):** every schedule is **already ENABLED on AWS** — all 13 (`easy-surfaces-prod-<job>`:
the six below, plus `daily-report-auto-submit`, `follow-up-push`, `missing-receipt-reminders`, `visit-due-reminders`, `realtime-tick`,
`permits-tick`, `permit-checks`; aws-infra `prod.yaml` `enabledSchedules` and `test/lambda-app.test.ts` say the same), so **no aws-infra change
or CDK deploy is left for any timer**. The jobs Lambda's log shows each one answering (`follow-up-push ok: pushed 0` every 15 min,
`daily-report-auto-submit: nothing due`, `missing-receipt-reminders: switch is off`, `visit-due-reminders` all zeros, `realtime-tick`,
`permits-tick: none due`). They run from two places until Render's switch is set, which each job's own claim makes safe (a
`visit_reminder_stamps` row before a push or email; the Daily Report claims each day atomically; a permit pull is skipped while another is open).
**What is left per job is only the Render side: its name in `RENDER_JOBS_OFF`** (`src/jobs/renderJobs.ts`; a name that isn't a job is
warned about and ignored). **Not known:** what Render's `RENDER_JOBS_OFF` holds now (a Render setting, not readable from here). Check it
first; after each change check the jobs Lambda still logs the job (`job_leases.last_note` or CloudWatch), because **a job off on Render
with its schedule paused is run by nobody**.

Already on AWS only (`RENDER_JOBS_OFF`): `hold-expiry`, `freight-catch-up`, `location-retention`, `sps-import-sweep`,
`customer-geocoding`, `receipt-audit-zips` (per the 2026-12-19 move) and now `follow-up-push`, `missing-receipt-reminders`, `realtime-tick` and `daily-report-auto-submit` (the owner's word, 2026-12-21: all 10 names are in the setting; it wasn't re-read from here), and `visit-due-reminders` (the owner's word, 2026-12-22, see below). Still to switch off **on Render**: the two permits jobs:

- [x] `daily-report-auto-submit` (11:59 PM at each branch). **Owner's word, 2026-12-21 (relayed by another session; not verified: Render's setting can't be read from here).** Added to `RENDER_JOBS_OFF` (the list is said to hold all 10 jobs now; Render redeployed). Seen on AWS: the jobs Lambda ran it at 06:51:59 and 06:52:59 UTC, `ok: nothing due`. **Not seen:** a real 11:59 PM auto-submit from AWS (the first one, at each branch's night, is the test; check the Daily Report log for the day), and whether Render's timer is off.
- [x] `follow-up-push` (safe from two places: `visit_reminder_stamps`; running on AWS every 15 min). **Owner added it to Render's
      `RENDER_JOBS_OFF` 2026-12-20 (evening, on the owner's word; the saved value can't be read from here).** Checked afterwards: Render
      redeployed and answers `ok` on `7e5e272`; the jobs Lambda ran it at 01:55:22 and 02:10:22 UTC (`ok: pushed 0`), no error, no gap
      across Render's redeploy; the schedule is still ENABLED, `rate(15 minutes)`. **Not seen:** Render's start-up log (so that its timer
      really is off), or a real push from AWS: every run so far pushed 0. First morning with due follow-ups, `pushed N` in the jobs log is
      the test; if Render's log still shows a follow-up-push timer line, the name didn't take.
- [x] `missing-receipt-reminders` (its switch is **off**: nothing sends; moving it changes nothing visible). **Owner's word, 2026-12-21 (relayed by another session; not verified: Render's setting can't be read from here).** Seen on AWS: hourly at :44:51, last `ok: switch is off` at 06:44:51 UTC, no gap.
- [x] `visit-due-reminders` (**no reminder email or push is sent until the owner says**: keep that true after the move). **Owner's word, 2026-12-22: the name is in Render's `RENDER_JOBS_OFF` (not verified: Render's setting can't be read from here).**
      Why it was moved: the Monday 2026-12-21 "147 customers to visit this week" email (8:42 AM Pacific, before the Email log existed) most likely came from
      Render's copy — SES counted 3 sends in the 16:00 UTC hour, the jobs Lambda logged no send, and its 16:44 run found every rep already claimed
      (`reps 0`); the claim in `visit_reminder_stamps` is what makes two copies safe, so nothing was sent twice. Seen on AWS since: hourly at :44:59, in
      the window 16:44–20:44 UTC on Tuesday 12/22 `branches 1, reps 0, emails 0` — expected, reps are only reminded on the branch's reminder days
      (`reminderToday`). **Not seen:** a reminder from AWS. The test is the next reminder day (probably Monday 12/28), after the 16:44 UTC run: the
      reminders show in Admin → Email Log with `AWS · jobs` as the sender and none with `Render`; a `Render` row means the name didn't take.
- [x] `realtime-tick`: needs `REALTIME_MODE=websocket` on Render (the Lambda secret already has it) — see 1c. **Owner's word, 2026-12-21 (relayed by another session; not verified: Render's setting can't be read from here).** Seen on AWS: every minute, `ok: 1 online`, last 06:53:06 UTC.
- [ ] `permits-tick` + `permit-checks`: the AWS schedules are enabled, but the move was **tried 2026-12-19 and rolled back** (Seattle's
      portal blocked Lambda). Seattle is **not** a reason to keep Render: its portal blocks every script, Render included, since 2026-12-19,
      so both save Seattle without the license (`detailsOptional`, the builder name kept since 2026-12-21). The log says `none due`, which proves nothing about the
      sources. Test **every** source from Lambda before setting Render's switch, in a window that is not 5:00 AM Pacific.
      Until this is done, **do not retire Render**: nobody else pulls permits.
- For each: add the name to Render's `RENDER_JOBS_OFF`, then watch the jobs Lambda log for its next run.
- [ ] When every job in `JOB_SPECS` that has a schedule is off on Render: Render's log shows no timer lines at start-up.
- [x] **Jobs function cap 4 → 6** (2026-12-20): `93018b5c` set `WORKER_CONCURRENCY`; aws-infra has the generated file
      (`2430d96`, `--check` says up to date) and `npx cdk deploy easy-surfaces-prod-api -c env=prod` ran (the diff was that one
      change, 4 → 6; `get-function-concurrency` on `easy-surfaces-prod-jobs` now says 6). Every module's `live` alias is on a real
      version (auth 69, sales 67, ops 65, heavy 67, public 65, files 66, permits 68; jobs and realtime have no alias), so no
      redeploy was needed, and signed out `/api/health` is 200 and `/api/user/me` is 401. **Six at once:** a live Refresh (30 sources, see
      1e) ran with 0 errors and 0 throttles in that window.

### 1b. Start-up seeds and migrations

Render runs `runStartupSeeds()` at every start (`server.ts` ~line 709); the Lambda equivalent is the on-demand job
`startup-seeds` (`node scripts/lambda-seeds.ts [--migrations apply]`, schedule `null`). Once Render is gone **nothing runs them
by itself**.

- [x] The script exists and is complete (`scripts/lambda-seeds.ts`: `check` by default, `--migrations apply` runs pending
      migrations, safe to repeat, exit 1 on failure; its header says to run it after every deploy that adds a migration or a
      permission grant). CLAUDE.md "Deploying server code" has it as **step 2b** (2026-12-20). Still to do once Render is gone: replace
      every "run `npm run pg:migrate -- --apply` on Render" in CLAUDE.md / the rules docs with `lambda-seeds.ts --migrations apply`
      (AWS credentials work from this Mac: `aws sts get-caller-identity` answers for account 533848567248).
- [x] Run it once now (2026-12-20, `LAMBDA_ENV=prod`, default mode): `OK: migrations up to date; seeds: 0 changes (194 ms)`. **Not compared line by line**
      with Render's start-up notes (Render's logs weren't read), and the run's own CloudWatch lines weren't seen. Still open: comparing with what Render's start-up answers (roles, `NEW_PERMISSION_GRANTS`, type lists,
      colours). A seed that fills an empty table (type lists, voice words) will not refill an emptied one — that is the same as
      today.

### 1c. Live updates (Socket.IO)

- [x] **(owner)** Render `REALTIME_MODE=websocket` (the Lambda secret already has it; `lambda-secrets.ts` rewrites the secret from
      Render's env and would put the old value back). **Set 2026-12-20 on the owner's word; the value itself can't be read from
      here** (health doesn't show it). Render redeployed afterwards and is healthy.
- [x] Users & Roles → Online shows people: the owner opened it signed in on `app.easystones.com` and saw themselves online; the auth
      Lambda logged `GET /api/admin/users/presence` 200 (198 ms, cold), 0 errors / throttles on the auth and realtime functions.
      **Not checked:** "Last seen" moving, and a second person / a phone showing.
- [x] Two tabs on `app.easystones.com`: change something in one, the other updates. **Owner's word, 2026-12-21 (relayed by another session; not verified: Render's setting can't be read from here).** Not seen by me; which screen and which change aren't recorded.
- [ ] Old tabs / kiosks still on `easystones.onrender.com` use Socket.IO: they stop updating when Render goes (gate 0).

### 1d. Big uploads (over 5 MB)

Render accepted them; Lambda can't. `STAGED_UPLOADS=on` sends them browser → S3 instead (code and bucket are live; **never tried
by a signed-in browser**).

- [x] **(owner)** Render `STAGED_UPLOADS=on` (it is in the Lambda secret). **Owner's word, 2026-12-21 (relayed by another session; not verified: Render's setting can't be read from here).** The upload checks below are still open: nothing says a big file went through.
- [ ] Upload a real 20 MB file from `app.easystones.com` (Team Files, a visit photo, a receipt PDF) and a 150 MB Team Files file.
      S3's CORS list already includes `app.easystones.com`.

### 1e. `/api/permits/refresh`

**Decided 2026-12-20 (owner): forward it.** Code is on `main` (`361e2feb`): Refresh hands each source to the jobs function
(`src/permits/syncOnLambda.ts`, `permitHandOff` in `server.ts` needs `BACKGROUND_JOBS_FUNCTION`), `modules.ts` no longer excludes
the route. Steps after that:

- [x] **Lambdas deployed 2026-12-20** from a clean checkout of `a4e2a48d` (`npm run lambda:verify` first: 418 tests, typecheck clean;
      then `LAMBDA_ENV=prod node scripts/lambda-deploy.ts --all`). `/api/health` `commit` on a Lambda is `a4e2a48`. The **permits**
      module has `BACKGROUND_JOBS_FUNCTION=easy-surfaces-prod-jobs` and its role holds `lambda:InvokeFunction` on it (read-only check).
- [x] **(owner)** Render's `LAMBDA_ROUTES`: `!/api/permits/refresh` removed (2026-12-20, second try: the first save still held it —
      read the pasted value, not the screen). Signed out, `POST /api/permits/refresh` through Render reaches the permits Lambda.
- [x] **Online list (`/api/admin/users/presence`): code done, on `main` and deployed 2026-12-20** — the `!` entry is gone from `WAVES`
      (`src/lambda/modules.ts`, test in `modules.test.ts`); the WebSocket function already writes `lastSeenAt`
      (`touchLastSeen` in `src/realtime/handlers.ts`: on hello, on activity after 5 min, on the last tab closing).
- [x] **(owner)** `!/api/admin/users/presence` removed from Render's `LAMBDA_ROUTES` (2026-12-20, second try, same as above); Users & Roles
      → Online then showed the owner online, answered by the auth Lambda. Still to see: "Last seen" moving.
      Original analysis, kept for the record: it was the other route Render kept. Read from `server.ts`
      (`onlineNow`, ~line 528): on a Lambda Socket.IO's own list is empty and, with `REALTIME_MODE=websocket`, the route merges in
      the tabs kept in Postgres (`lambdaRuntime.signedInConnections`), so it should work from a Lambda — **never run there**. To
      do: **(code)** drop `'!/api/admin/users/presence'` from `WAVES` in `src/lambda/modules.ts` (+ its test and the comment), deploy
      the Lambdas, **(owner)** remove it from Render's `LAMBDA_ROUTES`, then check Users & Roles → Online shows the right people
      and that "last seen" still updates (`savePresenceLastSeen` is in the Socket.IO path: confirm the WebSocket function writes
      `lastSeenAt` too — read before trusting). ______
- [x] Refresh pressed by the owner on `app.easystones.com` (2026-12-20 ~00:04 UTC): the permits Lambda answered `POST /api/permits/refresh`
      **202 in 0.8 s**; the jobs function ran **30** `permit-source` jobs, all `ok` within about 3 minutes (added 0, updated 6); 0
      errors / throttles on the jobs and permits functions (the cap is 6: that is the fan-out the cap was raised for). Seattle's
      license pages answered 403 and were saved without them, as planned. Manual Refresh does not run the county checks (8 AM job does).
      **Not seen:** what the button showed on screen. A press on the old Render address is the same route now (not pressed).

### 1f. Anything else Render serves itself

- [ ] Render's own `/api` handling when a Lambda is unreachable (the forwarder falls back, per MONGO_OFF_RUNBOOK): after Render is
      gone that fallback is gone — an unreachable Lambda is just an error. Confirm the Lambda alarms (CloudWatch errors /
      throttles per `easy-surfaces-prod-api-<module>`, API Gateway 5xx on `qqfepwjewe`) page someone.

## 2. Every address that still names Render

Search again before ticking (`grep -rn "onrender.com"` outside `node_modules`); the list below is what was found 2026-12-20.

- [x] **(owner)** Render's own `FRONTEND_URL` → `https://app.easystones.com`. **Owner's word, 2026-12-21 (relayed by another session; not verified: Render's setting can't be read from here).** The caution below still applies: whether the value was read from Render's Environment page rather than assumed from `render.yaml` isn't recorded. The Lambda secret is already set, and
      `render.yaml` now says it (`5c9e483e`, **done**), but `render.yaml`'s `value` only applies if the service is managed by the
      Blueprint: open Render → Environment and **read the actual value** (the next `lambda-secrets.ts` rewrite copies Render's
      value over the secret).
- [ ] **Links already sent.** Invite and temporary-password links (7 days), supplier invites (7 days), card-receipt and
      check-in emails, Selection Sheet emails and anything else with `https://easystones.onrender.com/...` in it. They keep
      working only while Render answers. Check what mail in the last 30 days contained a Render link; decide whether the
      redirect host (step 5) covers them.
- [ ] **Printed / posted QR codes and NFC tags for the self check-in** (`?location=<Branch>`): do any encode
      `easystones.onrender.com/checkin?...`? If yes, reprint (or keep the redirect host) before shutdown. The QR modal makes
      new ones from the page's own address, so a code made while signed in at `app.easystones.com` is already right.
- [ ] **Saved bookmarks, installed home-screen sites (PWA), kiosk tablets.** They keep their sign-in per address: staff sign in
      again on the new host, kiosks need their page re-opened at `app.easystones.com/checkin?location=...`.
- [ ] **App Store privacy URL.** `docs/IOS_APP_STORE.md` says to keep `https://easystones.onrender.com/privacy` up while the app
      is in review. **(owner)** Change the Privacy Policy URL in App Store Connect to `https://app.easystones.com/privacy`
      (and any Support URL), then check the page opens there (**it does: `app.easystones.com/privacy` answers 200, checked 2026-12-20**; the owner step of
      changing the URL in App Store Connect is still open). Google Play's listing the same, if one exists.
- [ ] **Google sign-in for calendars** (`GOOGLE_CLIENT_ID`, `src/routes/schedule.ts`): **(owner)** in Google Cloud Console →
      Credentials, the OAuth client's authorised redirect URIs and JavaScript origins must list `app.easystones.com`; check
      whether it still lists only Render's.
- [ ] **Google Maps key** HTTP-referrer list contains `https://app.easystones.com/*` (Route Planner map loads, Locate works,
      Add customer address autocomplete). Keep Render's entry until step 6.
- [ ] **Anything outside this repo** that calls the API on Render's address: SPS or other import jobs, Zapier / scripts,
      the Netlify marketing site's forms, monitoring pings (e.g. an uptime check on `/api/health`), the `keepAlive` ping.
- [ ] `mobile/app.json` lists `applinks:app.easystones.com` and `applinks:easystones.onrender.com`. Keep both until step 6; the
      Render one comes out in the first build after it (needs an app build; a link tapped from an old email then opens the
      browser, not the app).
- [ ] The old Capacitor shell still points at Render: `capacitor.config.ts`, `android/.../capacitor.config.json`,
      `ios/App/App/App.entitlements`, `ios/App/App/AppRelease.entitlements` and `ios/App/App/NativeLogin/SignInService.swift`
      (`https://easystones.onrender.com`). `mobile/` replaced it; Android has never run on a real phone. **(code)** Change or
      delete them in the clean-up (step 7). `mobile/README.md` line 23 only shows an example preview address.

## 3. Server settings that must not break

- [ ] `originGuard` / CORS `allowedOrigins` (`server.ts` ~816): they are built from `FRONTEND_URL` + the named origins. After step
      2 the allowed list holds `app.easystones.com`; confirm a write from the new host (any save) succeeds and a write from
      `https://easystones.onrender.com.evil.example` is still refused (tests exist in `originGuard.test.ts`).
- [ ] Lambda secret `easy-surfaces/prod/app`: after Render is gone, **the secret is the only copy of the production settings**.
      `scripts/lambda-secrets.ts` already reads a file (`--from <env file>`, not Render), so paste Render's whole environment into one
      before deleting Render (Render → Environment → export) and keep it in the password manager. **But it also requires
      `--relay-url https://<render host>/api/internal/relay` and always writes `RELAY_URL`** (`planSecret`): after Render that
      argument has no valid value. **(code)** Make `--relay-url` optional and drop `RELAY_URL` from the secret in the same change
      that removes the relay (step 7), or each secret rewrite after retirement fails. **Done 2026-12-20 (on `main`, tested):
      `--no-relay`, see 3b; the checklist item is the owner's export of Render's environment.**
      That includes keys only Render has: `CLOUDINARY_*`, `AWS_*` access keys (Lambda uses its role), `SMTP_*`, `GOOGLE_*`,
      `VITE_*` build keys (now in your local `.env` for `npm run site:release`).
- [ ] `FORWARD_SECRET` / `RELAY_SECRET`: only for Render → API Gateway. After Render is gone the API's own check keeps
      working through CloudFront's origin secret. Confirm a direct call to the API Gateway address without it still answers 403.
- [ ] MongoDB: `MONGO_URI=off` is set on Render and in the Lambda secret since 2026-12-20. **Atlas can close after 2027-01-01**
      (a separate decision; the Mongo models and `mongo.ts` files are still in the code).

### 3b. The Lambda → Render relay (not on the first list)

`src/lambda/relay.ts` sends every Socket.IO `emit` **and every cache bust** from a Lambda to Render's
`POST /api/internal/relay` (5-second timeout per send, before the function returns). WebSocket mode replaces the live updates; it
**does not obviously replace the cache busts** for Render's in-memory caches (the customer dropdown's 10-minute cache incident is
in CLAUDE.md).

- [x] **Read 2026-12-20:** the relay's busts (`customers`, `users`, `products`) only empty **Render's** memory. On Lambda the
      same caches are versioned in Postgres (`lambdaCache`, `src/services/versionedCache.ts`; the memory cache is skipped when
      `IS_LAMBDA`), and each write bumps the version itself. So once Render serves none of those routes, nothing is lost by dropping
      the relay.
- [ ] During the step 4 suspension watch for slow requests: with Render down every emit / bust still tries the relay and waits for
      its answer or the 5-second timeout. If saves become 5 s slower, blank `RELAY_URL` in the Lambda secret (+ redeploy: a
      Lambda reads it at a cold start) before judging the dry run. That is the reason to fix this **before** suspending, not after.
- [x] **(code, on `main` and deployed 2026-12-20)** `src/lambda/relay.ts`: with neither `RELAY_URL` nor `RELAY_SECRET` **and** `REALTIME_MODE=websocket` the
      relay drops its queue quietly (a half-set pair, or any Socket.IO mode, still warns once). Tests in `relay.test.ts`.
- [x] **(code, on `main` 2026-12-20; a script, nothing to deploy)** `scripts/lambda-secrets.ts --no-relay` writes the secret without `RELAY_URL` / `RELAY_SECRET` (it
      warns unless the file says `REALTIME_MODE=websocket`); one of `--relay-url` / `--no-relay` is required, never both.
- [ ] **(owner, when ready)** To take Render out of the save path **before** suspending it: put Render's env in a file with
      `REALTIME_MODE=websocket`, run `node scripts/lambda-secrets.ts --from <file> --no-relay --env prod --dry-run`, then for real,
      then redeploy the Lambdas (a Lambda reads the secret at a cold start). **Not needed while Render still runs the sockets**: this
      would stop Render's old tabs from getting live updates.

## 4. Dry run: make Render do nothing, without deleting it

Do this only after steps 1–3 are ticked. It is the real test that nothing still depends on Render.

- [ ] **(owner)** Render → `easystones` → **Suspend service** (not Delete). Nothing is lost; **Resume** restores it in
      minutes. Do it early evening, not near 5:00 AM Pacific or 11:59 PM at any branch.
- [ ] Immediately: sign in at `app.easystones.com`, open the Dashboard, today's Daily Report, the Delivery board, Customers, a
      customer profile; upload one photo to a visit; change something with a second tab open (live update); Locate / Route
      Planner map; send a Selection Sheet email to yourself; open `/checkin?location=<Branch>` as a kiosk would.
- [ ] iPhone on build 24: open the app, Team Location shows the tracked person's latest point, a push arrives (Admin → Send
      Notification to yourself), a universal link from an email opens the app.
- [ ] Next morning: the 5:00 AM permit pull ran (if moved), hold expiry has run every 5 minutes, freight and geocoding ran
      (`job_leases.last_note`), and last night's Daily Reports were submitted at 11:59 PM. CloudWatch: 0 errors, no throttles.
- [ ] **If anything is wrong:** Resume the Render service; fix; try again. Nothing was changed by suspending it.

## 5. If older builds or old links must keep working: a redirect host

Only if gate 0 says people still arrive at Render. A suspended service shows Render's error page, not a redirect.

- [ ] Option A: keep Render running on its smallest plan with `FRONTEND_URL` on the new host and a redirect of every `GET` to
      `https://app.easystones.com<same path>` (the app's old builds still can't follow it: a WebView builds on one host).
      **The switch exists (code, 2026-12-21, `src/server/renderRedirect.ts`, tested): `RENDER_REDIRECT_TO=https://app.easystones.com`
      on Render; unset = Render as before.** On: `GET` / `HEAD` answer 301 to the same path and query (not cached, so unsetting it
      undoes it at once), every other method 410 with the new address (a write is never resent), and only `/api/health` and
      Apple's app-link file still answer from Render. **(owner) Turn it on only after step 4's dry run passed and Render was
      resumed**, with `lambda-secrets.ts --no-relay` done (3b; the relay's posts get 410 otherwise) and the timers off (1a): with
      it on Render serves nothing itself. Check: `curl -sI https://easystones.onrender.com/sales` → 301 to the new host, and
      `/api/health` → 200.
- [ ] Option B: point an address you control (e.g. a CNAME `go.easystones.com`) at the CloudFront distribution and give it a
      redirect function. Cheaper, no server; needs a certificate (us-east-1 by hand, same as `app`) and a CDK change.
- [ ] Decide how long (e.g. until 90 days after build 24 shipped, or until Render's logs show nothing for 30 days).

## 6. Cut the cord (irreversible parts)

Only after the dry run (step 4) has run **at least a week** without anyone having to Resume.

- [ ] Final export of Render's environment, saved outside Render (step 3).
- [ ] **(owner)** Delete the Render service (or keep it suspended; suspended services may still bill — check the plan).
- [ ] **(owner)** Remove Render's entries from: Google Maps referrer list, Google OAuth client, S3 staged-upload CORS origins
      (`files.stagedUploads.origins`, aws-infra), the Lambda secret's `FORWARD_SECRET` / `RELAY_SECRET` and the API Gateway
      route that only Render used.
- [ ] **(owner)** Turn off Render's billing and its auto-deploy hook from GitHub (a push to `main` should deploy nothing on
      Render; the Lambdas and the site have their own deploy commands).
- [ ] Update `memory`: "Render retired on <date>".

## 7. Code clean-up (one commit per item, tests green)

Nothing here runs before step 6; each is a deletion that needs `grep -rn` of every user first (CLAUDE.md, RULES_INDEX.md).

- [ ] The forwarder: `LAMBDA_ROUTES`, `forwardSpec`, the forward / relay secrets and Render's fallback path (`server.ts` ~891–902,
      `src/lambda/modules.ts`, `scripts/lambda-secrets.ts`).
- [ ] Socket.IO and presence in `server.ts` (`REALTIME_MODE=websocket` becomes the only mode), the `keepAlive` timer, the
      Render-only server timers once their jobs are the only copy (`SERVER_TIMERS`, `RENDER_JOBS_OFF`, `renderJobs.ts`).
- [ ] The boot path that only Render uses (`startServer`, `startPostgresOnly`, `mongoWanted`) — **keep what the Lambda
      handler shares**.
- [ ] `render.yaml` (its `FRONTEND_URL` is already `app.easystones.com`; the file itself goes), `capacitor.config.ts`, the
      `android/` and `ios/` Capacitor files listed in step 2, `applinks:easystones.onrender.com`,
      `RENDER_EXTERNAL_URL` fallbacks (`siteBase` helpers in `src/routes/*.ts`), `docs/IOS_APP_STORE.md` and
      `docs/MONGO_OFF_RUNBOOK.md` wording.
- [ ] CLAUDE.md "Deploying server code: Render AND the Lambdas" and "Render start command" memory: rewrite for Lambda-only
      deploys, with `lambda-seeds.ts` in the steps.
- [ ] `MIGRATION_NOTES.md` / `DB_MOVE_CHECKLIST.md`: tick "Render retired".

---

## Not verified (as of the evening of 2026-12-20, after the Lambda deploy of 5633be2)

- Render's traffic, the build of each phone, and whether any QR code or email in circulation names Render's address.
- Every signed-in screen on `app.easystones.com` (the owner reported the site "working"; maps, uploads and the Online list were
  not itemised).
- Big uploads from a signed-in browser; a real Android phone; the permits pull from Lambda for every source.
- What the Refresh button looked like on screen (the logs show a 202 and 30 good runs), and the online list for anyone but the owner
  (their own entry showed; "Last seen" and a phone were not looked at).
- What Render's dashboard really holds for `RENDER_JOBS_OFF` and `FRONTEND_URL` (the owner was given the values; no confirmation was
  seen) and that `REALTIME_MODE` there is `websocket` (the owner's word; not readable).
- Live updates between two signed-in tabs on `app.easystones.com` (not tried), and Easy (voice) or a Team Files PDF upload after the
  5633be2 deploy.
- The quiet relay and `--no-relay`: unit-tested only; `--no-relay` has not been run against the real secret.
- Coverage of the changed files (≥ 90 % rule): not measured, the coverage provider produced no report.
- That Render's dashboard value of `FRONTEND_URL` matches `render.yaml`.
- `lastSeenAt` from the WebSocket function, and what the relay's cache busts do for Render.
- That `scripts/lambda-seeds.ts` produces the same result as Render's start-up on live data.
