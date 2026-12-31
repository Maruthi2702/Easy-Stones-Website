# Voice assistant: rules and guidelines

The **voice assistant** lets a rep **log a visit by talking**: a round mic above the + (Dashboard, Customers; the
Sales Planner is the Dashboard's Calendar tab). It has two halves, so this file is organised by **flow and
screen**: the **conversation** (the sheet the rep sees), **the server turn**, **saving**, **the failure ladder**,
and the admin page **Admin → Voice Assistant** (**Words · Usage · Speech test**). Code: screens
`src/features/voiceAssistant/` (pure state machine `assistantMachine.ts`, `VoiceAssistantButton`, `AssistantSheet`,
`useAssistant`, `speechDriver.ts` over `speechPlugin.ts`, `views/`), admin `src/features/voiceWords/`, speech test
`src/features/voiceTest/`, rules `src/utils/assistantVisit.ts` / `assistantContract.ts` / `soundAlike.ts`, server
`src/routes/assistant.ts` at `/api/assistant`, phone side `mobile/src/speech/`.

**How to use this file.** Before adding, changing or removing anything here, read "Rules that never change", the
heading of the flow you are touching, then check the change against each "never / always / only" line. If the diff
makes a line false, fix the line in the same commit. **Change `src/utils/assistantContract.ts` first, additively**,
and say so in the commit: the website, the phone app and the server all agree on it.

**Source of truth.** This file is the by-flow reading of the "Voice assistant: log a visit by talking" section of
`CLAUDE.md`, plus `docs/VOICE_ASSISTANT_PLAN.md` (principles, build order, architecture), the contract and the
feature folders. `CLAUDE.md` has the dates and owner quotes; if the two disagree, `CLAUDE.md` wins and this file
is fixed. Design canvas at the end.

Standing rules that apply here too: push to `main` only when told; **`visits.by_voice` is in the visit schema, so
migration `0042_voice_assistant` is applied on Render before a push** that needs it, and the Lambdas are deployed
after server changes; ≥ 90 % coverage per pushed source file; Postgres only; **nothing here has been run on a real
iPhone or in a real browser**: say so in every answer about it.

---

## Rules that never change

- **Claude only extracts; code decides.** Haiku fills fields from the words (`assistantVisit.ts` schema, prompt,
  `cleanSpokenVisit`, `mergeSpokenVisit`; `visitExtract.ts`: 8 s timeout, one retry, a breaker after 3 failures, **no
  tools**, instruction block cached). **What to ask next is `nextQuestion`** (customer → visit type → notes →
  outcome → follow-up, only the ones that visit type uses and that weren't skipped) and **the customer is ranked by
  sound** (`soundAlike.ts` over the shared customer list). **Only the person's tap picks a customer.** Never let the
  model choose a customer, a type or the next question.
- **A tap always wins over what was heard**: a picked customer, a chosen type, an edited field.
- **Nothing is saved without Save on the confirm card.** Cancel works from every state.
- **No transcripts stored, ever** (owner, 2026-11-27). The words and the draft are never stored or logged; each turn
  writes **one structured log line** (who, ok, reason, ms, model, token counts) and **one usage row** (user + day →
  turns, failures, tokens, cost). Never add the text to a log line, a table, an error message or an analytics event.
- **The visit is saved by the one existing path** (`handleSaveVisit`, its own `_id` so a repeat can't double it, the
  location reading), now with `byVoice: true`. Never build a second save route for voice.
- **`byVoice` is kept only from a login holding `use_voice_assistant`**; the server ignores it from anyone else.
  Visit answers carry `byVoice: boolean`, and the visit shows "logged by voice".
- **A draft from a client is only text**: the server re-cleans it (`cleanSpokenVisit`) before merging. After a
  question only the **asked** field is replaced, and only by something actually said; every other field is filled
  only when it was empty, so a muffled or wandering answer never wipes what was agreed.
- **Invisible until switched on.** The button shows only with `use_voice_assistant`, an add-visit right **and** a
  phone whose app build has the Speech plugin: **a browser, and iOS builds 13–16, show nothing**.
- **Two switches** (Users & Roles → Voice assistant): `use_voice_assistant` (admin; director and manager given once)
  and `manage_voice_words` (admin). Every route checks one: `/turn` and `GET /words` need *use*; `/voice-words` and
  `/usage` need *manage* (403 with a plain message otherwise). Never hand-type a permission string: they are
  constants in `assistantContract.ts`.
- **Limits** (`assistantContract.ts`, Postgres rate-limit store): **10 turns a minute and 40 a day per person**
  (429, with `retryAfterSeconds`); body **2,000 characters**; `HINTS_MAX` 100 on-device hints; **503 without
  `ANTHROPIC_API_KEY`**, and the screen then offers typing. A turn with nothing readable in it (no letters or digits)
  answers `empty` **without asking Claude or counting against the day**.
- **Server speech-to-text (2026-12-19)** is on only when the server has `OPENAI_API_KEY` (`GET /words` says `cloudSpeech`) **and** the
  app build can record (`canRecord`, builds from 2026-12-19). Then the phone records the turn (one file, `assistant-turn.wav`, written
  over every turn, 16 kHz 16-bit mono) and `POST /turn` carries it as `audio` (base64, ≤ `AUDIO_BYTES_MAX` 2.5 MB, one of `AUDIO_TYPES`)
  with `hints` (≤ 100: this rep's recent customers, then the company's words). The server hears it first
  (`src/services/speechToText.ts`: 10 s timeout, one retry, the same breaker) and passes **its** words to Claude, answering them as
  `heard` (they replace the phone's in the quote and in Notes if the form opens). **The phone's own words are always the fallback**:
  no key, an old build, a failed call or nothing heard → exactly the old behaviour. A recording sent to a server without the key is
  ignored. The audio is **never stored or logged**; the log line adds only where the words came from (`stt`), the time and the seconds,
  and the day's cost adds the recording at list price (`TRANSCRIBE_USD_PER_MINUTE`). The listening screen says the voice is sent.
- **A failed turn costs the rep nothing**: usage is written before answering, and if it can't be written the turn
  still answers. "Didn't hear anything" (`empty`) is not the service failing.
- **Two-way voice (2026-12-19, owner's go-ahead on the mockup "Voice assistant redesign mockup").** The assistant SPEAKS its lines
  in the phone's own voice (expo-speech, `mobile/src/speech/voice.ts`; free, works offline) and shows them as a conversation. **What it
  says is written by code** (`assistantLines.ts`, tested), never by the AI. **It never listens while it speaks** (the hook keeps the mic
  shut until a line is over; the phone's plugin also stops one for the other). A tap on the mic while it speaks cuts it off and
  listens. A **mute** button (shown only when the app can speak) is remembered on the phone (`assistant.muted`); muted, the lines still
  show. An app build without the voice (`canSpeak` missing) works exactly as before, silently.
- **Saving by voice** is allowed only at the read-back, after the whole visit was said: a plain "yes / save it" (`isSaveWords`, decided by
  code, never the AI) presses Save — with the location reading in, else it says so and waits for the tap. "Cancel" closes without
  saving. Anything else said there is a **correction** turn (`asking: 'change'`): every field it names replaces the old one
  (`FIELDS_ASKED.change`); one that can't be read goes back to the card with a line asking to say it again or tap.
  A lone "ok", "sure", "good", "done" or "great" never saves (someone nearby may have been answered); it takes "yes", "yeah",
  "save it", "correct", "looks good", "that's right" or "go ahead". Words that change nothing (chat to someone else) rest the mic with
  "I didn't hear a change." instead of reading the visit again, and so do two corrections in a row that can't be read, so background talk
  never loops. Closing the sheet stops the voice mid-line; "Add another" keeps the conversation and starts a fresh visit.
- **"Which one?" by voice** picks a card only when the words fit exactly one (`matchCandidate`: its city, a name part only it has, or its
  order — "the first one"). A muddle never picks: it asks once more, then asks for a tap.
- **Read visit types from the database** (`useVisitTypes()`; the shown types in the managers' order go into the
  machine as `types`). Never name a visit type in this module.

---

## The conversation (the sheet)

Phases (`assistantMachine.ts`, pure, no React, no network; every transition and failure is in
`assistantMachine.test.ts`): **idle → permission → listening → thinking → pick | ask | confirm → saving → saved**,
with **error**, **typing** and **search** off to the side.

- **Open** checks availability and microphone permission first. Not available → the error screen
  (`turn-failed / unavailable`); permission denied → "permission-denied" error; undetermined → the permission
  prompt, then listening.
- **One screen** (2026-12-19): the visit card on top (fills in as it is understood, a tick per line; at the read-back each line is a
  button that fixes it), the conversation under it (`views/ConversationView.tsx`, the newest assistant question is the sheet's
  heading), and one big mic between Type instead / Open the form and Save visit. Permission, typing, search and problems keep their own
  views. A sentence counts as finished after **2.5 s** of quiet (4.5 s after "and", "um", a comma or only a few words; `PAUSE_MS`) —
  never back to the 1.8 s that cut people off.
- **Listening** shows the live words; the mic stops by itself (**20 s of quiet, 60 s total**).
  The iPhone recognizes on the phone; **chunks are joined** (`addResult`) because iOS starts a new chunk after every
  pause and a closing report can be empty — that twice wiped the text in the speech test, so never replace the words
  with a chunk.
- **Thinking** is one turn to `POST /api/assistant/turn`. The first turn has no `draft`; a later turn answers a
  question and carries the draft so far plus `asking`. `today` is the person's local day; the server accepts it only
  within a day of its own clock.
- **Which one?** (`pick`): sound-alike customer cards (name, city, a line of who owns it / which branch). A clear
  match is taken without asking; a near match asks; **no match** → search the customer list, then **Add customer**.
- **Ask one**: one question at a time, with the words from `QUESTION_TEXT` ("Which customer?", "What kind of visit
  was it?", "What happened? Say the notes.", "What was the outcome? Say “none” to skip.", "When should you follow up,
  and on what?"). A visit type is offered as **up to 4 choices** (`TYPE_CHOICES_SHOWN`) plus a way to see the rest.
  Skipping a question puts it in `skipped` so it isn't asked again.
- **Confirm**: the card shows every field; each of visit type, date, notes, outcome, follow-up and follow-up date
  (`EditableField`) can be edited by hand. Save is the only way on.
- **Saved**: a bar with **Undo for 10 s** (`UNDO_WINDOW_MS`). Undo working / failed / expired are states, not
  silent. After saving the visit shows on the customer at once (the visit-save rules in `CLAUDE.md`).
- **Typing** is always available as the other way in (same turn route, same merge).

---

## The failure ladder

Each step is a state the screen handles (never a blank sheet):
1. **No Speech plugin** → the button is hidden.
2. **Permission denied** → says so and points to Settings.
3. **Nothing heard / "didn't catch that"** → retry, at most **2** (`MAX_RETRIES`); the phone's recognizer code is
   shown small so a problem can be told apart.
4. **Claude down, refused, unreadable, busy, over the limit** → the **Add visit form opens with everything said so
   far in Notes** (`said`). The rep never loses the words.
5. **No customer match** → search, then Add customer.

Server answers: `TurnResponse` is `{ ok: true, draft }` or `{ ok: false, reason, message }` with reason `empty |
refused | unreadable | failed | busy`; 429 limit; 503 no key; 403 not switched on.

---

## Admin → Voice Assistant

Opens for `manage_voice_words` only, whatever the role is called (nav `voice_assistant`; start-up gave the admin role the switch once); the server checks too. Three tabs:

**Words** — the list the assistant is taught from (`voice_words`: **heard → meant**, a kind: stone · brand ·
branch · business · slang · customer · other, active, note).
- **Hide, don't delete** is the default (a hidden word leaves the glossary and the phone's hints but stays on the
  list); Delete asks first ("Delete word").
- `heard` is **unique, case-insensitive** (409 on a duplicate). A **paste dialog** adds many at once.
- **Seeded once** from `voiceWordsSeed.ts` into an **empty** table only; editing the list afterwards never re-seeds.
- Search, a Show filter (shown / hidden / all), a Kind filter, the round gold + (Add word). The phone's cached hints
  go stale by `version` (`GET /api/assistant/words`).
- **Four layers of word accuracy** are in the plan (on-device hints, the glossary in the prompt, sound-alike
  customers, the reps' own edits): this list feeds the first two.

**Usage** — per month (‹ ›, can't go past this month): turns, failures, tokens, cost, and **By person**. **Counts and
cost only, never text.**

**Speech test** — the old Voice Test page (`easysurfaces://speech-test` still opens it): a way to check what the
phone's recognizer hears. Don't remove it; it is how a bad microphone is told apart from a bad extract.

---

## On a phone

The assistant **is** a phone feature (the iPhone app only). The sheet is pinned to the screen and the keyboard covers
its bottom — follow "Phones: pop-ups, sheets and the iPhone keyboard" in `CLAUDE.md` (no `visualViewport` sizing,
cover the whole screen, a drag outside the list moves nothing, 16px text boxes). The button sits **above the round +**
(`DashboardAddButton`).

---

## Not built / not verified

- **Never run on a real iPhone or in a real browser.** Check: the keyboard with the sheet open, the button above the
  +, joining speech across a pause, Undo after saving, noisy rooms, 100 hints on-device, the 20 s / 60 s auto-stop.
- **Spoken comparison** (`scripts/voice-audio-test.ts`, the 28 invented sentences in `scripts/voiceTestCases.ts`,
  route A = a recognizer's words → Haiku, route B = audio straight to Gemini) has **not been run with a real Gemini
  key or real recordings**; the Apple reader needs macOS Speech Recognition granted once.
- The two-way voice (2026-12-19) has **never run on a real iPhone**: check that a line plays loud through the speaker with the ring
  switch on silent, through AirPods and CarPlay; that the first word after a line isn't clipped and the mic doesn't hear the line; the
  2.5 s pause in a quiet room and a noisy yard; "yes, save it" and a correction at the read-back. Needs a new app build (expo-speech).
- Server speech-to-text (2026-12-19) has **never been tried with a real key, a real recording or a real iPhone**: check that
  `expo-speech-recognition` writes the 16 kHz WAV on iOS, that `audioend` comes, the size and speed of a minute-long turn over the
  bridge, and the names against the phone's own words.
- Not built: a manager heads-up, calls and resources by voice, learning from reps' fixes, spoken commands, and the canvas's "On site · 0.1 mi" line on the confirm card (the server computes it
  after the save).
- The extra rules in the plan (build order A–E) are the roadmap; nothing beyond Phase 0 is promised here.

---

## Where the rules live

| What | Where |
|---|---|
| The contract (types, switches, limits, routes, Speech plugin) | `src/utils/assistantContract.ts` — change first |
| What is asked, merged, cleaned | `src/utils/assistantVisit.ts` (`nextQuestion`, `mergeSpokenVisit`, `cleanSpokenVisit`) |
| Customer by sound | `src/utils/soundAlike.ts` |
| The conversation | `src/features/voiceAssistant/assistantMachine.ts` (tested) |
| What the assistant says | `src/features/voiceAssistant/assistantLines.ts` (tested) |
| The phone's voice | `mobile/src/speech/voice.ts` (tested), `expoVoice.ts`, bridge calls `speak` / `stopSpeaking` |
| The turn, words, usage routes | `src/routes/assistant.ts` |
| Claude call | `visitExtract.ts` |
| Server speech-to-text | `src/services/speechToText.ts`, rules `src/utils/speechToTextRules.ts` |
| Words / Usage / Speech test | `src/features/voiceWords/`, `src/features/voiceTest/` |
| Phone speech | `mobile/src/speech/`, bridge plugin `Speech` |
| Tables | `voice_words`, `assistant_usage`, `visits.by_voice` (migration `0042`) |

Design canvas: claude.ai artifact **Voice Assistant — Log a Visit** (https://claude.ai/artifact/JLgHcE1NCdLBCJfj9cbZ8i).

## Photos on a voice visit (2026-12-20)

- The visit card has a **Photos** row with **Add photos** (`views/PhotoParts.tsx`, rules `visitPhotos.ts`, tested). It opens the **Add photos
  sheet**: Take a photo (camera), Choose photos (several), Attach a PDF or file. The iPhone's own camera and library open, so no new app build.
- The mic is shut and the voice stops while the sheet is open (`picking`); words already said are sent first. Closing it listens again where a
  question waits, and leaves a resting mic resting.
- Photos are made smaller on the phone and upload at once (`host.uploadPhoto`, the same `/api/customers/visit-attachments` as the form). Save waits
  for any still going up; one whose upload failed is saved as the file itself, which the server stores (the form's own rule). Up to 25 MB each,
  photos and PDFs only; a refused file gets a note under the row.
- **After saving**, the saved bar's **Add photos** puts more on the visit just saved through the ordinary edit route (`host.addPhotos`, the whole
  list, stored links first). It shows only for a login that may edit its own visits (`canModifyVisit`), and the bar stays up while they go on.
- Saying "add a photo" (a short ask, `isPhotoWords`) sends no turn: Easy says "Tap Add photos on the card to take one." and the button glows,
  because an iPhone won't open the camera without a tap. "Open the form" carries the photos into the Add visit form.
- The assistant is called **Easy** on screen (header, button, mute and problem texts). Not verified on a real iPhone: the camera from the web view,
  HEIC photos, a slow upload on cell signal.

## Easy's full flow and offline mode (2026-12-20)

Design written first: `docs/VOICE_ASSISTANT_EASY_ARCHITECTURE.md` (components, latency budget, offline sync, failure modes, test plan).

- **Greeting** (`easyFlow.ts`, code-written, no network): "Hey Krish, how's your day going?" the first open of the day, "Hi Krish, what's next?"
  later that day (`easy.greeted.<user>` in localStorage). Visits waiting from no signal are said first. Small talk gets one line back
  ("Glad to hear it."), then the **menu** from the actions registry `EASY_ACTIONS` (today only Log a visit). First words that already tell
  the visit ("log a visit at Summit, we dropped samples") skip the small talk and the menu (`readOpening`).
- **Which customer**: `GET /api/assistant/nearby` (`src/utils/easyNearby.ts`, tested), loaded while Easy says hello: today's stops not logged
  (for a tracked rep: a stay of 10+ minutes within 150 m of a customer in the last 3 hours, no visit there today) first, then up to 5 nearest
  customers the rep may see (the Route Planner's pins cache and scope, `scopedPins`), rooftop/street precision only, within 25 miles. A box
  around the point rules most pins out before any distance is worked out. No location or no answer: the rep's recent customers. Picked by
  number, place, name (ranked on the phone, `rankBySound`) or tap; a name the phone can't place goes to the server; "Someone else" searches.
- **Visit type**: the managers' types (Admin → Visit Types) as chips, the first three said; a spoken label is matched on the phone
  (`matchTypeWords`), else the server.
- **The story**: "Go ahead, tell me how it went." One turn with `asking: 'story'`; the server tells Claude the chosen type's fields and keeps
  only those (`typeFieldsLine`, `keepTypeFields`). After it, only a REQUIRED missing field is asked (a follow-up that is 'always'); empty notes
  keep the rep's own words. The read-back is short (`gist`: the outcome, else the notes' first 12 words).
- **Saving**: the visit's id is chosen when the visit starts (`newVisitId`, `state.visitId`) and sent as `_id`; `handleSaveVisit` keeps a
  caller's 24-hex id, so a retry or replay answers "already saved". After saving: "Log another one nearby?" with the same list minus that customer.
- **Name cleanup** (`src/utils/nameFix.ts`, server): before Claude, a phrase that sounds like exactly one catalog product name (products
  table) or one of the rep's customer hints is replaced; never on a tie, never on a filler-word edge, never a phrase on the admins' heard list.
  Catalog names also join the recognizer hints (after the admins' words, ≤100). The log line counts `namesFixed`, never words.
- **No signal** (`easyOutbox.ts`, `useEasyOutbox.ts`): a turn failing with `network` keeps the words as TEXT in localStorage per person
  (`easy.outbox.<user>`, ≤20, never audio) with the visit id, customer, type and reading. Sent one at a time when Easy opens, when the phone
  says it's online, and every minute while showing (backoff 1 → 30 min otherwise; a 60 s lease covers an app closed mid-send). Sending only
  FILLS the card; the rep checks it ("Check the waiting visit") and taps Save, under the kept id and reading. A full outbox opens the form.
- `host.easy === false` turns all of this off (the assistant as before). No new app build; the server parts need the Lambdas redeployed.

### Fixes after Krish's test on build 23 (2026-12-20)

- **The visit types reach the open sheet** (`TYPES` event in `assistantMachine.ts`, fed by `useAssistant.ts`): Easy could open before
  Admin → Visit Types had loaded, and the sheet kept the empty list for the whole visit, so a story that found the type still asked
  "What kind of visit?", the card stayed "Filling in" and Save stayed dim. Now the list goes to the sheet whenever it lands or changes; a
  turn waiting on the type moves to the read-back the moment the list arrives, and a list that failed to load is asked for again on open.
- **A story told at "What kind of visit?"** (8 words or more, no type matched on the phone) is sent as the story (`asking: 'story'`), so
  notes, outcome and follow-up are sorted; the type is asked after it only if the story didn't name one. Short answers are still type answers.
- **Outcome and follow-up stay the rep's words** (`src/utils/spokenGrounding.ts`, tested, run on the server in `cleanSpokenVisit`): Claude
  also returns the exact words each came from (`outcomeSaid`, `followUpSaid`). Code checks the quote is really in what was said and every
  meaningful word of the tidied field is in the quote; otherwise the rep's own words are used ("I need to call them…" → "Call them…"), and
  a field with nothing said behind it is left empty. No second AI call. Notes are not checked this way (they are a longer tidy).
- **A day of the month said with the follow-up is its date** ("on the 27th", "January 5th": the next such day from today), over a date
  worked out from "next week". A bare number ("27 slabs") or a year ("2027") is never a day; two different days said is not clear, so
  Claude's date stands. "Next week" with no day is the Monday of next week (prompt).
- **Screen layout** (`VoiceAssistant.css`, pinned by `voiceAssistantLayout.test.ts`): the header is one line (a long customer name ends
  in "…", whole in its title and on the card; the sound button is the speaker icon alone, crossed out when muted, and the ✕ is the form template's `.fm-close`, Krish 2026-12-20); the visit card gives way and
  scrolls inside itself so the conversation keeps at least 150px and Easy's question always shows; a long value shows four lines (a tap
  opens all of it); the first Add photos button is a 44px row; the logo pulses while Easy works instead of turning edge-on (it showed as a
  thin sliver and read as another logo). Not seen in a real browser or on a real iPhone yet.
- Not fixed: the speech-to-text's own slips ("Me the customer" for "Met the customer"); Claude still tidies them in the notes.

### Fixes from the story tests (2026-12-31, server and website only, no app build)

Made-up visit stories with the model's answers written down (`src/utils/easyStories.test.ts`; no live model call) run through what the
turn route does. What they found and how it is handled now:

- **Name cleanup never puts in the wrong name or loses a word** (`nameFix.ts`): a phrase with fewer words than a name is that name only
  when it is the name run together with most of its letters ("kalakata" is not "Calacatta Wow", whose "w" is silent in the sound key); a
  longer name doesn't block a shorter one that was said in full; a phrase never runs across a comma or full stop, and a phrase with more
  words than a name is only the name split up (no one-letter word, about as many letters), so "Calacatta Venato, I need…" and "smith
  grant it today" keep their "I" and "today". A one-word name that is an everyday word ("shadow", "crystal clear", "olympic size") is
  left as said. Two names that sound alike (Calacatta Mia / Calacatta Umi) are still left as said.
- **A dropped "not" is caught** (`spokenGrounding.ts`, `hasNegative`): when the quote has "not", "won't", "no"… and the tidy doesn't, the
  rep's words are used ("not interested" no longer becomes "Interested"). "No wait", "no actually" are self-corrections, not negatives.
- **"None" is empty** (`saysNothing`): an outcome or follow-up that only says there is nothing ("None", "No follow-up needed", "N/A") is
  "", and a follow-up day that came with "no follow-up" goes too. "Not interested" is still an outcome.
- **An ordinal that counts a thing isn't a day**: "the 2nd kitchen", "the 3rd floor" no longer set the follow-up to the 2nd / 3rd; a day
  with a word a day is followed by ("the 27th to check", "the 5th in the morning", "the 9th Friday") still is.
- **A correction can take a field off** ("there's no outcome", "remove the follow-up"): Claude lists it in `removed` (schema field, only
  notes / outcome / followUp); the server keeps it only for `asking: 'change'` and only when the rep's words both say to take something
  off and name that field (`removedFields`), then empties it (`withoutFields`; a follow-up with its day). The screen doesn't ask for a
  field the rep just took off (`skipped`). Before, an empty answer never replaced, so "take off the follow-up" changed nothing.
- Not covered by code (the model's own judgement, untested without a live key): two stops in one story (one customer is picked, both go in
  the notes; the rep picks on the card), and which of two corrected days ("the 5th, no wait the 8th") is meant.
