import { useEffect, useRef, useState } from 'react';
import { Check, ChevronRight, Loader2, Mic, Search } from 'lucide-react';
import { DatePicker } from '../../../components/shared/calendar/Calendar';
import { shiftDay } from '../../../components/shared/calendar/calendarDates';
import { LocationBlocked, LocationLine } from '../../location';
import { canSave, confirmRows, typeChoices } from '../assistantMachine';
import type { EditableField } from '../assistantMachine';
import { dayLabel, splitLastWord } from '../assistantFormat';
import type { Assistant } from '../useAssistant';
import { PhotosRow } from './PhotoParts';
import { EasyExtras } from './EasyViews';

export type EditTarget = EditableField | null;

/** The conversation shows this many of its newest lines (older ones scroll up). */
const SHOWN = 8;
const SKIPPABLE = new Set(['notes', 'outcome', 'followUp']);

/** The live words, the newest one lit. */
function LiveWords({ text }: { text: string }) {
  const { head, last } = splitLastWord(text);
  return <>“{head}<span className="va-last">{last}</span><span className="va-caret" aria-hidden="true" />”</>;
}

/** The one place a day is changed: Today / Yesterday in one tap, or any day from the shared calendar (never a native date input). */
function DayEdit({ a, onDone }: { a: Assistant; onDone: () => void }) {
  const today = a.state.today;
  const value = a.state.draft.visitDate || today;
  const set = (day: string) => { a.edit('visitDate', day); onDone(); };
  return (
    <div className="va-edit">
      <div className="va-choices">
        <button type="button" className={`va-choice${value === today ? ' is-on' : ''}`} onClick={() => set(today)}>Today</button>
        <button type="button" className={`va-choice${value === shiftDay(today, -1) ? ' is-on' : ''}`} onClick={() => set(shiftDay(today, -1))}>Yesterday</button>
      </div>
      <DatePicker id="va-day" value={value} max={today} today={today} onChange={(day) => day && set(day)} ariaLabel="Day of the visit" sheetTitle="Day of the visit" />
    </div>
  );
}

function TypeEdit({ a, onDone }: { a: Assistant; onDone: () => void }) {
  return (
    <div className="va-edit">
      <div className="va-choices" role="group" aria-label="Visit type">
        {a.types.map((t) => (
          <button
            key={t.name} type="button" className={`va-choice${a.state.draft.visitType === t.name ? ' is-on' : ''}`}
            onClick={() => { a.pickType(t.name as string); onDone(); }}
          >{t.label || t.name}</button>
        ))}
      </div>
    </div>
  );
}

/**
 * The visit, filling in as it is understood: a tick on each line that is known, a faint "waiting" on the rest. At the read-back
 * every line is a button that fixes it by hand.
 */
function VisitCard({ a, edit, setEdit }: { a: Assistant; edit: EditTarget; setEdit: (t: EditTarget) => void }) {
  const s = a.state;
  const confirming = s.phase === 'confirm' || s.phase === 'saving';
  const saving = s.phase === 'saving';
  const labelOfType = (name: string) => a.types.find((t) => t.name === name)?.label || name;
  const rows = confirmRows(s, labelOfType, (iso) => dayLabel(iso, s.today));
  const waitText = (field: string) => {
    if (s.phase === 'thinking') return 'Thinking…';
    if (field === 'customer' && s.phase === 'pick') return 'Which one?';
    return confirming ? 'Not mentioned' : 'Waiting…';
  };
  // The day is only "known" once something was said; before that it is just today's date by default.
  const known = (field: string, empty: boolean) => !empty && (field !== 'visitDate' || Boolean(s.draft.visitType || s.customer || s.draft.visitDate));
  const onRow = (field: string) => {
    if (saving) return;
    if (field === 'customer') { a.openSearch(); return; }
    setEdit(edit === field ? null : (field as EditableField));
  };
  return (
    <section className={`va-vcard${confirming ? ' is-ready' : ''}`} aria-label="The visit">
      <div className="va-vcard-head">
        <span className="va-vcard-title">{confirming ? 'Does this look right?' : 'Visit'}</span>
        <span className="va-vcard-state">{saving ? 'Saving' : confirming ? 'Ready to save' : s.phase === 'thinking' ? 'Thinking' : s.customer || s.draft.visitType ? 'Filling in' : 'Listening'}</span>
      </div>
      <div className="va-vcard-rows" role="list">
        {rows.map((r) => {
          const on = known(r.field, r.empty);
          const value = on ? r.value : waitText(r.field);
          return (
            <div key={r.field} role="listitem" className="va-vrow">
              {confirming ? (
                <button
                  type="button" className="va-vrow-btn" disabled={saving} aria-expanded={edit === r.field || undefined}
                  aria-label={`${r.label}: ${r.value || 'Not mentioned'}. Change`} onClick={() => onRow(r.field)}
                >
                  <span className="va-vrow-label">{r.label}</span>
                  <span className={`va-vrow-value${r.empty ? ' is-empty' : ''}`}>{r.value || 'Not mentioned'}</span>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              ) : (
                <div className="va-vrow-btn is-static">
                  <span className="va-vrow-label">{r.label}</span>
                  <span className={`va-vrow-value${on ? ' va-in' : ' is-empty'}`}>{value}</span>
                  {on && <Check size={16} strokeWidth={3} className="va-vrow-tick" role="img" aria-label="Understood" />}
                </div>
              )}
              {confirming && edit === 'visitType' && r.field === 'visitType' && <TypeEdit a={a} onDone={() => setEdit(null)} />}
              {confirming && edit === 'visitDate' && r.field === 'visitDate' && <DayEdit a={a} onDone={() => setEdit(null)} />}
            </div>
          );
        })}
        <PhotosRow a={a} />
      </div>
    </section>
  );
}

function TypeChoices({ a }: { a: Assistant }) {
  const [all, setAll] = useState(false);
  const shown = typeChoices(a.state, all);
  const more = typeChoices(a.state, true).length > shown.length;
  return (
    <div className="va-choices va-after" role="group" aria-label="Visit type">
      {shown.map((t) => (
        <button key={t.name} type="button" className="va-choice" onClick={() => a.pickType(t.name as string)}>{t.label || t.name}</button>
      ))}
      {more && <button type="button" className="va-choice va-choice-more" onClick={() => setAll(true)}>More types</button>}
    </div>
  );
}

/** Under the newest line: what can be tapped instead of said (a visit type, a card, a recent customer, Skip). */
function Extras({ a }: { a: Assistant }) {
  const s = a.state;
  if (s.phase === 'greeting' || s.phase === 'menu' || s.phase === 'customers') return <EasyExtras a={a} />;
  if (s.phase === 'pick') {
    return (
      <div className="va-after va-cards">
        {s.candidates.map((c, i) => (
          <button key={c.id} type="button" className="va-card va-in" style={{ ['--i' as string]: i }} onClick={() => a.pickCustomer(c)}>
            <span className="va-card-name"><b className="va-num">{i + 1}</b>{c.label}</span>
            <span className="va-card-city">{c.city || 'No city on file'}</span>
            {c.note && <span className="va-card-note">{c.note}</span>}
          </button>
        ))}
        <button type="button" className="va-btn va-btn-ghost" onClick={a.openSearch}>Neither, search for a customer</button>
      </div>
    );
  }
  if (s.phase !== 'ask') return null;
  if (s.asking === 'type') return <TypeChoices a={a} />;
  if (s.asking === 'customer') {
    return (
      <div className="va-after va-miss">
        {a.recent.length > 0 && (
          <div className="va-chips" aria-label="Your recent customers">
            {a.recent.map((c) => (
              <button key={c.id} type="button" className="va-chip va-chip-btn" onClick={() => a.pickCustomer(c)}>
                {c.label}{c.city ? ` · ${c.city}` : ''}
              </button>
            ))}
          </div>
        )}
        <button type="button" className="va-btn va-btn-ghost" onClick={a.openSearch}><Search size={16} aria-hidden="true" />Search by name</button>
      </div>
    );
  }
  if (s.asking && SKIPPABLE.has(s.asking)) {
    return <div className="va-after va-choices"><button type="button" className="va-choice" onClick={a.skip}>Skip</button></div>;
  }
  return null;
}

/** The conversation: the assistant's lines and the rep's words, newest at the bottom, the live words while the mic is open. */
function Conversation({ a }: { a: Assistant }) {
  const s = a.state;
  const box = useRef<HTMLDivElement>(null);
  const lines = s.log.slice(-SHOWN);
  const newestAi = [...lines].reverse().find((l) => l.who === 'ai');
  const live = s.mic === 'on' && s.partial.trim();
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [s.log.length, live, s.phase]);
  return (
    <div ref={box} className="va-convo va-scroll" aria-label="Conversation">
      <div className="va-convo-inner">
        {lines.map((l) => (l.who === 'ai' ? (
          <div key={l.id} className="va-say va-in">
            <span className="va-say-mark" aria-hidden="true">ES</span>
            <div className="va-say-text">
              {l.text && <span>{l.text} </span>}
              {l.q && (l === newestAi ? <h2 className="va-q va-say-q" id="va-question">{l.q}</h2> : <span className="va-say-q">{l.q}</span>)}
            </div>
          </div>
        ) : (
          <p key={l.id} className="va-you va-in" aria-label="You said">“{l.text}”</p>
        )))}
        {live && <p className="va-you is-live" aria-live="polite"><LiveWords text={s.partial} /></p>}
        <Extras a={a} />
      </div>
    </div>
  );
}

/** The big round button: what it does follows the moment — send what was said, cut the assistant off, or open a resting mic. */
function MicButton({ a }: { a: Assistant }) {
  const s = a.state;
  const busy = s.phase === 'thinking' || s.phase === 'saving';
  const hearing = s.mic === 'on' && !a.speaking;
  const resting = !busy && !a.speaking && s.mic !== 'on';
  const label = busy ? 'Working it out' : a.speaking ? 'Cut in and talk' : hearing ? 'Done talking' : 'Talk';
  return (
    <div className={`va-mic${hearing ? ' is-hearing' : ''}${a.speaking ? ' is-speaking' : ''}`}>
      {hearing && <span className="va-mic-ring" aria-hidden="true" />}
      <button type="button" className="va-mic-btn" aria-label={label} disabled={busy || (resting && !s.micPaused)} onClick={a.micTap}>
        {busy ? <Loader2 size={30} className="va-spin" aria-hidden="true" />
          : a.speaking ? <span className="va-wave" aria-hidden="true"><i /><i /><i /><i /></span>
            : <Mic size={32} aria-hidden="true" />}
      </button>
    </div>
  );
}

function caption(a: Assistant): string {
  const s = a.state;
  if (s.phase === 'thinking') return 'Working it out…';
  if (s.phase === 'saving') return 'Saving…';
  if (a.speaking) return 'Speaking… tap the mic to cut in';
  if (s.mic === 'on') return s.phase === 'ask' || s.phase === 'customers' ? 'Listening for your answer…' : s.phase === 'listening' ? 'Listening… tap the mic when you’re done' : 'Listening…';
  if (s.micPaused) return 'Tap the mic to talk';
  return 'Starting the mic…';
}

/**
 * The assistant on one screen (two-way voice, 2026-12-19; mockup: claude.ai artifact "Voice assistant redesign mockup"): the visit card
 * on top, the conversation under it, and one big mic with Type instead and Save visit beside it. Nothing swaps out between turns; the
 * conversation grows and the card fills.
 */
export default function ConversationView({ a, edit, setEdit }: { a: Assistant; edit: EditTarget; setEdit: (t: EditTarget) => void }) {
  const s = a.state;
  const confirming = s.phase === 'confirm' || s.phase === 'saving';
  const locationReady = a.locationReady;
  if (confirming && a.location.status === 'blocked' && !locationReady) return <LocationBlocked what="a visit" onRetry={a.location.retry} />;
  const canType = s.phase === 'listening' || s.phase === 'ask' || s.phase === 'pick' || s.phase === 'greeting' || s.phase === 'menu' || s.phase === 'customers';
  // Before a customer is being chosen there is no visit yet: the greeting and the menu show only the conversation.
  const chatting = s.phase === 'greeting' || s.phase === 'menu';
  return (
    <div className="va-convo-view">
      {!chatting && <VisitCard a={a} edit={edit} setEdit={setEdit} />}
      {confirming && <LocationLine location={a.location} />}
      <Conversation a={a} />
      <div className="va-dock">
        <p className="va-dock-caption">{caption(a)}</p>
        <div className="va-dock-row">
          {s.phase === 'confirm' || s.phase === 'saving' ? (
            <button type="button" className="va-btn va-btn-ghost va-dock-side" disabled={s.phase === 'saving'} onClick={a.openForm}>Open the form</button>
          ) : (
            <button type="button" className="va-btn va-btn-ghost va-dock-side" disabled={!canType} onClick={a.typeInstead}>Type instead</button>
          )}
          <MicButton a={a} />
          <button
            type="button" className="va-btn va-btn-main va-dock-side"
            disabled={!canSave({ ...s, phase: s.phase === 'confirm' ? 'confirm' : s.phase }, locationReady)} onClick={() => void a.save()}
          >Save visit</button>
        </div>
        {(s.phase === 'listening' || s.phase === 'greeting') && (
          <p className="va-fine">
            {a.recording
              ? 'Your voice is sent to be turned into words, so names come out right. The app doesn’t keep the recording.'
              : 'Your phone turns your voice into words. Easy only gets the words, never a recording.'}
          </p>
        )}
      </div>
    </div>
  );
}
