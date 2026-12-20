# Easy: architecture of the full flow and the offline lane (design, 2026-12-20)

Written before the code, as Krish asked on the call of 2026-12-20 ("design the whole flow… before making the changes"). The product plan
(what Easy says and when) is `docs/VOICE_ASSISTANT_EASY_PLAN.md`; the rules of what is built are `docs/VOICE_ASSISTANT_RULES.md`. Branch
`claude/easy-offline`; nothing merges or ships in an app build without Krish's word.

## 1. Principles

1. **Code decides, the AI only sorts words.** Every question, every list, every save is decided by plain, tested TypeScript. Claude Haiku is
   called **once per spoken story** to sort it into the type's fields. No tools, no free-form replies.
2. **Nothing hard-coded.** Visit types (labels, order, fields, required-ness) come from Admin → Visit Types; the action menu from one
   registry gated by role switches; customers from the shared list; product names from the catalog; tunable numbers live in one file
   (`assistantContract.ts` / `easyNearby.ts`), each with a comment saying why.
3. **One source of truth.** Postgres holds every visit. The phone never keeps a second copy of a visit; it keeps an **outbox** of words not
   yet turned into a card. A visit exists only after the ordinary visit route has saved it.
4. **Idempotent writes.** A visit's id is chosen once, on the phone, when the rep starts it (`newVisitId()`), and travels with every retry.
   The visit route already answers a repeated POST with the same id as `alreadySaved`, so a double tap, a retry after a lost answer or a
   replay after the app was killed can never make two visits.
5. **Pure core, thin edges.** The flow is a reducer (`assistantMachine.ts`), the rules are pure functions (`easyNearby.ts`, `easyFlow.ts`,
   `easyOutbox.ts`, `nameFix.ts`), and the React hook, the routes and the stores only carry data in and out. Pure code is unit-tested
   exhaustively; the edges get integration tests.

## 2. Components and data flow

```
 iPhone app (Expo)                     Website in the WebView                         AWS Lambda (Express)               Postgres (RDS)
 ─────────────────                     ──────────────────────                         ────────────────────               ──────────────
 on-device speech  ──words──▶  useAssistant ─▶ assistantMachine (pure)
 phone voice (TTS) ◀─lines──        │            ├─ greeting / menu (local, 0 network)
 GPS reading       ──fix────▶       │            ├─ customer list ◀── GET /api/assistant/nearby ──▶ pins cache (memory) ─┐  customers
                                     │            │                                                trail(user, 3 h) ─────┤  location_points
                                     │            ├─ type chips (Admin types, already loaded)                               │  (user,time idx)
                                     │            ├─ story ────────── POST /api/assistant/turn ───▶ nameFix → Haiku ──────┘  visit_types
                                     │            ├─ read-back + Save ─ POST /api/customers/:id/visits (_id) ─────────────▶  visits
                                     │            └─ offline? ──▶ easyOutbox (localStorage, text only) ── on reconnect ──▶ /turn
```

- **Greeting and menu**: written by code from the signed-in user's first name and the actions registry. No request.
- **Nearby customers**: fetched **while the greeting is being spoken** (≈2 s of speech hides the request). Served from the in-memory pin
  cache the Route Planner already uses (`cachedList('customerMap')`), scoped by `inScopePins` (the rep sees only customers they may see), plus
  one indexed read of the rep's own trail for the last 3 hours (`location_points_user_time_idx`). The answer is ≤ 8 rows.
- **Visit types and the customer list** are already in the page's memory (`useVisitTypes`, `useCustomerOptions`), so picking a customer by
  name and picking a type need **no network**, online or offline.
- **The story**: one `POST /turn` with `asking: 'story'`. The server cleans names (catalog + customers, §6) then makes the single Haiku call.
- **Save**: the existing optimistic visit save (`handleSaveVisit`): the card closes at once, the request runs behind it, a failure reopens it.

## 3. The flow (state machine)

`greeting → menu → customer → type → story → (one required question?) → confirm → saved → (another nearby?)`

- Each arrow is an event into the reducer; every state change is a pure function, so each path, including every negative one, is a unit test.
- **Shortcuts**: if the rep's first words already say what they want ("log a visit at Summit, dropped samples"), code skips small talk and the
  menu; a customer named in the words goes straight to the customer match; a full story fills the card in one turn.
- **Only one question** is ever asked after the story: the first *required* field still empty (`nextQuestion` with the type's own `fields`).
  Optional fields left empty stay empty.
- **Repeat opens**: the full greeting once a day per person; later the same day a short one (stored as a date in localStorage, not a server call).

## 4. Latency budget (p50 targets on a good LTE signal)

| Step | Target | How |
|---|---|---|
| Tap → first word spoken | < 300 ms | greeting is local text, phone voice; no request on the critical path |
| Nearby list ready | before greeting ends (~2 s) | prefetched in parallel; memory cache + one indexed query; ≤ 8 rows |
| Customer / type pick | < 50 ms | local lists and pure matching |
| End of story → filled card | < 3 s | on-device words (or server speech-to-text when on), one Haiku call (8 s timeout, one retry, breaker) |
| Save → card closed | instant | optimistic; request behind it, idempotent id |

Nothing in the flow waits on two network calls in a row. Every request has a timeout and a fallback (§7).

## 5. Offline lane

**What works with no signal**: greeting, menu, customer by name (local list and sound-alike match), type chips, on-device speech. Only
sorting the story and saving need the server.

**Capture.** When the story turn fails with `network` (or the browser says it's offline), Easy says one fixed line ("No signal. I've kept
what you said and will fill in the card once you're back online.") and puts an **outbox entry** in localStorage:

```
{ id: <visit _id, chosen at capture>, userId, createdAt, day: <rep's day>, said: string[] (text only, ≤ 2,000 chars),
  customerId?, customerLabel?, typeName?, reading?: <location reading>, state: 'waiting' | 'sending' | 'ready', draft?: <filled card>,
  attempts, leaseUntil? }
```

- **Text only, never audio** (the recording file on the phone is overwritten by the next turn as today). Stored per signed-in person, so a
  shared phone never shows one rep another rep's words. At most 20 entries; past that Easy asks to check the waiting ones first.
- **Sync** runs when Easy opens, when the page sees `online`, and every 60 s while visible. One entry at a time (no thundering herd), oldest
  first. An entry is leased (`sending`, 60 s) before its request; a lease that expires (app killed mid-sync) makes it `waiting` again.
- **Sync never saves a visit.** It only turns words into a filled card (`ready`). The rep opens Easy, sees "2 visits waiting for you to
  check", reviews each card and taps Save. That save uses the entry's id, so a save that already happened answers `alreadySaved` and the entry
  is removed; nothing is ever doubled.
- **Failure handling**: a server answer that isn't a network failure (empty, refused, limit) turns the entry `ready` with the words in Notes
  so nothing is lost; a network failure leaves it `waiting` with `attempts + 1` and exponential backoff (1 min → 30 min).
- **Privacy**: the queue holds what the rep said until the card is saved or they discard it, on their own phone, for them only. Easy's fine
  print says so.

## 6. Hearing names right

- **Hints before listening** (`GET /words`): the admins' word list, then catalog product names and the rep's scoped customer names,
  most-used first, capped at `HINTS_MAX` (100, the recognizer's limit), de-duplicated case-insensitively.
- **Cleanup before sorting** (`nameFix.ts`, server): for each run of 1–4 words, look for catalog / customer names within a sound-alike
  distance; replace only when **exactly one** name is that close and the score clears a threshold, longest runs first, never overlapping.
  Linear in the words × candidates bucketed by first sound, so it stays fast with thousands of names. The admins' heard → meant list wins.

## 7. Failure modes (and what the rep sees)

| Failure | Behaviour |
|---|---|
| No signal at the story | outbox entry, fixed line, card filled later (§5) |
| No location / denied / poor accuracy (> 200 m) | no nearby list; recent customers and search instead |
| No nearby customers within 25 mi | "Which customer?" with search; no empty list read aloud |
| No Admin visit types shown | Easy opens the Add visit form with the words in Notes (it can't log a type that doesn't exist) |
| Haiku timeout / down / breaker open | the form opens with the words in Notes, as today |
| Daily / per-minute limit | as above, with the limit's message |
| Mis-heard customer | a list to tap, never an automatic pick; "Someone else" opens search |
| Duplicate save (double tap, retry, replay) | same `_id`, server answers `alreadySaved` |
| App killed while syncing | lease expires, entry retried; no visit was saved by sync |
| Corrupt localStorage | entries that fail validation are dropped one by one, never the whole queue |
| Old app build (no speech plugin / no voice) | Easy's button stays hidden / silent, as today |

## 8. Server rules

- `GET /api/assistant/nearby?lat&lng&accuracy&today&skip` — `use_voice_assistant`; numbers validated (range, finite), `skip` ≤ 20 ids;
  answers `{ customers: [...], tracked }`. A failed trail read still answers the nearest (the stops are a nicety).
- `POST /turn` gains `asking: 'story'`: the instruction tells Haiku the whole story may fill notes, outcome and follow-up (with a real date)
  for the chosen type; the type's `fields` decide which are kept (`cleanSpokenVisit`). Still one call.
- Nothing new is written to the database: no migration. Visits keep using the one visit route.

## 9. Testing plan

- **Unit (pure)**: nearby (ordering, ties, limits, precision, radius, stays, today's visits, skip), flow (every transition including the
  shortcut paths, required-only questions, repeat greeting), outbox (add, cap, lease, expiry, backoff, corrupt rows, per-person isolation,
  ready/remove), nameFix (exact-one rule, overlaps, admin list precedence, no candidates), hints (order, dedupe, cap).
- **Integration**: the `/nearby` and `/turn` routes through Express with fakes for the pins, trail, extractor (auth, permission, bad input,
  trail failure, story mode); the hook + screen with React Testing Library (offline capture, reconnect sync, review and save with the same id).
- **Negative cases** (from Krish's list): no signal, duplicate upload, app killed mid-sync, missing required field, mis-heard names, no nearby
  customers, empty Admin visit types, AI timeout, bad coordinates, too-long text, another person's queue.
- **Gate**: `vitest --coverage` on the new and changed files must show **≥ 90 %** lines and branches, and every test must pass; the report
  states the numbers.

## 10. What each part needs to go live

- **Website and server code only** — no new app build: the flow, nearby, story mode, outbox, name cleanup and hints all run in the website and
  the Lambdas. After merge: Render deploys itself; **the Lambdas must be redeployed** (`LAMBDA_ENV=prod node scripts/lambda-deploy.ts --all`).
- Uses build 23's speech, voice and recording as they are.
- **Not in this build**: "Hey Easy" (needs a paid wake-word licence or the Siri App Intent in a new app build) and the Siri shortcut.
