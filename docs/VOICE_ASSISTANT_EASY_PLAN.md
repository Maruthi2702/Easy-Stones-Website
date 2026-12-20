# Easy: the voice assistant's next steps (plan, 2026-12-20)

Owner's asks from the voice call of 2026-12-19 (Krish). **Built 2026-12-20** (branch `claude/easy-offline`): the whole flow below, name
cleanup and offline mode. Not built: "Hey Easy" and the Siri shortcut (they need a new app build, and "Hey Easy" a paid licence). Rules of today's assistant: `docs/VOICE_ASSISTANT_RULES.md`.

## One rule above all: nothing hard-coded

Every list Easy offers comes from the app's own data, never from words in the code: visit types (labels, order, which fields each asks,
the spoken name) from **Admin → Visit Types**; the actions in the menu from the actions registry, shown only to a role whose switch allows
them; customers from the shared customer list. A manager who renames, reorders or hides a type changes what Easy says and shows, with no
code change. The words in this plan ("log a visit", type names) are examples only.

## The flow, end to end

1. **Open.** A tap on Easy's button, or "Hey Easy" (see Wake word).
2. **Greeting by first name**, spoken in the phone's voice: "Hey Krish, how's your day going?" The first open of the day gets the full line;
   later opens the same day a short one ("Hi Krish, what's next?") so reps aren't slowed down. The first name is the signed-in user's
   `displayName`'s first word. Code writes it, never the AI.
3. **Small talk, one line.** "Doing well" / "it's slow today" gets one short reply chosen by code from a few words ("Glad to hear it." /
   "Hope it picks up."), then straight on. If the rep's first words already ask for something ("log a visit at Summit"), Easy skips the
   small talk and the menu and goes to that step.
4. **What Easy can do.** "Do you want to log a visit today, or something else?" The list comes from one registry
   (`easyActions.ts`: id, spoken name, button label, the switch that allows it). Today it holds Log a visit; Add a resource and the rest
   appear by adding a row. With more than two, Easy names the top two and says "or something else?"; the screen shows them all as buttons.
5. **Which customer** (on "log a visit"): a list, not a guess. The rep may be logging the shop they just left as well as the one they're at,
   so Easy never picks one by itself. On top: **stops not logged yet** today (marked "Stopped here at 2:10, not logged"); under them the
   **3 to 5 nearest customers** to the phone, with distance. Easy reads the top three aloud; the rep says a name or a number, or taps.
   "Someone else" opens the search. No location: recent customers and search, as today.
6. **What kind of visit.** "What kind of visit do you want to log today?" with the types from Admin → Visit Types as tappable chips
   (their labels, in the managers' order, four shown plus More); Easy says the first three labels. A tap or a spoken label picks it.
7. **One story, not twenty questions.** Easy says "Go ahead, tell me how it went." and the rep talks freely, for example "I met Jeff, we
   talked about the products and the 2027 program, and he says a new opportunity is coming up, I'll call him next week." The AI only sorts
   that story into the fields **that visit type has in Admin** (`visitFieldsFor`; a type without an outcome gets none):
   - **Notes:** what was discussed (products, the 2027 program, general talk).
   - **Outcome:** what changed because of the visit (a new opportunity, an order, a quote wanted).
   - **Follow-up:** turns on when they say something like "I'll call him next week"; "next week" becomes a real date and "call him" the
     follow-up's text. Said nothing about it: off, never asked unless the type requires one.
   Easy then shows the filled card. If exactly one **required** thing is missing, it asks just that, in one line. Otherwise straight to:
8. **A short read-back**, not the whole story: "Calacatta samples dropped, quote due Friday. Save it?" The card shows everything; "yes,
   save it" saves, as today. Photos stay a tap on the card (built). Most visits: one story, one look, one "save it".
9. **Back to back.** After saving: "Log another one nearby?" with the same list, minus the customer just logged.

## Hearing product and customer names right

The phone's speech engine has never heard "Calacatta Gold", so it writes something common ("Calcutta gold"). Two fixes, both from the
app's own data:

- **A word list before it listens.** What exists: Admin → Voice Assistant → Words (heard → meant, typed by admins) and the rep's recent
  customers already go to the phone's recognizer as hints, and to the server's speech-to-text when it hears the recording. New: add the
  product catalog's names (stones, collections such as the Moda Quartz collections, read from the products, never typed in code) and every
  customer the rep may see, most-used first, up to the recognizer's limit.
- **A cleanup pass after.** What exists: the admins' heard → meant list is applied to what was heard. New: before the AI sorts the story,
  each phrase that is close to a catalog or customer name (by sound and spelling, the same matching the customer search uses) is replaced
  with the real name, only when exactly one name is that close. The card shows the fixed name, so a wrong fix is one tap to change.

## Wake word: "Hey Easy"

- **iOS limit:** no app may listen all the time in the background. "Hey Easy" can only work while Easy's app is open on screen.
- **Recommended, for when the app is closed: Siri.** An App Intent ("Log a visit with Easy") lets a rep say "Hey Siri, log a visit with
  Easy" from the lock screen or CarPlay. Apple does the listening, so there is no battery cost and no false starts. Needs a small native
  module and a new TestFlight build.
- **"Hey Easy" inside the app:** an on-device keyword spotter (Picovoice Porcupine has a React Native SDK and trains custom words). It
  listens only to its own tiny model, never sends sound anywhere, and costs little battery, but only while the app is in front. It needs a
  paid commercial licence (price to be checked before buying) and a new app build. The alternative, Apple's speech recognizer running
  non-stop, drains the battery and stops after about a minute, so it is not recommended.
- **False starts:** "easy" is a common word ("that was easy"). Ways to cut them: require the two words together, tune the spotter's
  sensitivity, ignore it while a call or another app's audio is on, and open Easy with a soft sound first so a false start is cancelled
  with one tap. Count false starts in the usage table before turning it on for everyone.
- **Switch:** off by default, per rep (Settings), plus a role switch, so nobody is listened for without choosing it.

## The customer list: what exists and what's new

- **Exists:** customers carry `lat` / `lng` with a `geocodePrecision` (Postgres `customers`); the Route Planner already filters by who a rep
  may see (`routePlannerScope.ts`); the visit save already takes a location reading (`useLocationReading`).
- **New:** `GET /api/assistant/nearby?lat=&lng=` answers the 5 nearest customers the rep may see (a bounding box, then distance), leaving out
  addresses only geocoded to a city. Plus today's **stops not logged**: for reps with location tracking on (and only for themselves), the
  server looks at today's `location_points` for a stay of 10 minutes or more within 150 m of a customer in the last 3 hours, with no visit
  logged for that customer today. Reps without tracking get the nearest list only.
- **Privacy:** only the rep's own position, used for their own list, read when Easy opens; nothing new is stored. Location off: no list.
- **Accuracy:** phone accuracy is shown ("within 30 m"); a reading worse than 200 m shows "Customers around here" instead of an order.

## Speed (so Easy never feels slow)

- Greeting, small-talk reply, menu, "which customer" and "what kind of visit" are all lines written by code: no AI, no network.
- While Easy says hello, the location reading and the nearby list load in the background (one small database query, well under a second).
- Visit types and the customer list are already cached on the phone; picking by name or number is matched on the phone.
- Only the notes / outcome turn goes to the AI (about 1 to 2 seconds, as today).

## What needs a new app build

- Nothing for the greeting, menu, customer list or visit-type step (website + server).
- "Hey Easy" in the app (keyword spotter) and "Hey Siri, log a visit with Easy" (App Intent): yes, a new TestFlight build each.

## Order I suggest

1. Greeting, menu registry, nearby list with not-logged stops, visit-type step, one-story sorting, the short read-back and the name fixes (no app build).
2. Siri "log a visit with Easy" (app build).
3. "Hey Easy" in the app, after the licence price is known and false starts are measured.
