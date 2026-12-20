# Turning MongoDB off on Render (runbook)

Written 2026-12-19. Read by whoever changes Render's environment (the owner).

**What this does:** sets `MONGO_URI` to `off` on the Render service `easystones`. The server then starts
Postgres-only (`startPostgresOnly()` in `server.ts`, rule `mongoWanted()` in `src/lambda/boot.ts`), the way the
Lambdas have run since 2026-12-06. Nothing is deleted: the Mongo data is untouched and putting the value back
restores the old behaviour.

**Why a full click-through on a copy of live data isn't required:** every area is on Postgres on Render
(`/api/health` `…On` fields), the Lambdas already serve every forwarded API route Postgres-only on live data,
and the server refuses to start if any area isn't on Postgres (a failed start is a failed deploy, so the old
instance keeps serving). What has **not** run Mongo-less on live is what only Render runs: its timers, Socket.IO
and presence, requests over 5 MB, the permits refresh, and Render serving a request itself when a Lambda is
unreachable. The code was exercised against an empty scratch database (boot, 110 GET routes, sign-in, writes,
Socket.IO, jobs), never against live data. The checks below cover those paths.

## Before you start
1. Pick a quiet time. Avoid 5:00 AM Pacific (the permit pull) and around 11:59 PM at any branch (the Daily
   Report auto-submit). Early evening is good.
2. Open `https://easystones.onrender.com/api/health`. `commit` should be `97a82e7` or later and
   `dbStatus` `connected`.
3. Copy the current `MONGO_URI` value into your password manager. Don't rely on Render's history.
4. Make sure no SPS import or other import is running (they resume after a restart, but don't interrupt one).

## The change
1. Render dashboard → service `easystones` → **Environment**.
2. Set `MONGO_URI` to exactly `off`. Don't delete the variable.
3. **Save.** Render redeploys by itself (about 3–5 minutes).
4. If the new deploy fails to start, the old instance keeps serving: go to **If anything is wrong**.

## Log checks
**Expected at start-up:**
- `🐘 MongoDB is off (no MONGO_URI): running on Postgres only`
- `ℹ️ MongoDB is not connected: no index sync`
- `🚀 Backend server running on port …`
- `🐘 On Postgres: customers, deliveries, …`
- `🕚 Daily report auto-submit running — 11:59 PM at each branch`

**Must not appear:**
- `Postgres-only start refused` — an area isn't on Postgres; the server stops, the old one keeps serving.
- `❌ Start-up fatal error`
- `Mongoose`, `MongooseError`, `before initial connection` — a stray Mongo call (with Mongo off it fails at once
  instead of waiting). That wording is the expected form, not one seen in testing: search `mongo` as a catch-all.
- `⚠️ No file store configured` — on Render `FILE_STORE` should be `s3`; it showed in the scratch run only
  because that had no keys.

After about 10 minutes search the logs for `error`, `❌`, `mongo`, `Unhandled Rejection`. Freight
reconciliation and hold expiry run at once on start-up, so an error from them shows early.

## Manual check (about 5 minutes)
- `/api/health`: `dbStatus: not used`, `dbPing: not used`, `postgresPing: success`.
- Sign in as a staff user; open today's Daily Report and the Delivery board.
- Open the Customers list and one customer profile; open the holds list.
- Upload one photo to a visit (goes to S3).
- Two browser tabs: change something in one, the other updates live (Socket.IO).
- Users & Roles → Users: the Online column shows people.

## The next day
- The 5:00 AM permit pull's logs show no errors, and hold expiry has run every 5 minutes.
- At least one branch's 11:59 PM Daily Report auto-submit completed with no errors.

## If anything is wrong
Set `MONGO_URI` back to the saved value and **Save**. The server reconnects to Mongo on the next start; nothing is
lost because Mongo was never touched. Keep the error text from the log.

## Not covered
- **The Lambdas are separate (corrected 2026-12-20):** the Lambda secret `easy-surfaces/prod/app` held a real `MONGO_URI` and the
  Lambdas were connected to Mongo (`/api/health` from a Lambda said `dbStatus: connected`). It was set to `off` on 2026-12-20 (secret
  change, then every module and the jobs function redeployed one by one; health now says `dbStatus: not used`). To undo: put the
  value back in the secret (the previous secret version still has it) and redeploy the Lambdas — a Lambda reads the secret only at a cold start.
- Mongo itself (Atlas) keeps running and keeps costing until it's closed on its own date; the user's plan is to
  turn it off after 2027-01-01. Deleting the Mongo models and `mongo.ts` files is a separate step
  (DB_MOVE_CHECKLIST.md, Mongo retirement).
