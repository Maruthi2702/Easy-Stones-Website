# Voice assistant v2: a two-way conversation that is easy to use (plan, 2026-12-19)

**Step 1 built 2026-12-19** (owner approved the claude.ai mockup "Voice assistant redesign mockup" as shown, including "yes, save it"
at the read-back); the pause is 2.5 s, not 1.5 s, because 1.8 s had cut people off before (`assistantFormat.test.ts`). No chime yet.
Rules: `docs/VOICE_ASSISTANT_RULES.md`.

Owner's ask (Krish, 2026-12-19): "Can it be 2 way conversation like how we are doing here with AI, so that it looks interactive" and
"re-design the AI for our app… best design and experience for our users… user friendly instead of making it hard". **Plan only — nothing
here is built.** It builds on what is live today (PR #13: on-phone recognition + server speech-to-text + Claude extract), described in
`docs/VOICE_ASSISTANT_RULES.md`.

## 1. What a rep goes through today (read from the code)

| Today | Why it feels hard |
|---|---|
| The assistant **never talks**. Questions ("Which customer?", "What happened? Say the notes.") appear only as text. | A rep walking to the truck or driving has to look at the phone after every sentence. It feels like a form, not a conversation. |
| After the rep stops talking it waits **5 seconds** of silence (8 s after "and", "um" or a short sentence) before sending (`PAUSE_MS`, `THINKING_PAUSE_MS` in `assistantFormat.ts`). | Long dead air after every answer. People think it broke and tap Done, or start talking again. |
| **Nine separate screens** swap in and out (listening, thinking, which one, question, check and save, search, type, error, saved). | Each answer replaces the whole sheet, so there is no sense of a back-and-forth or of what has been understood so far. |
| Picking between two look-alike customers, choosing a visit type and saving are **taps only**. | The rep has to stop talking and switch to tapping in the middle. |
| The check-and-save card is a list of rows; Save is a button. | Fine at a desk; slow on the move. There is no spoken read-back, so a misheard word is only caught by reading. |
| A failure shows its own screen ("Didn't catch that", "Something went wrong"). | Dead ends; the rep has to work out what to do next. |

What already works and stays: follow-up questions (code asks only what is missing, `nextQuestion`), the mic reopening after each
question, sound-alike customer matching, server speech-to-text with the company's names, "Claude only extracts, code decides",
no transcripts stored, one save path, Undo for 10 s, the form as the last fallback.

## 2. The recommended design: one conversation screen

```
┌──────────────────────────────────────┐
│  ✕                         🔊  (mute) │
│ ┌──────────────────────────────────┐ │
│ │ VISIT CARD  (fills in as you talk)│ │
│ │ Cascade Fabrication · Kent    ✓   │ │
│ │ Sample drop-off · Today       ✓   │ │
│ │ Notes: left 3 Moda Luxe boxes ✓   │ │
│ │ Follow-up: ··· waiting           │ │
│ └──────────────────────────────────┘ │
│                                      │
│  🟡 Got it, Cascade Fabrication in   │
│     Kent. When should you follow up? │
│                  "Friday, send a     │
│                   quote" 🗣️           │
│  🟡 Follow up Friday to send a quote.│
│     Save it?                         │
│                                      │
│        ( ◉ )   big mic button        │
│   Type instead          Save visit   │
└──────────────────────────────────────┘
```

- **One screen for the whole visit.** Top: the **visit card**, which fills in live as things are understood (a tick per field, a faint
  "waiting" on what's missing). Middle: the **conversation** — the assistant's lines and the rep's words as short bubbles, newest at the
  bottom, last few only. Bottom: **one big round mic button** that shows the state (listening = pulsing ring with the voice level,
  thinking = turning logo, speaking = sound wave), with **Type instead** and **Save visit** beside it. No screen ever swaps out; only
  the conversation grows and the card fills.
- **The assistant speaks every line out loud**, short and natural: "Got it, Cascade Fabrication in Kent. What kind of visit was it?"
  The same line is shown in the bubble, so it works muted too. A **mute button** in the corner, remembered on the phone (for when the rep
  is standing at a customer's counter).
- **Hands-free turn taking.** When the assistant finishes speaking, a soft chime plays and the mic opens by itself. A **1.5 s** pause
  after a finished-sounding sentence ends the turn (3 s after "and", "um", a comma); Done still sends at once. Tapping the mic while
  the assistant is speaking **cuts it off and listens** (interrupt by tap). Interrupting by voice is phase 3 (see risks).
- **Answer by voice or by tap, everywhere.** Two look-alike customers appear as two numbered choices in the conversation: "Which
  Cascade? The one in Kent or the one in Bellingham?" — say "Kent", "the first one", or tap. Visit types show as chips under the
  question and can be said. Every field on the card stays tappable to fix by hand.
- **Spoken read-back before saving.** When nothing is missing: "Cascade Fabrication, sample drop-off today, left three Moda Luxe
  boxes, follow up Friday to send a quote. Save it?" The rep can say **"yes" / "save it"**, **"change the notes to…"**, **"no, it was
  yesterday"**, or **"cancel"**, or tap Save visit. (Saving by voice changes today's "nothing is saved without a tap on Save" rule — see
  decision 2.)
- **Saved:** the assistant says "Saved", the sheet shrinks to the Saved bar with Undo for 10 s, and "Log another" starts the next one
  without closing.
- **Problems are one line in the conversation, never a dead end.** "Sorry, I didn't catch that — say it again, or type it."
  "I'm having trouble right now — I've put what you said into the visit form." Open the form is always one tap away.
- **What the assistant says is written by our code, not by the AI** (a new `assistantLines.ts`, tested): consistent, instant,
  free, and it can't make things up. Claude still only pulls fields out of what was said.

Desktop / tablet: the same screen as a centred card (the assistant is a phone feature today; nothing changes there).

## 3. Spoken replies: three ways, one recommended

| | **A. iPhone's own voice** (recommended) | B. OpenAI voice | C. Full live voice agent |
|---|---|---|---|
| How | `expo-speech` (Apple's built-in speech, "Enhanced" voices) plays the line on the phone | Server turns each line into audio (OpenAI TTS) and the phone plays it | A realtime model holds the whole conversation (OpenAI gpt-realtime / GPT-Live) |
| Sound | Clear, a little robotic; good with Apple's Enhanced voices | Most natural | Most natural, talks over you like a person |
| Delay before it starts | Almost none | About half a second to a second extra per line, more on a weak signal | Low, but needs a constant streaming connection |
| Works with weak or no signal | Yes | No — the line is shown silently | No |
| Cost | Free | Small. OpenAI lists gpt-4o-mini-tts at $12 per million audio-output tokens; a visit's spoken lines are about 15–20 seconds, so my estimate is well under a cent per visit. OpenAI's page marks that model as deprecated, so the model would be checked again before building. | OpenAI lists GPT-Live at $0.05 per active minute plus model charges, and gpt-realtime-2.1-mini at $10/$20 per million audio tokens |
| Fits our rules | Yes | Yes (the line is our text; audio not stored) | No: the AI would decide what to ask and when, the whole conversation streams to OpenAI, and our servers on Lambda can't hold a live connection |

**Recommendation: A now, built behind a small `speak()` seam so B can be swapped in later** if reps find Apple's voice too robotic.
C is not worth it for logging a visit: it gives up the safety rules (code decides, no transcripts) for a nicer voice.

## 4. How the conversation works in code

- **No new server state.** The server stays one turn at a time; the draft travels with each turn as today.
- **The state machine** (`assistantMachine.ts`) gets a `say` line on each state change (what to speak), a `speaking` sub-state, and
  voice answers in the pick and confirm states. Simple answers are understood by code without a server turn, like "skip" is today:
  yes / save it / no / cancel / first / second / a city that matches one of the choices / a visit-type name.
- **"Change …" at the read-back** is one server turn in a new correction mode (`asking: 'change'` in the contract): every field the rep
  actually says replaces the old value; everything else stays. Claude still only extracts.
- **What is spoken** comes from `assistantLines.ts` (new, tested): acknowledgement + question ("Got it, Cascade in Kent. What happened?"),
  the read-back, "Saved", the problem lines. A little variety ("Got it" / "OK" / "Thanks") so it doesn't sound canned.
- **Turn timing** (`assistantFormat.ts`): 1.5 s / 3 s instead of 5 s / 8 s, measured on the phone before settling.
- **The phone** (`mobile/`): the `Speech` bridge plugin gains `speak(text)`, `stopSpeaking()` and a `speakDone` event (expo-speech),
  plus `canSpeak` in its availability. It stops the recognizer before speaking, plays the line loud through the speaker (not the
  earpiece) or Bluetooth / CarPlay, then hands back for listening. Old app builds have no `speak`: the assistant works exactly as today,
  silently, with the new screen.

## 5. Files that change

| Area | Files |
|---|---|
| Contract (first, additive) | `src/utils/assistantContract.ts` — `speak`, `stopSpeaking`, `speakDone`, `canSpeak`; `asking: 'change'` |
| Phone app (needs a new build) | `mobile/package.json`, `mobile/app.json` (expo-speech), new `mobile/src/speech/voice.ts` (speaking + audio session, tested like `core.ts`), `mobile/src/host/handlers/speech.ts` |
| Website bridge | `src/features/voiceAssistant/speechPlugin.ts`, `speechDriver.ts` |
| Conversation | `assistantMachine.ts` (+ tests), new `assistantLines.ts` (+ tests), `useAssistant.ts` (speak → chime → listen; tap to interrupt; mute), `assistantFormat.ts` (pauses) |
| Screens | `AssistantSheet.tsx` reworked into one screen; new `views/ConversationView.tsx`, `views/VisitCard.tsx`, `views/MicButton.tsx`; `ConfirmView`, `ListenView`, `PickView`, `ProblemViews` folded in; `VoiceAssistant.css`; render tests |
| Server | `src/utils/assistantVisit.ts` (correction merge + prompt line), `src/routes/assistant.ts` (accept `change`) — no new table, no migration |
| Docs | `docs/VOICE_ASSISTANT_RULES.md`, `docs/VOICE_ASSISTANT_PLAN.md`, the CLAUDE.md section |
| Later, only for option B | new `POST /api/assistant/say` and an OpenAI TTS service; usage row counts its cost |

## 6. Build order

1. **Talks back + one screen** (website + new app build): spoken lines, chime, auto-listen, shorter pauses, tap to interrupt, mute,
   the conversation screen and live card. Biggest win.
2. **Answer by voice everywhere**: pick by "Kent" / "first", visit type by name, spoken read-back, "change …", and (if decision 2 is yes)
   "save it".
3. **Interrupt by voice and a nicer voice** if wanted: iOS echo cancellation (`iosVoiceProcessingEnabled`, iOS 17+) so the mic can stay
   open while it speaks; option B behind the same seam.

Each step ships behind the existing `use_voice_assistant` switch and is tried on Krish's phone (TestFlight) before anyone else.

## 7. Risks

- **The phone switching between speaking and listening.** iOS has to move the audio session from playing to recording each turn; done
  badly the first word is clipped or the voice comes out of the earpiece, quietly. Needs testing on a real iPhone with the speaker,
  AirPods and CarPlay. (expo-speech-recognition already sets "play and record, speaker by default".)
- **The assistant hearing itself.** Avoided in phases 1–2 by never listening while it speaks. Voice interrupt (phase 3) needs echo
  cancellation, which can lower the speaker volume.
- **Talking out loud in front of customers or in a quiet office.** Covered by the mute button and the text bubbles.
- **Driving.** Hands-free is safer than tapping, but saving by voice must only come after the full read-back, and nothing should need a
  look at the screen.
- **Noisy yards and showrooms.** The short pause can cut a rep off mid-sentence in noise; the 1.5 s is a starting point to tune.
- **App Store.** A new build with a new module (expo-speech) goes through TestFlight / review again.
- **Never tested on a real iPhone yet**, like the rest of the assistant.

## 8. Decisions for Krish (my suggestion in bold)

1. Voice: **the iPhone's own voice (free, instant, works offline)** / OpenAI's more natural voice (small cost, needs signal).
2. Saving by voice: **allow "yes / save it" after the full spoken read-back** / keep Save as a tap only.
3. Talking by default: **speak out loud, with a mute button remembered on the phone** / start muted.
4. Pause before a sentence counts as finished: **1.5 seconds, tuned on the phone** / keep 5 seconds.
