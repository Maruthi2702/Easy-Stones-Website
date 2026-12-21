# The server on Lambda (phase 2a, 2026-11-08)

Owner's order (2026-11-08): the server moves to **AWS Lambda first, still on MongoDB**;
Render keeps the site and the Render link and **forwards `/api/...` to API Gateway**.
Postgres comes after, area by area. No EC2 of any kind. Lambdas run **outside the VPC**
while they only talk to MongoDB Atlas, Gmail and Google (no NAT).

```
browser ──► Render (server.ts) ──┬─ /api/<moved module>/… ──► API Gateway (HTTP API) ──► Lambda easy-surfaces-<env>-api-<module>
                                 │                                                          │  same Express app, RUNTIME=lambda
                                 ├─ everything else: served on Render as today              │
                                 └─ POST /api/internal/relay ◄── socket emits, cache busts ─┘
```

Render keeps: the site, Socket.IO (every live update and presence), the timers
(auto-submit, hold expiry, freight, permit pulls, SPS resume, keep-alive), the start-up
seeds/migrations, and every route not on the forward list. A module moves by adding its
prefix to `LAMBDA_ROUTES` on Render; taking it off moves it back. Nothing else changes.

## Contract between the parts

### Render → Lambda (the forwarder, `src/server/lambdaForward.ts`)

Render env: `LAMBDA_API_URL` (API Gateway base URL, no trailing slash), `LAMBDA_ROUTES`,
`FORWARD_SECRET`. Unset `LAMBDA_API_URL` or empty `LAMBDA_ROUTES` = forward nothing.

- `LAMBDA_ROUTES` is a comma list of path prefixes; a `!` entry excludes:
  `/api/permits`. A prefix matches the path itself or the path
  followed by `/` (so `/api/permits` never matches `/api/permitsx`). Exclusions win.
  Matching is on the path only (no query string), case-sensitive, after decoding nothing.
- Mounted in server.ts **before** `compression`, `express.json` and `cookieParser`, so the
  request body is streamed untouched. The `/api` rate limiter still applies (it's passed
  in and run first).
- A request whose `content-length` is over **5 MB**, or chunked with no length, is **not
  forwarded** — Render serves it itself (Lambda's request limit is 6 MB).
- Sends: method, path + query exactly as received, every header except hop-by-hop
  (`connection`, `keep-alive`, `transfer-encoding`, `upgrade`, `proxy-*`, `te`,
  `trailer`) and `host`, plus:
  - `x-forward-secret: <FORWARD_SECRET>`
  - `x-forwarded-for`: the incoming value with Render's view of the client (`req.ip`'s
    source, the socket address) appended — so Lambda's `req.ip` equals Render's `req.ip`
  - `x-forwarded-host`: the original `host`; `x-forwarded-proto`: `https` / `http` as Render saw it
  - `x-request-id`: incoming one or a new uuid
- Streams the answer back: status, every header (several `set-cookie` kept separate),
  body. Timeout 30 s (API Gateway's own limit is 30 s).
- Network failure / timeout before any answer: **GET/HEAD fall back to Render** (served
  locally, logged once a minute at most); any other method answers **502**
  `{ error: 'The server is busy — please try again.' }` (never re-sent: a write could
  land twice).
- **A busy refusal** (2026-12-07): a function at its reserved concurrency is refused by API
  Gateway at once with its own plain answer (`apigw-requestid` header, status 429 / 500 / 502 /
  503, body exactly `{"message":"Internal Server Error"}`, `Too Many Requests`,
  `Service Unavailable` or `Bad Gateway`). A **GET/HEAD** that gets one is sent again after 250 ms,
  then 700 ms (`BUSY_RETRY_DELAYS_MS`; only if the refusal came within 3 s, so a crash or a
  timeout isn't repeated), and is then **served on Render**, logged like the unreachable case.
  The app's own 5xx (no gateway header, or any other body) goes through as it is, and a write is
  never sent again. Why: the Dashboard opening fires a dozen calls at once into `sales`
  (12 reserved runs, no warm instance) and the 4 refused ones showed as "Couldn't load resources".

### Lambda → Render (the relay, `POST /api/internal/relay`, `src/server/socketRelay.ts`)

Lambda env: `RELAY_URL` (`https://<render host>/api/internal/relay`), `RELAY_SECRET`. **Both absent with `REALTIME_MODE=websocket`
= relay off** (2026-12-20, for when Render is retired): the queue is dropped without a warning; any other half-set or Socket.IO
mode still warns once per instance. Write that secret with `scripts/lambda-secrets.ts --no-relay`.
The online list (`GET /api/admin/users/presence`) is forwarded like the rest of `/api/admin/users`: a Lambda reads the WebSocket
API's tabs from Postgres (`onlineNow`, server.ts); the WebSocket function writes `lastSeenAt` itself (`touchLastSeen`).
Render env: `RELAY_SECRET`. Unset secret on Render = the route answers 404.

- Header `x-relay-secret: <RELAY_SECRET>` (compared with `timingSafeEqual`), else 403.
- Body JSON (≤ 1 MB):
  ```json
  { "from": "lambda:permits",
    "messages": [
      { "type": "emit", "rooms": [], "event": "customer_update", "args": [{ "kind": "visit" }] },
      { "type": "emit", "rooms": ["location:Seattle"], "event": "delivery_update", "args": [] },
      { "type": "bust", "caches": ["customers", "users", "products"] }
    ] }
  ```
  `rooms: []` = `io.emit` (everyone); otherwise `io.to(rooms).emit`. Answers 204.
  Unknown message types / caches are ignored (logged), a malformed body is 400.
- Mounted **before** the `/api` rate limiter and auth. Never forwarded.

### The Lambda (`src/lambda/handler.ts`, `RUNTIME=lambda`)

Lambda env: `RUNTIME=lambda`, `MODULE`, `APP_SECRET_ARN` (Secrets Manager secret, a JSON
object of the app's env: `MONGO_URI`, `JWT_SECRET`, mail / Google / file-store keys …,
plus `FORWARD_SECRET`, `RELAY_SECRET`, `RELAY_URL`), merged into `process.env` at cold
start before the app is imported.

- The same Express app as Render. In Lambda mode server.ts connects to MongoDB and
  nothing else: no `listen`, no Socket.IO server, no timers, no start-up seeds or
  migrations, no keep-alive. `app.get('io')` is the relay (`emit`, `to(room|rooms)`,
  `in`, chained `to().to()`), which queues messages; the handler **awaits the flush
  before returning** (a frozen Lambda would drop them).
- **Warmed in the init phase** (2026-12-07). `handler.ts` starts the whole cold start when the file loads
  (`handler.warm()`: secret → `server.ts` → `databaseReady()`, whose `select 1` makes the pool's first
  TLS + IAM-token connection), with a top-level `await` so the init phase stays
  open until it is done — that is what lets provisioned concurrency hold a warm instance (before, all of it
  ran inside the first request, so a provisioned instance was still cold). Only when `RUNTIME=lambda`.
  The wait is capped at `INIT_BUDGET_MS` (8 s; Lambda throws an init over 10 s away and repeats it in the
  request); it never rejects, a failed part is retried by the request, and a request arriving mid warm-up
  shares the same promises. Tests: the last block of `handler.test.ts`.
- **A smaller cold start** (2026-12-21). CloudWatch showed about 3,300 cold starts a week at 4.4 s (p95 5.5 s) for every
  API module, against 0.5 s for the realtime function. A local build (`scripts/lambda-coldstart.ts`, same flags as the
  functions) put the load at 1.16 s, 11.8 MB, ~400 MB of memory; after these two changes it is 0.46 s, 7.4 MB, ~150 MB:
  - **Source maps are not named in the bundle** (`SOURCE_MAPS` in `scripts/lambda-deploy.ts`). The functions run with
    `--enable-source-maps`, and a bundle that names its 33 MB map made Node read and decode all of it while loading:
    about 40% of the load and 200 MB of memory, on every cold start. The maps are still written to the build folder (not
    zipped); stack traces in CloudWatch point into `index.mjs` / `lazy/*.cjs` with names kept, and
    `node scripts/lambda-stack.ts` (paste the trace in) reads them back to source lines with a build of the same commit.
  - **Six big packages load on first use**: xlsx, pdf-lib, the Anthropic SDK, nodemailer, Cloudinary and Socket.IO
    (`scripts/lambdaLazy.ts` builds each to `lazy/<name>.cjs`; `src/lambda/lazyPackage.ts` stands in for its exports in
    the bundle, so no app import changed). For that, nothing may call into them while the server loads: the Anthropic
    clients, Cloudinary's `config()` and the PDF colours (`src/utils/pdfColour.ts`) are now made on first use.
    `lambda-bundle.test.ts` starts the API bundle as a Lambda would and fails if any of the six is loaded during the start.
    A package joins the list only if its code is needed by a few routes and touched by nothing at load.
  - **The `t = "init"` log line** (`initLogLine`, one per cold start): `load` (the bundle, before handler.ts ran), `secret`,
    `app` (server.ts), `db` (the first Postgres connection) and `total`, in ms. Read it with
    `filter t = "init" | stats count(), avg(total), pct(total, 95), avg(load), avg(secret), avg(app), avg(db) by module`.
  Not done, and why: loading only each module's own routes (the app's own code is about a third of what is left, so
  roughly 0.1 s locally, for a large change to server.ts); MongoDB's driver and models (~1.8 MB and ~0.07 s, still loaded
  though a Lambda never connects) go with the MongoDB retirement.
- **Warm instances in working hours** (2026-12-07). Sign-in and the session checks (`auth`: login, verify, token, me) keep one instance warm all day
  (`provisioned`); `public` keeps none (owner, 2026-12-08: it briefly had 1 in working hours for `/api/products`). Sign-in itself (`/api/customer/login`, `me`,
  `logout`) was in `public` and moved to `auth` on 2026-12-08: it had no warm instance and the first sign-in after a quiet
  spell took 6–12 s; `/api/customer/register` stays in `public`; `sales` keeps 2 and `ops` 1 (5 and 2 until 2026-12-08, cut for cost) from 3:45 AM to 6:00 PM Pacific, Mon–Fri (`warmHours`,
  `WORKING_HOURS` in `modules.ts`: 15 minutes before 7 AM at Atlanta to 6 PM at Seattle). The infra repo turns
  them on and off with Application Auto Scaling scheduled actions on the `live` alias (`config/lambda-app.yaml`
  is generated from here, `node scripts/lambda-infra-config.ts --write <aws-infra>`, then
  `npx cdk deploy easy-surfaces-prod-api --exclusively -c env=prod`). The deploy script moving the alias moves
  them too. A deploy at night leaves them up until the next 6 PM. A function's warm count must stay below its
  `reservedConcurrency`. About $5 a month per instance at these hours (~$15 for the 3).
- **Live updates after the answer** (2026-12-08, `src/lambda/liveUpdates.ts`). With `LIVE_UPDATES_FUNCTION` set (aws-infra sets it
  to the realtime function and grants the invoke), a request whose queue holds WebSocket updates hands the whole batch — the
  WebSocket updates and Render's Socket.IO emits and cache busts — to the realtime function in **one asynchronous invoke**
  and answers; the realtime function sends it (`deliverLiveUpdates`; never throws, no retry, dropped after 2 minutes). Before,
  the person waited for a post per open tab (about 200, 25 at a time) plus the POST to Render. A batch with no WebSocket
  updates (REALTIME_MODE=socketio), one over 240 KB, or an invoke that fails is sent by the API function as before.
- **Where the time goes** (2026-12-08, `src/server/requestTiming.ts`): every `/api` answer carries `Server-Timing`
  (database time, queries, new connections, the whole), and each Lambda request logs one JSON line
  (`{"t":"req","module","route","status","cold","ms","ready","app","db","q","conn","settle","flush"}`). In CloudWatch Logs
  Insights: `filter t = "req" | stats count(), avg(ms), pct(ms, 95), avg(db), sum(conn) by route | sort pct(ms, 95) desc`.
- **Postgres connections stay open across pauses** (2026-12-08, `poolTuning` in `src/db/poolSize.ts`): 4 minutes idle on a
  Lambda (pg's default 10 s made most requests after a pause open a new TLS + IAM connection), TCP keep-alive, and an
  idle connection's error is logged instead of ending the process.
- **The lists are kept between requests, by version** (2026-12-08, `src/services/versionedCache.ts`, migration `0048`):
  the customer dropdown and map, sales reps, products and the staff directory (`teamDirectory.ts`) are kept on each
  instance with the version of their list (`cache_versions`: customers / users / products) they were read under, and used
  only while it is still current — one small query per request, shared by every list it reads. Every write that empties
  Render's copy adds one to the version (`bumpCacheVersions`, from `bustCustomerCaches` / `bustUserCaches` /
  `bustProductCache` in server.ts; the relayed bust only empties Render's memory, so a write isn't counted twice). Without
  the table every read goes to the database as before. A new cached list adds its key to `LIST_OF` and its writes call the
  matching bust.
- **Memory = 1 vCPU for auth, sales and ops** (2026-12-08, `ONE_VCPU_MB` = 1769 in `modules.ts`): a Lambda's CPU follows
  its memory, so at 1024 MB the JSON / Excel work and the cold start ran at ~0.6 of a core. Needs the aws-infra config
  regenerated and a CDK deploy.
- **Work that must not hold an answer goes to the jobs function** (2026-12-09, `startBackground`, `src/services/backgroundJob.ts`):
  the log's `settle` column is time a request waited, after its own work, for tracked background work (`pendingWork.ts`).
  The office's check-in alert email was 1.1 s of it on a 36 ms check-in, so `src/services/checkInAlert.ts` now hands it to
  the unscheduled job `checkin-alert` (one lease per check-in through `runId`); Render, with no jobs function, sends it
  itself as before. Find the next one with `filter t = "req" and settle >= 100 | stats count(), avg(settle) by method, route`.
- **The Route Planner's pins** (2026-12-09): a rebuild after any customer write cost ~465 ms against 21 ms for a kept copy
  and 17 of 18 calls were rebuilds. `mapCustomerPins` now reads only what a pin carries and counts visits in one pass; the
  pins and the rep counts, asked together, share one rebuild (`versionedCache.ts` `loading`); and the scope rule reads the
  cached staff directory (`staffDirectory`, which now carries `role`) instead of its own query.
- A request without the right `x-forward-secret` answers 403 (so API Gateway's own
  URL can't be used to go around Render). `host` is set from `x-forwarded-host` and
  `req.ip` / `req.protocol` match what Render saw.
- API Gateway HTTP API, payload format 2.0; binary answers (PDF, Excel, images) come
  back base64-encoded. Lambda answers are capped at 6 MB — a route that can send more
  stays excluded from the forward list until it sends a link instead.
- Bundle: `scripts/lambda-deploy.ts --module <name>` (esbuild, ESM, `index.mjs`
  exporting `handler`; native `sharp` for linux-arm64 included), uploaded to
  `easy-surfaces-<env>-api-<module>` (`LAMBDA_ENV`, dev by default).
  CloudFormation creates the function with placeholder code and leaves uploaded code
  alone (as the db-copy Lambda does).

As built (2026-11-08):

- `server.ts` exports `app` and `databaseReady()`; in Lambda mode it reads **no `.env`**
  (only the secret / the environment it's given), skips `dns.setServers`, the
  `process.on` crash handlers and the presence timer, and connects MongoDB only when
  the handler calls `databaseReady()` (a failed connect is tried again next request).
  Without `APP_SECRET_ARN` the handler uses the environment as it is (local runs).
  A secret never replaces `RUNTIME`, `MODULE`, `AWS_*`, `_*` or Lambda's own variables.
- `JOBS=off` (Render mode, e.g. a local test server): listen, but start none of the
  freight / holds / auto-submit / permit / SPS-resume / keep-alive jobs.
- `req.ip`: the handler runs `splitRenderForwardedFor` (src/server/lambdaForward.ts) on
  the event's `x-forwarded-for` and API Gateway's `sourceIp`: the socket address becomes
  Render's socket peer, `trust proxy` stays 1 as on Render.
- The adapter is our own (`src/lambda/httpApi.ts`, a real `IncomingMessage` /
  `ServerResponse`): text types (`text/*`, JSON, JS, XML, SVG, form) go back as text,
  anything else, or anything `content-encoding`d (gzip from `compression`), as base64;
  `set-cookie` lines go back as `cookies`. An answer over 6 MB becomes a 502 that says so.
- The relay merges every bust of a request into one message; a single message over
  Render's 1 MB is dropped (logged). No `RELAY_URL` / `RELAY_SECRET` = nothing sent.
- Permits on Lambda: `/meta`'s `running` comes from the database (a pull with no
  `finishedAt`, younger than 45 min — `src/permits/syncOnLambda.ts`), and `/refresh`
  answers 503.
- The zip: `index.mjs` (+ `.map`; set `NODE_OPTIONS=--enable-source-maps` for readable
  stacks), the two worker threads as `src/…/*.mjs`, the `public/` images the PDFs and
  mockups read, and `node_modules/` with sharp (linux-arm64), `@napi-rs/canvas`
  (linux-arm64; pdf.js needs it to read PDF text) and pdfjs-dist's two files.
  Playwright is a stub (the ERP scraper stays on Render). About 27 MB zipped,
  77 MB unzipped. sharp 0.32's binaries come from GitHub releases (cached in
  `~/.cache/easy-surfaces-lambda`, `LAMBDA_BUILD_CACHE`).
- Not the same on Lambda: delivery updates for a ticket with no branch reach only the
  all-branches room (Render reads the open rooms from Socket.IO), rate-limit counts are per instance (Render
  counts every forwarded request first), work a route leaves running after its answer
  (background geocoding, an SPS import's `runItems`) may be frozen with the instance.

### AWS (aws-infra, branch `feat/server-lambda`)

`api.modules` entry with external code: function `easy-surfaces-<env>-api-<module>`,
Node 24 arm64, 1024 MB, 29 s, outside the VPC, `APP_SECRET_ARN` → a Secrets Manager
secret `easy-surfaces/<env>/app` (CDK creates it as `{"placeholder":"<random>"}` and
never rewrites it; `scripts/lambda-secrets.ts` puts the whole JSON object), routes
`ANY /api/<module>` and `ANY /api/<module>/{proxy+}` (payload 2.0, no authorizer, no API
Gateway CORS — the app answers CORS itself). Config: `code: external` on the module
(`config/environments/dev.yaml`); until the first upload the function answers 503.
Deploy only the API stack: `npx cdk deploy easy-surfaces-dev-api --exclusively -c env=dev`.

## Shipping without breaking it (2026-12-08, `feat/lambda-api-hardening`)

**Before every deploy: `npm run lambda:verify`** (about a minute). It runs `tsc`, the server import check and every test that
guards the move: the routing table, the handler, the secret loader, the deploy plan, and a **real esbuild of all three
bundles** (`scripts/lambda-bundle.test.ts`) that loads each `index.mjs` in its own Node process, checks every worker thread
the server starts was built, that no path in this checkout leaked in, and that the realtime function did not take in `server.ts`.

What stops a bad deploy now, and where:

| Failure | Caught by |
| --- | --- |
| a new `/api/<name>` nobody routed | `modules.test.ts` |
| a module over API Gateway's 30 s, or caps past RDS's connections | `modules.test.ts` |
| an import esbuild can't resolve, a worker not emitted, a path from this machine in the bundle | `lambda-bundle.test.ts` |
| the server reads an env key no one classified (so it never reaches the Lambda secret) | `scripts/lambda-secrets.test.ts` — **these `scripts/` tests were not in `npm test` until 2026-12-08** (`vite.config.ts`'s `include`), and one had already gone stale |
| `config/lambda-app.yaml` in aws-infra out of date | `infraConfig.test.ts` with `LAMBDA_INFRA_DIR=<aws-infra>` |
| a half-deployed set (the jobs build failed after realtime was live) | `--all` now **builds every kind first and uploads only when all are good** |
| an instance answering 503 forever after one failed start | `handler.ts` forgets a failed app load (`loadAppOnce`); the secret and the jobs function already did |
| a canary promoted on a guess (4 requests proved nothing; 64 did) | `--canary-check` (below) says CLEAN / WAIT / PROBLEM from the logs, not from a feeling |
| a deploy over someone else's running canary | every deploy refuses while an alias has one (`canaryRefusal`) |
| "which code is this Lambda running?" | `/api/health` `commit` — Render's, or on a Lambda the commit stamped into the bundle (`src/utils/buildCommit.ts`, `+dirty` for uncommitted changes) |

**Canary, then judge it with `--canary-check`** (read-only, never moves an alias):

```
LAMBDA_ENV=prod node scripts/lambda-deploy.ts --module ops --canary 10
LAMBDA_ENV=prod node scripts/lambda-deploy.ts --canary-check            # every module; or --module ops; --min-requests 20
LAMBDA_ENV=prod node scripts/lambda-deploy.ts --module ops --promote    # only after CLEAN (or --rollback after PROBLEM)
```

For each alias with a canary it reads CloudWatch Logs for the canary's version and the live one **since the canary was published**
(the deploy writes `deployed <time>` in the version's description) and counts requests, 5xx, 4xx, crash / timeout lines and p95.
**CLEAN** = at least `--min-requests` (20) answered, no 5xx, no crash line, 4xx not clearly above live's (more than 10 points higher and at
least 3 of them), and it prints the exact `--promote` command. **WAIT** = nothing wrong yet but too few requests (use the app, or check later).
**PROBLEM** = any 5xx or crash line even on 3 requests, or clearly more 4xx than live; it prints the `--rollback` command. A p95 over 1 s and
twice live's is only a note. A promote still handing over to warm instances (`auth`, `sales`, `ops`: the old version shows weight 1.0 for about a
minute) reads "moving", not a canary. Exit code 0 = clean or none, 1 = a problem, 2 = wait / moving, so a script can use it. Rules and tests:
`scripts/lambda-canary-check.ts` / `.test.ts`. It needs the same AWS credentials as a deploy (Lambda read + CloudWatch Logs read).
Not built: promoting by itself when CLEAN (a person still runs `--promote`).

`--all` builds **three** bundles (realtime, jobs, one API bundle used by every module — they only differ by the function's
`MODULE` setting), not nine. `--zip-only` does the same builds and uploads nothing.

## First module: Permits

`LAMBDA_ROUTES=/api/permits` — `/refresh` hands each source to the jobs function (2026-12-20; it used to be
left on Render with `!/api/permits/refresh` because the pull outlives a 29 s request).

## Testing without AWS

`scripts/lambda-local.ts` serves a handler as API Gateway would (payload 2.0) on a local
port; a local MongoDB copy (port 27027, never the live database) behind both a local
Render (`server.ts`, `LAMBDA_API_URL=http://localhost:<port>`) and the local Lambda.

## The front door: CloudFront in front of the site and the API (2026-12-05, `feat/lambda-wave0`) — code only, nothing deployed

The last step of the move (MIGRATION_NOTES.md, "The front door"). One CloudFront distribution on ONE domain, because the
sign-in cookies are path-scoped (`/api/auth`, `/api/supplier-portal`): the built site from a private S3 bucket, and `/api/*`
to the same API Gateway the grouped functions already sit behind. aws-infra: `lib/stacks/front-door-stack.ts`, off
(`frontDoor.enabled: false`) until an environment turns it on.

```
browser ──► CloudFront ──┬─ /api/*  ─► API Gateway ─► the grouped functions   (adds x-origin-verify; every method; https only; never cached)
                         └─ the rest ─► S3 site bucket                          (any path without a file name → index.html)
```

**What the app does differently behind it** (the function can tell the two doors apart — `src/lambda/caller.ts`):

| | Render's forwarder | CloudFront |
| --- | --- | --- |
| Secret header | `x-forward-secret` = `FORWARD_SECRET` | `x-origin-verify` = `EDGE_SECRET` (CloudFront sets it; its own copy of the value is read from the app secret when the stack is **deployed**) |
| Client address | the last `x-forwarded-for` entry is Render's own socket peer | the last entry is the viewer, put there by CloudFront (anything before it is the viewer's own and never believed); the edge is the socket peer |
| Typed address | `x-forwarded-host` from Render | `x-forwarded-host` from a CloudFront function (the origin has to be sent API Gateway's own `Host`) |
| Cross-site-write check (`originGuard`) | skipped on Lambda: Render ran it | **runs on Lambda**: nothing ran it before the app (`viaOf(req)`, `src/server/requestVia.ts`) |

Each door has its own secret, so one that leaks opens only that door, and a browser can't pass itself off as the other
(CloudFront overwrites `x-origin-verify`; Render's forwarder never reads it). `scripts/lambda-secrets.ts` generates `EDGE_SECRET` the
way it does `FORWARD_SECRET` (kept from the env file, else made and shown once). **It must be stable: CloudFront read it at its
last deploy, so a changed value needs the front-door stack deployed again, and until then `/api` answers 403.**

**The site** is put in the bucket by `npm run lambda:site-deploy -- --bucket <SiteBucketName> [--prune] [--dry-run]`
(`scripts/frontend-deploy.ts`; the rules are `src/utils/siteDeploy.ts`, tested): it refuses a build whose `index.html` names files
that aren't there, uploads the new `assets/*` first and `index.html` last (a visitor mid-deploy gets the old site or the new
one), sets the same cache headers the Render server does (`assets/*` a year, immutable; `index.html`, `sw.js`, `registerSW.js`
and the manifest always checked; the rest a day) and writes Apple's `/.well-known/apple-app-site-association` from the same list
the server uses. CloudFront rechecks the entry files within a second, so nothing is invalidated. A file with a name that isn't
there is a **404, never `index.html`**, as on Render (a bucket policy lets the distribution list it, otherwise S3 says 403).

**Order of the first run** (every step is the owner's command; nothing has been run):
1. The API stack and the app secret exist and the functions work (steps 1–2 of the order above, waves 1–4 done, `REALTIME_MODE=websocket`).
2. `node scripts/lambda-secrets.ts …` — puts `EDGE_SECRET` in `easy-surfaces/<env>/app`. Keep the value in the env file.
3. aws-infra `feat/lambda-front-door`: set `frontDoor.enabled: true` (no domain yet), `make diff`, deploy `easy-surfaces-<env>-front-door`.
   It **fails if `EDGE_SECRET` isn't in the secret yet** (CloudFormation resolves it), and the deploying person needs `kms:Decrypt` on the
   secret's key (prod has a customer-managed key).
4. `npm run build` with the live `VITE_*` settings (`VITE_REALTIME_WS_URL=/ws` — the live socket on the site's own domain, see below — `VITE_FILES_CDN_URL`…), then `npm run lambda:site-deploy -- --bucket …`. (Since 2026-12-20 one command does both, from a clean commit, and checks the live address: `npm run site:release`.)
5. Click through `https://<DistributionDomain>.cloudfront.net` as a staff login, a supplier and a website customer (sign-in, a visit with a
   photo, a receipt, an export over 6 MB, the live updates). Same cookies, same JWT, same database as Render: **a person can use both at once.**
6. A certificate for the real names, **requested by hand in us-east-1** (CloudFront reads no other region; the organisation's policy may
   deny it, and then the choices are Amplify Hosting or keeping the site on Render): DNS-validate it, put its ARN in `frontDoor.certificateArn`
   with `domainNames`, deploy again.
7. DNS (below). Render stays up a month; **the rollback is DNS pointing back at Render.**

**DNS — an open question for the owner.** easystones.com's DNS is Microsoft 365's and Route 53 isn't used (`dns.enabled: false`).
A name at the **apex** (`easystones.com`) can't be a CNAME to CloudFront; it needs Route 53 alias records (`frontDoor.dnsRecords: true`,
which means moving the zone's name servers to Route 53 after copying every existing record, mail included) or a registrar that offers
ALIAS / ANAME. `www.easystones.com` can be a plain CNAME. Until that is decided only the staging address works.

**Not verified:** none of this has run on AWS. Unproven guesses: that CloudFront's own deploy-time resolution of a Secrets Manager value works in an
origin header, what `x-forwarded-for` really looks like once API Gateway has added to it (the edge's own address is dropped if it comes last), that a missing
file answers 404, and that the entry files are rechecked within a second. Not built: the WebSocket API on the same domain (it stays on its own `wss://…execute-api…`
address, which the site is built with), a WAF (cost; throttling is at API Gateway, rate limits are per instance and the sign-in
ones are in Postgres), a CloudFront invalidation, a log of CloudFront requests, the legacy `public/uploads` folder (files the Render
server saved to its own disk never reach the bucket).

## Wave 0 build (2026-12-05, branch `feat/lambda-wave0`) — code only, nothing deployed or run on AWS

What the architecture in MIGRATION_NOTES.md §5 turned into. Every piece is off or paused until a switch is
flipped; Render stays in charge (`LAMBDA_ROUTES` empty = nothing forwarded).

| Piece | Where | Switch |
| --- | --- | --- |
| Seven grouped functions + wave plan | `src/lambda/modules.ts` (`MODULES`, `WAVES`, `forwardSpec`) | `LAMBDA_ROUTES` on Render |
| Canary and shadow compare | `src/server/lambdaCanary.ts`, `lambdaShadow.ts` | `LAMBDA_CANARY`, `LAMBDA_SHADOW` |
| Postgres-only boot, pool of 3, RDS budget | `src/lambda/boot.ts`, `modules.test.ts` | every area `DB_*=postgres`, no `MONGO_URI` |
| Jobs on a clock | `src/jobs/registry.ts`, `runJob.ts`, `src/lambda/jobs.ts`; leases in `job_leases` | EventBridge schedules (paused in aws-infra) |
| Realtime on a WebSocket API | `src/realtime/*`, `src/lambda/realtime.ts`, `src/api/liveSocket.ts`; table `ws_connections` | `REALTIME_MODE`, `VITE_REALTIME_WS_URL` |
| Work after the answer | `src/services/pendingWork.ts` (`track` / `settlePending`), `backgroundJob.ts`; SPS import in 12-minute slices | automatic |
| Big uploads straight to S3 | `src/services/s3Presign.ts`, `stagedUploads.ts`, `routes/uploads.ts`, `src/api/stagedUpload.ts` (`stageFile`, `fileBody`, `dataUrlBody`); every file-taking route, see below | `STAGED_UPLOADS=on` |
| Answers over 6 MB | `src/services/largeAnswers.ts` (the Lambda stores it, answers a 303), the forwarder follows it (`src/server/lambdaForward.ts`), rules in `src/utils/largeAnswerRules.ts` | `LARGE_ANSWERS=off` to disable; needs `FILES_BUCKET` |
| Migrations and start-up seeds | job `startup-seeds` (`src/services/startupJob.ts`, `startupSeeds.ts`, `pgMigrations.ts`), run by `node scripts/lambda-seeds.ts [--migrations apply]` | on demand, after a deploy |
| Build and upload | `scripts/lambda-deploy.ts` (`--module`, `--function jobs|realtime`, `--all`, `--canary`, `--promote`, `--rollback`) | — |
| Settings for aws-infra | `scripts/lambda-infra-config.ts` writes `config/lambda-app.yaml` there | `npm run lambda:infra-config -- --write ../aws-infra` |

**Run `npm run pg:migrate -- --apply` on Render for `0047_lambda_runtime`** (`job_leases`, `ws_connections`) before any of it runs.

Order for the first real run (each step is the owner's `cdk deploy` / command; none has been done):
1. aws-infra `feat/lambda-wave0-infra`: `make diff ENV=prod`, read it (one NAT gateway, two subnet groups, 9 functions, a WebSocket API, paused schedules), deploy.
2. `node scripts/lambda-secrets.ts` to fill the app secret, then `node scripts/lambda-deploy.ts --all` (`LAMBDA_ENV=prod`), then `node scripts/lambda-seeds.ts --migrations apply` (the migrations and seeds Render ran at every start; see below).
3. Add the NAT gateway's Elastic IP to the Google geocoding key (a Lambda's address is the NAT's).
4. Wave 1: `LAMBDA_ROUTES=<forwardSpec(1)>`, first with `LAMBDA_SHADOW`, then `LAMBDA_CANARY=10`, then all. Watch `/api/health`, the Lambda errors alarm and the log lines `[shadow]` / `[canary]`.
5. Jobs: turn Render's timers off (`JOBS=off`), then `api.workers.schedulesEnabled: true` in aws-infra. Never both clocks.
6. Realtime: `REALTIME_MODE=both`, build the site with `VITE_REALTIME_WS_URL`, then `websocket`.

**The live socket on the same domain (2026-12-05).** With the realtime function in the stack, the front door has a third path, `/ws`, that goes
to the WebSocket API, so the browser needs no second address. Build the site with `VITE_REALTIME_WS_URL=/ws` (a path; `wss://<this site>/ws`
is worked out from the page's own address, `resolveWsUrl` in `src/api/liveSocket.ts`); a full `wss://…` address still works as before.
A viewer-request function gives the request the API's stage as its path (`/prod`). CloudFront closes a WebSocket that is quiet for its origin
timeout (60 s at most), so on the site's own domain the app pings every 30 s (`SAME_DOMAIN_PING_MS`; a direct socket pings every 4 minutes).
`/ws` carries no edge secret (a browser can't add a header to a WebSocket); the realtime function checks the staff token in the first frame, as before.
**Unproven until deployed:** that API Gateway accepts the handshake with the path rewritten to `/<stage>`, that the 30 s ping keeps CloudFront from
closing the socket, and that the connection id the realtime function posts back to is the API's own (`domainName` is the origin's host, as Host is not forwarded).

**Not verified:** nothing here has run on real AWS (API Gateway, EventBridge Scheduler, WebSocket API, S3 POST, NAT);
SigV4 signing (S3 presign, `@connections`) matches AWS's published test vectors but never talked to AWS; cold-start,
latency and cost figures in the plan are estimates; a Lambda that sends an email waits up to ~10 s for it before answering.
**Staged uploads (over 4 MB, when `STAGED_UPLOADS=on`):** the browser posts the file to S3 and the route gets a JSON body
naming it. Each key is the person's and one purpose's (`staged/<user>/<purpose>/…`), single-use, and the bucket expires
`staged/` itself. Routes: Team Files; customer Excel import, Connect to SPS and SPS import (`customer-import`); inventory
transit / stock / sales sheets (`inventory-import`); Multifamily Leads import; card statements; Fuel Man reports; product
images (`/api/upload`) — all `adoptStaged(purpose, multer…)`, so the route can't tell the two apart — and visit attachments
and card-receipt files (`stagedDataUrl`, which hands the route the same `body.data` data URL). A big file that has to be
sent twice (a preview, then the import) is staged twice. **Left on the ordinary request on purpose:** supplier-portal and
block photos and the supplier PO photos (shrunk on the phone, well under 6 MB), the delivery packing-list PDF, and the sales
imports that send rows as JSON (the browser reads the sheet). Inventory's `uploadId` shortcut lives in one instance's
memory, so on Lambda it usually answers 410 and the client sends the file again; that works, it just uploads twice.
**Migrations and start-up seeds (2026-12-05):** Render ran these inside `startServer` at every boot; a Lambda never boots that way, so
nothing would have made the standard roles, given a new feature's permissions to existing roles (`NEW_PERMISSION_GRANTS`,
`ACTION_MIGRATIONS`), started an empty type list or colour catalog, or applied `drizzle/`. They are now `runStartupSeeds`
(`src/services/startupSeeds.ts`, moved out of server.ts unchanged — Render's start-up calls it too) and the on-demand job `startup-seeds`
on the jobs function. `node scripts/lambda-seeds.ts` checks migrations and **refuses to seed while any are pending**; `--migrations apply`
runs them first (what `npm run pg:migrate -- --apply` does by hand; the jobs bundle carries the SQL and the journal, not drizzle's 18 MB
of snapshots); `--migrations skip` seeds only. Every step is safe to repeat (a role is never overwritten, a grant reaches a role once and is
remembered in `seededPermissions`, a list is seeded only while empty) and the job holds a lease, so two runs never overlap. A step that
fails is logged and the run ends failed (exit code 1) after the others ran. MongoDB-only steps — index sync, default locations, the
marketing-email copy, Seattle's report recipients — run only while MongoDB is connected (always on Render, never on a Postgres-only
Lambda); the Postgres copy of those was made by the cutover. **Run it after every deploy that adds a migration or a permission grant.**
**Not verified:** the database user a Lambda signs in as has never been shown to be allowed to create tables, so `--migrations apply` may be
refused on RDS (it then says so; `npm run pg:migrate` on Render still works); the seeds ran against Postgres only in tests (PGlite).
**Big answers (over 6 MB, 2026-12-05):** a PDF, CSV or JSON list too big for Lambda is stored at
`private/exports/<random>/<file name>` (the CDN refuses `private/`; the bucket expires it after a day) and the function
answers `303` with a five-minute S3 link and `x-es-large-answer: <real status>`. Render's forwarder fetches the link itself
(only an https S3 address) and sends the browser the real status, headers and bytes, so no screen changes; if S3 won't give
it, a GET is served on Render instead and anything else is a 502. Only a 2xx with a body is moved; an error is never turned
into a download. With Render out of the path the browser follows the 303 itself — the objects carry the file's own
Content-Type and Content-Disposition, and a script's `fetch` needs the bucket's GET CORS rule (files stack `corsAllowOrigins`,
already there). The route has already checked who may see the answer before it made the bytes; the link is the only way in.
The permits function now has bucket access for this. **Not built:** a streaming answer (a Lambda response is built in memory,
150 MB at most), a CloudFront front door, Postgres audit of mutating routes.

### Postgres audits: which routes still reach for MongoDB

A Lambda has no MongoDB, so a route that still calls a Mongoose model fails there. Two sweeps boot the real `server.ts` the
way a Lambda does (`scripts/lib/auditServer.ts`: `RUNTIME=lambda`, no `MONGO_URI`, every area on Postgres in PGlite, an admin
holding every permission the source names, `fetch` refused) and count every collection call Mongoose is asked to make:

    node scripts/lambda-postgres-audit.ts          # every GET route
    node scripts/lambda-postgres-audit-writes.ts   # every POST / PUT / PATCH / DELETE route (--json, --only /api/x)
    AUDIT_PG=1 node scripts/lambda-postgres-audit-writes.ts   # the same on a scratch database in the local Postgres (the better run)
    AUDIT_PG=1 node scripts/lambda-postgres-audit.ts          # the GET sweep on it too: 175 routes asked, 0 reach Mongo (in memory it stops at Fuel Man's first stall, 37 routes short, and says so)

Both exit 1 when a route reaches Mongo. The write audit sends each route a body built from what its own handler reads off
`req.body` (`src/lambda/auditRoutes.ts`, tested) — or, for a route that hands `req.body` to a helper the scan can't see into, a whole
body from `bodyOverride` in `scripts/lib/auditWorld.ts`. It first **seeds a small world through the app's own routes** (two branches, two
customers, a contact, visit, resource, calendar stop, lost sale, check-in, truck, payment, delivery and transfer, a receipt category, two
cards, two receipts, a supplier with a login and a PO, a carrier with charges and an invoice, a second staff person, a role, a team
folder) **plus stock and a hold** (seven slabs put in through the stock import, so Holds finds them) and, with `AUDIT_PG=1`, **a
Purchasing world** (a sales report, a warehouse view, a shipment in transit with a confirmed receiving date), so `:id`s are real and a
write gets past "not found". Routes that reach outside (permit pulls, the Anthropic API, push, the contact email) are never called
(`SKIPPED`). Deletes run after changes, deepest first; the audit admin's own session last. Purchasing's draft routes are registered by a helper
the scan can't read, so the script lists them itself and runs them in the order a buyer would: draft, approve, new supply order, link.
**Files:** the audit's file store is an in-memory stand-in for S3 with staged uploads on, and a route that takes a file is called the
way the browser calls it (`stage()` asks the real `POST /api/uploads/presign` for a key, puts the bytes where the form POST would, and sends
`{ stagedKey }`): Team Files (and its old `/api/sales-dashboard` addresses), product images, visit attachments and receipt photos.
**Imports get real files** (`scripts/lib/auditFiles.ts`; `auditFiles.test.ts` keeps each one a file the real reader accepts): a customer
sheet, an SPS sheet, Amex and Encore exports, a ConstructConnect export, the three inventory reports, and both sales reports (sent as rows,
as the screen does). They are staged and read by the real parser in its **worker thread**, so the preview / apply routes run their whole path.

**Stories** (`scripts/lib/auditStories.ts`; `--stories-only [name]` runs just them): flows with more than one call, or someone other than the
audit admin, each step naming the status it must answer — so a story is a check, not only "not a 500". Each story is its own person at its own
address (the app's 500-per-5-minutes limit counts per address). They are: **sign-in** (a temporary password → setup session → first password →
own session → change password → sign-out, and that a setup session is not an ordinary one), **website customer** (register, sign in, own record,
not a staff session), **supplier portal** (an invite link used once, a password, then a PO's block, bundles, a photo as a data URL, send,
delete, and that a staff token is not a supplier session and the reverse), **sps import** (file → plan → start → the run finishing **in the
background** → report → undo), **leads** (import → listed → undo), **statements** (Amex preview and upload, Encore upload, the month's lines, a
card set up from the upload), **packing list** (a real PDF sent as **multipart/form-data** through the Lambda event path, its text read back, and a
renamed text file refused), **fuelman pdf** (the PDF worker starts, pdf.js loads in it and the parser refuses a PDF that is not a Fuelman
report — a real Fuelman report can't be drawn here) and **model unreachable** (Claude is "set up" but its address is a closed local port,
so the voice assistant answers a polite failure and counts it, and the receipt reader answers an error the form can show).

**It is a sweep, not a proof.** Latest run (2026-12-05, `AUDIT_PG=1`): 272 write routes called, **0 reach Mongo**, 177 did their work,
2 answer 5xx for missing outside services (push, SES), and **65 of 65 story steps answer as expected**. About 90 routes still stop at a 4xx
in the sweep and a clean report does not cover them on their own: most are business-rule refusals the sweep asks for on purpose (409 "already
approved", 400 "nothing to undo", the sign-in and portal 401s that the stories then walk properly) and the rest need a real Fuelman report.
Never called: the contact email, push-send, the Mongo migration and the permit pull (they reach the outside world); the voice assistant's turn and the
receipt scan are asked by the model-unreachable story instead, **never with a working model** — a real reading is still untried.
`customerSpsImport.ts` (6 writes) is not found by the scan (its paths are templates); the sps-import story walks it.

**Which database.** The default is PGlite, which has **one** connection, so a route that reads through a second connection while its
own transaction is open hangs there for good (a real pool, 3 per Lambda, answers it). Purchasing's reads do (`inPurchasingSnapshot`), so
the in-memory run skips Purchasing and says so; `POST /api/holds/:id/slabs` and `/swap` (`holdableLines` reads stock inside the hold's
transaction) and `DELETE /api/customers/:customerId/visits/:visitId` (`await team()` inside the transaction) do too, and run last
there. `AUDIT_PG=1` creates an empty `es_audit_*` database in the Postgres on this machine (`AUDIT_PG_URL`, localhost only, never an
existing database), opens a pool of 3 like a Lambda's, migrates it, and drops it at the end: all of those answer, and the audit
completes with no stall. Worth knowing for the connection budget in `modules.ts`: such a request holds two connections, not one.
