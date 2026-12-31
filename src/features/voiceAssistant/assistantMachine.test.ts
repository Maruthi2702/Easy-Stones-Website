import { describe, expect, it } from 'vitest';
import { EMPTY_SPOKEN_VISIT } from '../../utils/assistantVisit';
import type { SpokenType, SpokenVisit } from '../../utils/assistantVisit';
import {
  assistantReducer, canRetry, canSave, confirmRows, formPrefill, initialState, isSkipWords, isSpinning, MAX_RETRIES, mustOpenForm,
  questionText, saveValues, typeChoices, undoLeftMs, UNDO_WINDOW_MS, wantsMic
} from './assistantMachine';
import type { AssistantEvent, AssistantState, Candidate, Phase } from './assistantMachine';

const TYPES: SpokenType[] = [
  { name: 'Unscheduled in Person Sales Call', label: 'Unscheduled sales call', active: true, fields: { notes: true, outcome: true, followUp: 'optional' } },
  { name: 'Scheduled in Person Sales Meeting', label: 'Scheduled sales meeting', active: true, fields: { notes: true, outcome: true, followUp: 'optional' } },
  { name: 'Resource Placement', label: 'Resource placement', active: true, fields: { notes: true, outcome: false, followUp: 'none' } },
  { name: 'Formal Presentation', label: 'Formal presentation', active: true, fields: { notes: true, outcome: true, followUp: 'always' } },
  { name: 'Remote Call', label: 'Remote meeting / call', active: true, fields: { notes: false, outcome: false, followUp: 'none' } },
  { name: 'Hidden Type', label: 'Hidden', active: false }
];
const KENT: Candidate = { id: 'c1', label: 'Smith Granite', city: 'Kent' };
const TACOMA: Candidate = { id: 'c2', label: 'Smith Granite', city: 'Tacoma' };
const draft = (patch: Partial<SpokenVisit> = {}): SpokenVisit => ({ ...EMPTY_SPOKEN_VISIT, ...patch });
const TODAY = '2026-11-28';

const run = (events: AssistantEvent[], from: AssistantState = initialState) => events.reduce(assistantReducer, from);
const open = (permission: 'granted' | 'denied' | 'undetermined' = 'granted', available = true): AssistantEvent =>
  ({ type: 'OPEN', today: TODAY, types: TYPES, available, permission });
const clear = (c: Candidate = KENT) => ({ verdict: 'clear' as const, candidates: [c] });

/** Gets to "thinking" after one spoken sentence. */
const thinking = (sentence = 'Log a visit at Smith Granite') => run([open(), { type: 'DONE', text: sentence }]);
/** A complete visit on the confirm card. */
const confirm = () => run([
  { type: 'TURN_OK', draft: draft({ customerQuery: 'Smith Granite', visitType: TYPES[0].name, notes: 'Dropped samples', outcome: 'Wants a quote' }), rank: clear() }
], thinking());

describe('opening', () => {
  it('opens listening when the microphone is already allowed', () => {
    const s = run([open()]);
    expect(s.phase).toBe('listening');
    expect(s.today).toBe(TODAY);
    expect(s.types).toBe(TYPES);
    expect(wantsMic(s)).toBe(true);
  });
  it('asks for permission first when the phone has not been asked', () => {
    const s = run([open('undetermined')]);
    expect(s.phase).toBe('permission');
    expect(run([{ type: 'PERMISSION_RESULT', granted: true }], s).phase).toBe('listening');
    const denied = run([{ type: 'PERMISSION_RESULT', granted: false }], s);
    expect(denied.phase).toBe('error');
    expect(denied.error).toEqual({ kind: 'permission-denied' });
  });
  it('says so when the microphone is already turned off', () => {
    const s = run([open('denied')]);
    expect(s.phase).toBe('error');
    expect(s.error?.kind).toBe('permission-denied');
    expect(mustOpenForm(s)).toBe(false);
  });
  it('has nothing to offer without the plugin: the ordinary form is the way', () => {
    const s = run([open('granted', false)]);
    expect(s.phase).toBe('error');
    expect(s.error).toEqual({ kind: 'turn-failed', why: 'unavailable' });
    expect(mustOpenForm(s)).toBe(true);
  });
  it('ignores a second OPEN while it is already open', () => {
    const s = run([open()]);
    expect(assistantReducer(s, open('denied'))).toBe(s);
  });
});

describe('listening and thinking', () => {
  it('shows the live words, then sends them when the person is done', () => {
    let s = run([open(), { type: 'MIC', on: true }, { type: 'PARTIAL', text: 'log a visit at smith' }]);
    expect(s.partial).toBe('log a visit at smith');
    expect(s.mic).toBe('on');
    s = run([{ type: 'DONE', text: 'log a visit at smith granite' }], s);
    expect(s.phase).toBe('thinking');
    expect(s.heard).toBe('log a visit at smith granite');
    expect(s.said).toEqual(['log a visit at smith granite']);
    expect(s.partial).toBe('');
    expect(s.turns).toBe(1);
    expect(isSpinning(s)).toBe(true);
    expect(wantsMic(s)).toBe(false);
  });
  it('spins only while hearing or working', () => {
    expect(isSpinning(initialState)).toBe(false);
    expect(isSpinning(run([open()]))).toBe(true);
    expect(isSpinning(confirm())).toBe(false);
  });
  it('ignores words that arrive in another state', () => {
    const s = run([open(), { type: 'DONE', text: 'log a visit' }]);
    expect(s.phase).toBe('thinking');
    expect(assistantReducer(s, { type: 'PARTIAL', text: 'x' })).toBe(s);
    expect(assistantReducer(s, { type: 'DONE', text: 'x' })).toBe(s);
  });
});

describe('the recognizer failing', () => {
  it('a refused permission shows the steps to turn it on', () => {
    const s = run([open(), { type: 'MIC', on: true }, { type: 'MIC_FAILED', denied: true }]);
    expect(s.phase).toBe('error');
    expect(s.error).toEqual({ kind: 'permission-denied' });
    expect(s.mic).toBe('off');
  });
  it('any other failure is "didn\'t catch that" with a retry', () => {
    const s = run([open(), { type: 'MIC_FAILED', denied: false }]);
    expect(s.error).toEqual({ kind: 'nothing-heard' });
    expect(canRetry(s)).toBe(true);
  });
  it('is ignored when nothing is listening', () => {
    const s = run([open(), { type: 'DONE', text: 'log a visit' }]);
    expect(assistantReducer(s, { type: 'MIC_FAILED', denied: true })).toBe(s);
  });
  it('at the read-back a failed mic only rests it (the card and Save stay); a refused permission still shows the steps', () => {
    const s = confirm();
    const rested = assistantReducer(s, { type: 'MIC_FAILED', denied: false });
    expect(rested.phase).toBe('confirm');
    expect(rested.micPaused).toBe(true);
    expect(assistantReducer(s, { type: 'MIC_FAILED', denied: true }).phase).toBe('error');
  });
});

describe('what comes back', () => {
  it('a clear customer and a complete visit go straight to the confirm card', () => {
    const s = confirm();
    expect(s.phase).toBe('confirm');
    expect(s.customer).toEqual(KENT);
    expect(s.asking).toBeNull();
    expect(canSave(s, true)).toBe(true);
    expect(canSave(s, false)).toBe(false);
  });
  it('two customers that sound alike ask "Which one?"', () => {
    const s = run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'Smith Granite' }), rank: { verdict: 'ambiguous', candidates: [KENT, TACOMA] } }], thinking());
    expect(s.phase).toBe('pick');
    expect(s.candidates).toEqual([KENT, TACOMA]);
    expect(s.customer).toBeNull();
    // A tap picks; the next missing piece is asked.
    const picked = run([{ type: 'PICK_CUSTOMER', customer: TACOMA }], s);
    expect(picked.customer).toEqual(TACOMA);
    expect(picked.phase).toBe('ask');
    expect(picked.asking).toBe('type');
    expect(picked.candidates).toEqual([]);
  });
  it('no customer match asks for the customer, remembering what was heard', () => {
    const s = run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'smith grant it' }), rank: { verdict: 'none', candidates: [] } }], thinking());
    expect(s.phase).toBe('ask');
    expect(s.asking).toBe('customer');
    expect(s.customerMiss).toBe('smith grant it');
    expect(questionText(s)).toBe('I didn’t catch the customer');
  });
  it('no customer said at all asks "Which customer?"', () => {
    const s = run([{ type: 'TURN_OK', draft: draft({ notes: 'dropped samples' }), rank: null }], thinking());
    expect(s.asking).toBe('customer');
    expect(s.customerMiss).toBe('');
    expect(questionText(s)).toBe('Which customer?');
  });
  it('asks the visit type when it was not said, one question at a time', () => {
    const s = run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'Smith Granite', notes: 'Dropped samples' }), rank: clear() }], thinking());
    expect(s.phase).toBe('ask');
    expect(s.asking).toBe('type');
    expect(questionText(s)).toBe('What kind of visit was it?');
    const next = run([{ type: 'PICK_TYPE', name: TYPES[1].name }], s);
    expect(next.draft.visitType).toBe(TYPES[1].name);
    expect(next.phase).toBe('ask');
    expect(next.asking).toBe('outcome');
  });
  it('asks notes, then outcome, then (only when the type requires it) the follow-up', () => {
    let s = run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'Smith Granite', visitType: 'Formal Presentation' }), rank: clear() }], thinking());
    expect(s.asking).toBe('notes');
    s = run([{ type: 'TURN_OK', draft: { ...s.draft, notes: 'Showed slabs' }, rank: null }], run([{ type: 'DONE', text: 'showed slabs' }], s));
    expect(s.asking).toBe('outcome');
    s = run([{ type: 'TURN_OK', draft: { ...s.draft, outcome: 'Likes it' }, rank: null }], run([{ type: 'DONE', text: 'they like it' }], s));
    expect(s.asking).toBe('followUp');
    s = run([{ type: 'TURN_OK', draft: { ...s.draft, followUp: 'Send quote', followUpDate: '2026-12-04' }, rank: null }], run([{ type: 'DONE', text: 'send a quote friday' }], s));
    expect(s.phase).toBe('confirm');
  });
  it('never asks what the type does not use', () => {
    const s = run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'Smith Granite', visitType: 'Remote Call' }), rank: clear() }], thinking());
    expect(s.phase).toBe('confirm');
  });
  it('an optional follow-up is not nagged for', () => {
    const s = run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'x', visitType: TYPES[0].name, notes: 'n', outcome: 'o' }), rank: clear() }], thinking());
    expect(s.phase).toBe('confirm');
  });
  it('a question answered with nothing is not asked a second time', () => {
    let s = run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'Smith Granite', visitType: TYPES[0].name }), rank: clear() }], thinking());
    expect(s.asking).toBe('notes');
    s = run([{ type: 'DONE', text: 'uh the thing' }], s);
    s = run([{ type: 'TURN_OK', draft: s.draft, rank: null }], s);
    expect(s.asking).toBe('outcome');
    expect(s.skipped).toContain('notes');
  });
  it('keeps what was tapped when the next answer comes back', () => {
    let s = run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'Smith Granite' }), rank: clear() }], thinking());
    s = run([{ type: 'PICK_TYPE', name: TYPES[2].name }], s);
    expect(s.draft.visitType).toBe(TYPES[2].name);
    expect(s.customer).toEqual(KENT);
  });
  it('ignores an answer that arrives when nothing is waiting for one', () => {
    const s = run([open()]);
    expect(assistantReducer(s, { type: 'TURN_OK', draft: draft(), rank: null })).toBe(s);
    expect(assistantReducer(s, { type: 'TURN_FAILED', why: 'failed' })).toBe(s);
  });
});

describe('skipping and answering a question', () => {
  const asking = () => run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'x', visitType: TYPES[0].name }), rank: clear() }], thinking());
  it('"skip" on the screen moves on without asking again', () => {
    const s = asking();
    expect(s.asking).toBe('notes');
    const n = run([{ type: 'SKIP' }], s);
    expect(n.asking).toBe('outcome');
    expect(n.skipped).toEqual(['notes']);
  });
  it('saying "none" skips a notes / outcome / follow-up question with no server turn', () => {
    const s = run([{ type: 'MIC', on: true }, { type: 'DONE', text: 'None.' }], asking());
    expect(s.phase).toBe('ask');
    expect(s.asking).toBe('outcome');
    expect(s.turns).toBe(1);
  });
  it('the type and the customer cannot be skipped', () => {
    const t = run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'x' }), rank: clear() }], thinking());
    expect(t.asking).toBe('type');
    expect(assistantReducer(t, { type: 'SKIP' })).toBe(t);
    const c = run([{ type: 'TURN_OK', draft: draft(), rank: null }], thinking());
    expect(assistantReducer(c, { type: 'SKIP' })).toBe(c);
  });
  it('words that mean skip', () => {
    for (const w of ['skip', 'Skip it', 'none', 'None.', 'nothing', 'no', 'nope', 'no outcome', 'no thanks', 'that’s all']) expect(isSkipWords(w)).toBe(true);
    for (const w of ['', 'no problem with the install', 'nothing like the sample', 'noted the price']) expect(isSkipWords(w)).toBe(false);
  });
  it('sends an answer as a turn with the question retained', () => {
    const s = run([{ type: 'DONE', text: 'they wanted a quote' }], asking());
    expect(s.phase).toBe('thinking');
    expect(s.asking).toBe('notes');
    expect(s.said).toEqual(['Log a visit at Smith Granite', 'they wanted a quote']);
  });
});

describe('typing instead and searching', () => {
  it('typing replaces the mic and sends like a spoken turn', () => {
    let s = run([open(), { type: 'TYPE_INSTEAD' }]);
    expect(s.phase).toBe('typing');
    expect(wantsMic(s)).toBe(false);
    expect(run([{ type: 'BACK' }], s).phase).toBe('listening');
    expect(assistantReducer(s, { type: 'SUBMIT_TYPED', text: '   ' })).toBe(s);
    s = run([{ type: 'SUBMIT_TYPED', text: 'visit at Smith Granite, dropped samples' }], s);
    expect(s.phase).toBe('thinking');
    expect(s.said).toEqual(['visit at Smith Granite, dropped samples']);
  });
  it('typing works from a question, and Back returns to it', () => {
    const asking = run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'x', visitType: TYPES[0].name }), rank: clear() }], thinking());
    const typing = run([{ type: 'TYPE_INSTEAD' }], asking);
    expect(typing.asking).toBe('notes');
    const back = run([{ type: 'BACK' }], typing);
    expect(back.phase).toBe('ask');
    expect(back.asking).toBe('notes');
  });
  it('typing is offered after an error and when permission is off', () => {
    const denied = run([open('denied'), { type: 'TYPE_INSTEAD' }]);
    expect(denied.phase).toBe('typing');
    expect(run([{ type: 'BACK' }], denied).phase).toBe('error');
    expect(run([{ type: 'SUBMIT_TYPED', text: 'visit at Smith' }], denied).phase).toBe('thinking');
  });
  it('searching for a customer, from "Which one?" and from a missed name, and picking from it', () => {
    const miss = run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'zzz' }), rank: { verdict: 'none', candidates: [] } }], thinking());
    const search = run([{ type: 'OPEN_SEARCH' }], miss);
    expect(search.phase).toBe('search');
    expect(run([{ type: 'BACK' }], search).asking).toBe('customer');
    const picked = run([{ type: 'PICK_CUSTOMER', customer: KENT }], search);
    expect(picked.customer).toEqual(KENT);
    expect(picked.asking).toBe('type');
    const pick = run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'Smith' }), rank: { verdict: 'ambiguous', candidates: [KENT, TACOMA] } }], thinking());
    expect(run([{ type: 'OPEN_SEARCH' }, { type: 'BACK' }], pick).phase).toBe('pick');
  });
  it('changing the customer from the confirm card', () => {
    const s = run([{ type: 'OPEN_SEARCH' }, { type: 'PICK_CUSTOMER', customer: TACOMA }], confirm());
    expect(s.phase).toBe('confirm');
    expect(s.customer).toEqual(TACOMA);
  });
  it('Back does nothing elsewhere', () => {
    const s = confirm();
    expect(assistantReducer(s, { type: 'BACK' })).toBe(s);
  });
});

describe('the failure ladder', () => {
  it('nothing heard: "Didn\'t catch that" with a retry, twice, then the form', () => {
    let s = run([open(), { type: 'DONE', text: '   ' }]);
    expect(s.phase).toBe('error');
    expect(s.error).toEqual({ kind: 'nothing-heard' });
    expect(canRetry(s)).toBe(true);
    s = run([{ type: 'RETRY' }], s);
    expect(s.phase).toBe('listening');
    s = run([{ type: 'DONE', text: '' }, { type: 'RETRY' }, { type: 'DONE', text: '' }], s);
    expect(s.retries).toBe(MAX_RETRIES + 1);
    expect(canRetry(s)).toBe(false);
    expect(mustOpenForm(s)).toBe(true);
    expect(assistantReducer(s, { type: 'RETRY' })).toBe(s);
  });
  it('the server saying "empty" or "unreadable" is the same "didn\'t catch that"', () => {
    for (const why of ['empty', 'unreadable'] as const) {
      const s = run([{ type: 'TURN_FAILED', why }], thinking());
      expect(s.error?.kind).toBe('nothing-heard');
      expect(canRetry(s)).toBe(true);
    }
  });
  it('a retry keeps the question being answered', () => {
    const asking = run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'x', visitType: TYPES[0].name }), rank: clear() }], thinking());
    const s = run([{ type: 'DONE', text: '' }, { type: 'RETRY' }], asking);
    expect(s.phase).toBe('ask');
    expect(s.asking).toBe('notes');
  });
  it('Claude failing, busy, refusing, the limit, no signal or no key all open the form with the words', () => {
    for (const why of ['failed', 'busy', 'refused', 'limit', 'network', 'unavailable', 'forbidden'] as const) {
      const s = run([{ type: 'TURN_FAILED', why }], thinking('log a visit at Smith Granite, dropped samples'));
      expect(s.phase).toBe('error');
      expect(s.error).toEqual({ kind: 'turn-failed', why });
      expect(mustOpenForm(s)).toBe(true);
      expect(canRetry(s)).toBe(false);
      expect(formPrefill(s).notes).toBe('log a visit at Smith Granite, dropped samples');
      expect(assistantReducer(s, { type: 'RETRY' })).toBe(s);
    }
  });
  it('the form prefill keeps what was understood and every sentence the person said', () => {
    let s = run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'Smith Granite', visitType: TYPES[0].name }), rank: clear() }], thinking('first sentence'));
    s = run([{ type: 'DONE', text: 'second sentence' }, { type: 'TURN_FAILED', why: 'network' }], s);
    expect(formPrefill(s)).toEqual({
      customerId: 'c1', purpose: TYPES[0].name, date: TODAY, notes: 'first sentence\nsecond sentence', outcome: '', followUp: '', followUpDate: '', image: []
    });
    const withNotes = { ...s, draft: { ...s.draft, notes: 'Dropped samples' } };
    expect(formPrefill(withNotes).notes).toBe('Dropped samples');
  });
});

describe('the confirm card', () => {
  it('lists what will be saved, "Not mentioned" rows empty', () => {
    const rows = confirmRows(confirm(), (n) => TYPES.find((t) => t.name === n)!.label!, (d) => `day ${d}`);
    expect(rows.map((r) => [r.field, r.value, r.empty])).toEqual([
      ['customer', 'Smith Granite · Kent', false],
      ['visitType', 'Unscheduled sales call', false],
      ['visitDate', `day ${TODAY}`, false],
      ['notes', 'Dropped samples', false],
      ['outcome', 'Wants a quote', false],
      ['followUp', '', true]
    ]);
  });
  it('leaves out rows the type does not use', () => {
    const s = run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'x', visitType: 'Remote Call' }), rank: clear() }], thinking());
    expect(confirmRows(s, (n) => n, (d) => d).map((r) => r.field)).toEqual(['customer', 'visitType', 'visitDate']);
  });
  it('every field can be edited; the day and follow-up included', () => {
    let s = confirm();
    s = run([
      { type: 'EDIT', field: 'notes', value: '  Showed Calacatta ' },
      { type: 'EDIT', field: 'visitDate', value: '2026-11-27' },
      { type: 'EDIT', field: 'followUp', value: 'Send quote' },
      { type: 'EDIT', field: 'followUpDate', value: '2026-12-04' }
    ], s);
    expect(s.phase).toBe('confirm');
    expect(s.draft).toMatchObject({ notes: 'Showed Calacatta', visitDate: '2026-11-27', followUp: 'Send quote', followUpDate: '2026-12-04' });
  });
  it('changing the type to one that needs more asks for it', () => {
    const s = run([{ type: 'EDIT', field: 'visitType', value: 'Formal Presentation' }], run([{ type: 'EDIT', field: 'notes', value: '' }], confirm()));
    expect(s.draft.visitType).toBe('Formal Presentation');
    expect(s.phase).toBe('ask');
    expect(s.asking).toBe('notes');
  });
  it('refuses a type that is not on the shown list', () => {
    const s = confirm();
    expect(assistantReducer(s, { type: 'EDIT', field: 'visitType', value: 'Made Up' })).toBe(s);
    expect(assistantReducer(s, { type: 'PICK_TYPE', name: 'Made Up' })).toBe(s);
  });
  it('offers the first four visit types, or all the shown ones, never a hidden type', () => {
    const s = confirm();
    expect(typeChoices(s).map((t) => t.name)).toEqual(TYPES.slice(0, 4).map((t) => t.name));
    expect(typeChoices(s, true).map((t) => t.name)).not.toContain('Hidden Type');
    expect(typeChoices(s, true).length).toBe(5);
  });
});

describe('saving', () => {
  it('Save needs a reading; with one it saves, and the save carries the form\'s own values, the reading and byVoice', () => {
    const s = confirm();
    expect(assistantReducer(s, { type: 'SAVE', ready: false })).toBe(s);
    const saving = assistantReducer(s, { type: 'SAVE', ready: true });
    expect(saving.phase).toBe('saving');
    expect(isSpinning(saving)).toBe(true);
    const reading = { lat: 47.38, lng: -122.23, accuracyM: 12, takenAtMs: 1, device: 'phone' as const };
    expect(saveValues(saving, reading)).toEqual({
      customerId: 'c1', date: TODAY, purpose: TYPES[0].name, notes: 'Dropped samples', outcome: 'Wants a quote', followUp: '', followUpDate: '',
      image: [], loggedFrom: reading, byVoice: true
    });
  });
  it('a follow-up the type does not allow is not sent', () => {
    let s = run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'x', visitType: 'Resource Placement', notes: 'n', followUp: 'Call', followUpDate: '2026-12-01' }), rank: clear() }], thinking());
    expect(saveValues(s, null)).toMatchObject({ followUp: '', followUpDate: '', byVoice: true, loggedFrom: null });
    s = run([{ type: 'EDIT', field: 'visitType', value: TYPES[0].name }], s);
    expect(saveValues(s, null)).toMatchObject({ followUp: 'Call', followUpDate: '2026-12-01' });
  });
  it('cannot save without a customer or a type', () => {
    const s = run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'x' }), rank: clear() }], thinking());
    expect(assistantReducer(s, { type: 'SAVE', ready: true })).toBe(s);
  });
  it('saved: shows Undo for ten seconds', () => {
    const saving = assistantReducer(confirm(), { type: 'SAVE', ready: true });
    const saved = assistantReducer(saving, { type: 'SAVE_OK', visitId: 'v1', customerId: 'c1', now: 1000 });
    expect(saved.phase).toBe('saved');
    expect(saved.saved).toEqual({ visitId: 'v1', customerId: 'c1', undoUntil: 1000 + UNDO_WINDOW_MS, image: [] });
    expect(undoLeftMs(saved, 1000)).toBe(10_000);
    expect(undoLeftMs(saved, 6000)).toBe(5000);
    expect(undoLeftMs(saved, 99_000)).toBe(0);
    const expired = assistantReducer(saved, { type: 'UNDO_EXPIRED' });
    expect(expired.undo).toBe('expired');
    expect(undoLeftMs(expired, 2000)).toBe(0);
    expect(assistantReducer(expired, { type: 'UNDO' })).toBe(expired);
  });
  it('undo deletes the visit and closes', () => {
    const saved = run([{ type: 'SAVE', ready: true }, { type: 'SAVE_OK', visitId: 'v1', customerId: 'c1', now: 0 }], confirm());
    const working = assistantReducer(saved, { type: 'UNDO' });
    expect(working.undo).toBe('working');
    expect(assistantReducer(working, { type: 'UNDO_OK' })).toMatchObject({ phase: 'idle', lastResult: 'undone' });
    const failed = assistantReducer(working, { type: 'UNDO_FAILED' });
    expect(failed.phase).toBe('saved');
    expect(failed.undo).toBe('failed');
    expect(undoLeftMs(failed, 1)).toBe(0);
  });
  it('a failed save closes the sheet — the page puts the entries back in the ordinary form', () => {
    const s = run([{ type: 'SAVE', ready: true }, { type: 'SAVE_FAILED' }], confirm());
    expect(s).toMatchObject({ phase: 'idle', lastResult: 'save-failed' });
  });
  it('"Add another" starts again, keeping the visit types', () => {
    const saved = run([{ type: 'SAVE', ready: true }, { type: 'SAVE_OK', visitId: 'v1', customerId: 'c1', now: 0 }], confirm());
    const again = assistantReducer(saved, { type: 'ADD_ANOTHER', today: '2026-11-29' });
    expect(again.phase).toBe('listening');
    expect(again.customer).toBeNull();
    expect(again.draft).toEqual(EMPTY_SPOKEN_VISIT);
    expect(again.types).toBe(TYPES);
    expect(again.today).toBe('2026-11-29');
    expect(again.said).toEqual([]);
  });
  it('a late save answer after Cancel is ignored', () => {
    const closed = run([{ type: 'SAVE', ready: true }, { type: 'CANCEL' }], confirm());
    expect(closed.phase).toBe('idle');
    expect(assistantReducer(closed, { type: 'SAVE_OK', visitId: 'v', customerId: 'c', now: 0 })).toBe(closed);
  });
});

describe('cancel', () => {
  const phases: [Phase, AssistantState][] = [
    ['permission', run([open('undetermined')])],
    ['listening', run([open()])],
    ['thinking', thinking()],
    ['pick', run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'x' }), rank: { verdict: 'ambiguous', candidates: [KENT, TACOMA] } }], thinking())],
    ['ask', run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'x' }), rank: clear() }], thinking())],
    ['confirm', confirm()],
    ['search', run([{ type: 'OPEN_SEARCH' }], confirm())],
    ['typing', run([open(), { type: 'TYPE_INSTEAD' }])],
    ['saving', run([{ type: 'SAVE', ready: true }], confirm())],
    ['saved', run([{ type: 'SAVE', ready: true }, { type: 'SAVE_OK', visitId: 'v', customerId: 'c1', now: 0 }], confirm())],
    ['error', run([open('denied')])]
  ];
  it.each(phases)('closes from %s and forgets the visit', (phase, state) => {
    expect(state.phase).toBe(phase);
    const s = assistantReducer(state, { type: 'CANCEL' });
    expect(s.phase).toBe('idle');
    expect(s.customer).toBeNull();
    expect(s.draft).toEqual(EMPTY_SPOKEN_VISIT);
    expect(s.said).toEqual([]);
    expect(s.lastResult).toBe('cancelled');
  });
  it('can be reopened afterwards', () => {
    const s = run([open(), { type: 'CANCEL' }, open()]);
    expect(s.phase).toBe('listening');
  });
});

describe('the server\'s own words for a recording (2026-12-19)', () => {
  it('replace the phone\'s words for that turn: the quote and what Notes would get', () => {
    const s = run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'Smith Granite', notes: 'Dropped samples' }), rank: clear(), heard: 'Log a visit at Smith Granite in Kent' }], thinking('log a visit at smith grant it'));
    expect(s.heard).toBe('Log a visit at Smith Granite in Kent');
    expect(s.said).toEqual(['Log a visit at Smith Granite in Kent']);
  });
  it('are kept on a failed turn, so the form opens with them', () => {
    const s = run([{ type: 'TURN_FAILED', why: 'failed', heard: 'Visited Cascade Fabrication' }], thinking('visited cast cade'));
    expect(s.phase).toBe('error');
    expect(s.said).toEqual(['Visited Cascade Fabrication']);
    expect(formPrefill(s).notes).toContain('Visited Cascade Fabrication');
  });
  it('leave the phone\'s words alone when there are none', () => {
    const s = run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'Smith Granite' }), rank: clear(), heard: '  ' }], thinking('log a visit at Smith Granite'));
    expect(s.heard).toBe('log a visit at Smith Granite');
  });
});

// ─── Two-way voice (2026-12-19) ──────────────────────────────────────────────────────────────────────────────────────────────────────────
import { isCancelWords, isSaveWords, matchCandidate } from './assistantMachine';

const aiLines = (s: AssistantState) => s.log.filter((l) => l.who === 'ai');
const lastAi = (s: AssistantState) => aiLines(s)[aiLines(s).length - 1];
const pickState = () => run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'Smith Granite', visitType: TYPES[0].name, notes: 'n', outcome: 'o' }), rank: { verdict: 'ambiguous', candidates: [KENT, TACOMA] } }], thinking());

describe('the conversation (two-way voice)', () => {
  it('opens with a line that is shown but not said, and logs the rep\'s words', () => {
    const s = run([open()]);
    expect(s.log).toHaveLength(1);
    expect(s.log[0]).toMatchObject({ who: 'ai', silent: true });
    expect(thinking('visit at smith').log.map((l) => l.who)).toEqual(['ai', 'rep']);
  });
  it('a question acknowledges the customer it just understood', () => {
    const s = run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'Smith Granite' }), rank: clear() }], thinking());
    expect(s.asking).toBe('type');
    expect(lastAi(s)).toMatchObject({ text: 'Got it, Smith Granite in Kent.', q: 'What kind of visit was it?' });
  });
  it('the read-back is said on reaching the card, and "Saved" after saving', () => {
    const s = confirm();
    expect(lastAi(s).q).toBe('Save it?');
    expect(lastAi(s).text).toContain('Smith Granite in Kent');
    const saved = run([{ type: 'SAVE', ready: true }, { type: 'SAVE_OK', visitId: 'v1', customerId: 'c1', now: 0 }], s);
    expect(lastAi(saved).say).toBe('Saved.');
  });
  it('the mic stays open at "Which one?" and the read-back, and rests when nothing is said', () => {
    const s = confirm();
    expect(wantsMic(s)).toBe(true);
    const quiet = run([{ type: 'DONE', text: '' }], s);
    expect(quiet.phase).toBe('confirm');
    expect(quiet.micPaused).toBe(true);
    expect(wantsMic(quiet)).toBe(false);
    const again = run([{ type: 'MIC_RESUME' }], quiet);
    expect(wantsMic(again)).toBe(true);
    expect(again.listenSeq).toBe(quiet.listenSeq + 1);
    expect(run([{ type: 'MIC_REST' }], again).micPaused).toBe(true);
    expect(run([{ type: 'MIC_REST' }], run([open()])).micPaused).toBe(false);
  });
  it('"Which one?" is answered by voice: by place, by order, and a muddle never picks', () => {
    const s = pickState();
    expect(s.phase).toBe('pick');
    expect(lastAi(s).q).toBe('Which one?');
    expect(run([{ type: 'DONE', text: 'the one in Tacoma' }], s).customer).toEqual(TACOMA);
    expect(run([{ type: 'DONE', text: 'the first one' }], s).customer).toEqual(KENT);
    const miss = run([{ type: 'DONE', text: 'hmm not sure' }], s);
    expect(miss.phase).toBe('pick');
    expect(miss.customer).toBeNull();
    expect(lastAi(miss).q).toBe('Say the city, or tap one.');
    expect(miss.listenSeq).toBe(s.listenSeq + 1);
    const twice = run([{ type: 'DONE', text: 'still not sure' }], miss);
    expect(twice.micPaused).toBe(true);
    expect(lastAi(twice).q).toBe('Tap the one you mean.');
    expect(run([{ type: 'DONE', text: '' }], s).micPaused).toBe(true);
  });
  it('anything else said at the read-back is sent as a correction; one that can\'t be read goes back to the card', () => {
    const s = confirm();
    const t = run([{ type: 'DONE', text: 'no it was yesterday' }], s);
    expect(t.phase).toBe('thinking');
    expect(t.asking).toBe('change');
    const back = run([{ type: 'TURN_FAILED', why: 'unreadable' }], t);
    expect(back.phase).toBe('confirm');
    expect(back.asking).toBeNull();
    expect(lastAi(back).q).toBe('Say it again, or tap the line to fix it.');
    const fixed = run([{ type: 'TURN_OK', draft: { ...s.draft, visitDate: '2026-11-27' }, rank: null }], t);
    expect(fixed.phase).toBe('confirm');
    expect(fixed.customer).toEqual(KENT);
    expect(lastAi(fixed).text).toContain('yesterday');
    // A correction naming another customer is ranked again.
    const renamed = run([{ type: 'TURN_OK', draft: { ...s.draft, customerQuery: 'Smith Granite' }, rank: { verdict: 'ambiguous', candidates: [KENT, TACOMA] } }], t);
    expect(renamed.phase).toBe('pick');
    // A server failure on a correction is still the ordinary failure.
    expect(run([{ type: 'TURN_FAILED', why: 'failed' }], t).phase).toBe('error');
  });
  it('a heard command rests the mic and logs the words; the location line is said only on the card', () => {
    const s = confirm();
    const heard = run([{ type: 'HEARD', text: 'yes save it' }], s);
    expect(heard.micPaused).toBe(true);
    expect(heard.log[heard.log.length - 1]).toMatchObject({ who: 'rep', text: 'yes save it' });
    expect(lastAi(run([{ type: 'SAY', line: 'wait-location' }], heard)).q).toBe('Tap Save visit when it lights up.');
    expect(run([{ type: 'HEARD', text: 'x' }], run([open()])).log).toHaveLength(1);
    expect(run([{ type: 'SAY', line: 'wait-location' }], run([open()])).log).toHaveLength(1);
  });
  it('a correction that takes a field off is not asked for again (2026-12-31)', () => {
    const s = confirm();
    const t = run([{ type: 'DONE', text: 'there is no outcome' }], s);
    const fixed = run([{ type: 'TURN_OK', draft: { ...s.draft, outcome: '' }, rank: null }], t);
    expect(fixed.phase).toBe('confirm');
    expect(fixed.skipped).toContain('outcome');
    expect(fixed.draft.outcome).toBe('');
    // A field that was empty before and still is, is not counted as taken off.
    const other = run([{ type: 'TURN_OK', draft: { ...s.draft, visitDate: '2026-11-26' }, rank: null }], t);
    expect(other.skipped).not.toContain('followUp');
  });
  it('a correction that changes nothing rests the mic without a second read-back; two failed corrections rest it too', () => {
    const s = confirm();
    const t = run([{ type: 'DONE', text: 'thanks see you' }], s);
    const same = run([{ type: 'TURN_OK', draft: s.draft, rank: null }], t);
    expect(same.phase).toBe('confirm');
    expect(same.micPaused).toBe(true);
    expect(lastAi(same).text).toBe('I didn’t hear a change.');
    const once = run([{ type: 'TURN_FAILED', why: 'empty' }], t);
    expect(once.micPaused).toBe(false);
    const twice = run([{ type: 'DONE', text: 'mumble' }, { type: 'TURN_FAILED', why: 'empty' }], once);
    expect(twice.micPaused).toBe(true);
  });
  it('"Add another" carries the conversation on, with its line numbers, and opens a fresh visit', () => {
    const saved = run([{ type: 'SAVE', ready: true }, { type: 'SAVE_OK', visitId: 'v1', customerId: 'c1', now: 0 }], confirm());
    const next = run([{ type: 'ADD_ANOTHER', today: TODAY }], saved);
    expect(next.phase).toBe('listening');
    expect(next.customer).toBeNull();
    expect(next.log.length).toBe(saved.log.length + 1);
    expect(lastAi(next).id).toBeGreaterThan(lastAi(saved).id);
    expect(lastAi(next).text).toBe('Tell me about the visit.');
  });
  it('taps answer too, and go in the conversation', () => {
    const picked = run([{ type: 'PICK_CUSTOMER', customer: TACOMA }], pickState());
    expect(picked.log.some((l) => l.who === 'rep' && l.text === 'Smith Granite · Tacoma')).toBe(true);
    const asked = run([{ type: 'TURN_OK', draft: draft({ customerQuery: 'Smith Granite' }), rank: clear() }], thinking());
    const typed = run([{ type: 'PICK_TYPE', name: TYPES[3].name }], asked);
    expect(typed.log.some((l) => l.who === 'rep' && l.text === 'Formal presentation')).toBe(true);
    const skipped = run([{ type: 'SKIP' }], typed);
    expect(skipped.log.some((l) => l.who === 'rep' && l.text === 'Skip')).toBe(true);
  });
});

describe('spoken commands', () => {
  it('knows a plain yes / save from a correction', () => {
    for (const t of ['yes', 'Yes, save it', 'yep that\'s right', 'save it please', 'looks good', 'ok go ahead', 'Correct.']) expect(isSaveWords(t)).toBe(true);
    for (const t of ['no', 'yes but change the notes', 'save it as yesterday instead', 'change the outcome', '', 'actually wait']) expect(isSaveWords(t)).toBe(false);
    // A lone word said to someone nearby must not save the visit.
    for (const t of ['ok', 'okay', 'sure', 'good', 'right', 'great', 'done', 'perfect']) expect(isSaveWords(t)).toBe(false);
  });
  it('knows cancel', () => {
    for (const t of ['cancel', 'never mind', 'don\'t save it', 'forget it']) expect(isCancelWords(t)).toBe(true);
    for (const t of ['yes', 'cancel the follow up', '']) expect(isCancelWords(t)).toBe(false);
  });
  it('matches a card by place, by a name part only it has, or by order — never two', () => {
    const a: Candidate = { id: 'a', label: 'Summit Stone Works', city: 'Kent' };
    const b: Candidate = { id: 'b', label: 'Summit Stone Works', city: 'Bellingham' };
    const c: Candidate = { id: 'c', label: 'Cascade Granite', city: '' };
    expect(matchCandidate('Bellingham', [a, b])).toBe(1);
    expect(matchCandidate('the one in kent', [a, b])).toBe(0);
    expect(matchCandidate('number two', [a, b])).toBe(1);
    expect(matchCandidate('the last one', [a, b, c])).toBe(2);
    expect(matchCandidate('cascade', [a, c])).toBe(1);
    expect(matchCandidate('kent or bellingham', [a, b])).toBe(-1);
    expect(matchCandidate('the first or second', [a, b])).toBe(-1);
    expect(matchCandidate('the fifth one', [a, b])).toBe(-1);
    expect(matchCandidate('', [a, b])).toBe(-1);
    expect(matchCandidate('kent', [])).toBe(-1);
  });
});

// ─── Photos on a voice visit (visitPhotos.ts) ────────────────────────────────────────────────────────────────────────────────────────
import type { VisitPhoto } from './visitPhotos';
const photo = (id: string, over: Partial<VisitPhoto> = {}): VisitPhoto => ({ id, name: `${id}.jpg`, kind: 'image', data: `data:image/jpeg;base64,${id}`, url: null, status: 'uploading', ...over });

describe('photos', () => {
  it('the picker shuts the mic; closing it listens again where a question waits, and rests where it was resting', () => {
    const asking = run([{ type: 'OPEN', today: TODAY, types: TYPES, available: true, permission: 'granted' }]);
    const open = run([{ type: 'PHOTOS_OPEN', target: 'visit' }], asking);
    expect(open.picking).toBe('visit');
    expect(wantsMic(open)).toBe(false);
    const back = run([{ type: 'PHOTOS_CLOSE' }], open);
    expect(back.picking).toBeNull();
    expect(wantsMic(back)).toBe(true);
    expect(back.listenSeq).toBe(open.listenSeq + 1);
    const restingConfirm = run([{ type: 'MIC_REST' }], confirm());
    const after = run([{ type: 'PHOTOS_OPEN', target: 'visit' }, { type: 'PHOTOS_CLOSE' }], restingConfirm);
    expect(after.micPaused).toBe(true);
    expect(after.listenSeq).toBe(restingConfirm.listenSeq);
  });
  it('photos are added, finish uploading, can be removed, and are what the save is given (a failed upload as the file itself)', () => {
    const s = run([
      { type: 'PHOTOS_ADD', photos: [photo('a'), photo('b')] },
      { type: 'PHOTO_READY', id: 'a', url: 'https://cdn.example/a.jpg' },
      { type: 'PHOTO_READY', id: 'b', url: null }
    ], confirm());
    expect(s.photos.map((p) => p.status)).toEqual(['ready', 'ready']);
    expect(saveValues(s, null).image).toEqual(['https://cdn.example/a.jpg', 'data:image/jpeg;base64,b']);
    const one = run([{ type: 'PHOTO_REMOVE', id: 'a' }], s);
    expect(saveValues(one, null).image).toEqual(['data:image/jpeg;base64,b']);
    expect(formPrefill(one).image).toEqual(['data:image/jpeg;base64,b']);
  });
  it('a refused file leaves a note; the photos go with the save into the saved visit, and "Add another" starts without them', () => {
    const s = run([{ type: 'PHOTOS_ADD', photos: [photo('a', { status: 'ready', url: 'u-a' })], refused: 'big.mov isn’t a photo or a PDF' }], confirm());
    expect(s.photoNote).toBe('big.mov isn’t a photo or a PDF');
    const saved = run([{ type: 'SAVE', ready: true }, { type: 'SAVE_OK', visitId: 'v1', customerId: 'c1', now: 0, image: ['stored-a'] }], s);
    expect(saved.saved?.image).toEqual(['stored-a']);
    const next = run([{ type: 'ADD_ANOTHER', today: TODAY }], saved);
    expect(next.photos).toEqual([]);
  });
  it('photos added after saving: counted while going up, then the stored list; a failure says so', () => {
    const saved = run([{ type: 'SAVE', ready: true }, { type: 'SAVE_OK', visitId: 'v1', customerId: 'c1', now: 0, image: ['x'] }], confirm());
    expect(run([{ type: 'PHOTOS_OPEN', target: 'saved' }], saved).picking).toBe('saved');
    const going = run([{ type: 'AFTER_PHOTOS', stage: 'start', count: 3 }, { type: 'AFTER_PHOTOS', stage: 'trim', by: 1, refused: 'clip.mov isn’t a photo or a PDF' }], saved);
    expect(going.afterPhotos.adding).toBe(2);
    const done = run([{ type: 'AFTER_PHOTOS', stage: 'done', count: 2, image: ['x', 'y', 'z'] }], going);
    expect(done.afterPhotos).toEqual({ adding: 0, added: 2, failed: false });
    expect(done.saved?.image).toEqual(['x', 'y', 'z']);
    expect(run([{ type: 'AFTER_PHOTOS', stage: 'failed' }], going).afterPhotos.failed).toBe(true);
    // Not for the visit being logged once it's saved, and not before a save.
    expect(run([{ type: 'PHOTOS_OPEN', target: 'saved' }], confirm()).picking).toBeNull();
  });
  it('"add a photo" said: the assistant points at the button, lights it, and listens again (a question) or rests (the read-back)', () => {
    const atConfirm = run([{ type: 'PHOTO_WORDS', text: 'add a photo' }], confirm());
    expect(lastAi(atConfirm).text).toBe('Tap Add photos on the card to take one.');
    expect(atConfirm.photoHint).toBe(true);
    expect(atConfirm.micPaused).toBe(true);
    const listening = run([{ type: 'OPEN', today: TODAY, types: TYPES, available: true, permission: 'granted' }]);
    const said = run([{ type: 'PHOTO_WORDS', text: 'take a picture' }], listening);
    expect(said.micPaused).toBe(false);
    expect(said.listenSeq).toBe(listening.listenSeq + 1);
    expect(run([{ type: 'PHOTOS_ADD', photos: [photo('a')] }], said).photoHint).toBe(false);
  });
});
