// Easy's flow through the pure state machine (2026-12-20): greeting → small talk → menu → nearby customers → type → story → only a
// required question → short read-back → save with the visit's own id → "log another nearby", and the negative paths: nothing said,
// muddled answers, a name not on the list, a type said that isn't one, a story skipped, no signal, a kept visit checked later.
import { describe, expect, it } from 'vitest';
import { EMPTY_SPOKEN_VISIT } from '../../utils/assistantVisit';
import type { SpokenType, SpokenVisit } from '../../utils/assistantVisit';
import { assistantReducer, canSave, initialState, isSpinning, questionText, saveValues, wantsMic } from './assistantMachine';
import type { AssistantEvent, AssistantState, Candidate } from './assistantMachine';
import { actionsFor } from './easyFlow';

const TYPES: SpokenType[] = [
  { name: 'Quick Note', label: 'Quick note', active: true, fields: { notes: true, outcome: false, followUp: 'none' } },
  { name: 'Sales Meeting', label: 'In-person meeting', active: true, fields: { notes: true, outcome: true, followUp: 'optional' } },
  { name: 'Formal Presentation', label: 'Formal presentation', active: true, fields: { notes: true, outcome: true, followUp: 'always' } },
  { name: 'Drop', label: 'Drop-off', active: true, fields: { notes: false, outcome: false, followUp: 'none' } }
];
const SUMMIT: Candidate = { id: 'c1', label: 'Summit Countertops', city: 'Kent', note: 'Stopped here at 2:10 PM, not logged' };
const CASCADE: Candidate = { id: 'c2', label: 'Cascade Fabrication', city: 'Seattle', note: '0.4 miles' };
const PACIFIC: Candidate = { id: 'c3', label: 'Pacific Stone', city: 'Tacoma', note: '2.1 miles' };
const VISIT_ID = '6584a1b2c3d4e5f6a7b8c9d0';
const TODAY = '2026-12-20';
const draft = (p: Partial<SpokenVisit> = {}): SpokenVisit => ({ ...EMPTY_SPOKEN_VISIT, ...p });
const run = (events: AssistantEvent[], from: AssistantState = initialState) => events.reduce(assistantReducer, from);
const open = (over: { waiting?: number; greeting?: 'full' | 'short' } = {}): AssistantEvent => ({
  type: 'OPEN', today: TODAY, types: TYPES, available: true, permission: 'granted', visitId: VISIT_ID,
  easy: { firstName: 'Krish', greeting: over.greeting ?? 'full', actions: actionsFor(() => true), waiting: over.waiting ?? 0 }
});
const ai = (s: AssistantState) => [...s.log].reverse().find((l) => l.who === 'ai')!;
const nearby: AssistantEvent = { type: 'NEARBY', cards: [SUMMIT, CASCADE, PACIFIC], rough: false };
const none = { verdict: 'none' as const, candidates: [] };
const atCustomers = () => run([open(), nearby, { type: 'DONE', text: 'log a visit' }]);
const atType = () => run([{ type: 'CUSTOMER_HEARD', text: 'the first one', rank: none }], atCustomers());
const atStory = (type = 'Sales Meeting') => run([{ type: 'PICK_TYPE', name: type }], atType());

describe('the greeting and the menu', () => {
  it('greets by first name and listens, with the actions to tap', () => {
    const s = run([open()]);
    expect(s.phase).toBe('greeting');
    expect(ai(s).say).toBe('Hey Krish, how’s your day going?');
    expect(wantsMic(s)).toBe(true);
    expect(s.visitId).toBe(VISIT_ID);
    expect(run([open({ greeting: 'short', waiting: 2 })]).log[0].say).toBe('You have 2 visits waiting for you to check. Hi Krish, what’s next?');
  });
  it('answers small talk in one line and offers the menu', () => {
    const s = run([open(), { type: 'DONE', text: 'doing well thanks' }]);
    expect(s.phase).toBe('menu');
    expect(ai(s).say).toBe('Glad to hear it. Do you want to log a visit today?');
    expect(run([{ type: 'DONE', text: 'yes' }], s).phase).toBe('customers');
  });
  it('an action said or tapped goes straight to the customer list; a story skips the menu', () => {
    expect(run([open(), { type: 'DONE', text: 'log a visit' }]).phase).toBe('customers');
    expect(run([open(), { type: 'PICK_ACTION', id: 'log_visit' }]).phase).toBe('customers');
    const story = run([open(), { type: 'DONE', text: 'log a visit at Summit we dropped the quartz samples' }]);
    expect(story).toMatchObject({ phase: 'thinking', asking: null, heard: 'log a visit at Summit we dropped the quartz samples' });
  });
  it('a muddle is asked once more, then the mic rests on the buttons; nothing said rests it', () => {
    const once = run([open(), { type: 'DONE', text: 'well' }, { type: 'DONE', text: 'banana' }]);
    expect(once).toMatchObject({ phase: 'menu', misses: 1 });
    const twice = run([{ type: 'DONE', text: 'purple' }], once);
    expect(twice.micPaused).toBe(true);
    expect(ai(twice).q).toBe('Tap what you want to do.');
    expect(run([open(), { type: 'DONE', text: '' }]).micPaused).toBe(true);
    expect(run([open(), { type: 'MIC_FAILED', denied: false }]).micPaused).toBe(true);
  });
  it('ignores an action it doesn\'t have, and a pick outside the greeting', () => {
    const s = run([open()]);
    expect(run([{ type: 'PICK_ACTION', id: 'nope' as never }], s)).toBe(s);
    const c = atCustomers();
    expect(run([{ type: 'PICK_ACTION', id: 'log_visit' }], c)).toBe(c);
  });
});

describe('which customer', () => {
  it('shows the nearby list as soon as it arrives, and reads three aloud', () => {
    const waiting = run([open(), { type: 'DONE', text: 'log a visit' }]);
    expect(waiting.candidates).toEqual([]);
    expect(ai(waiting).text).toBe('Finding customers near you…');
    const s = run([nearby], waiting);
    expect(s.candidates).toHaveLength(3);
    expect(ai(s).say).toBe('Which customer? 1, Summit Countertops in Kent. 2, Cascade Fabrication in Seattle. 3, Pacific Stone in Tacoma. Or say another name.');
  });
  it('a list loaded during the greeting is ready at once', () => {
    expect(atCustomers().candidates.map((c) => c.id)).toEqual(['c1', 'c2', 'c3']);
  });
  it('picks by number, by place, by tap, or by a name ranked on the phone', () => {
    expect(run([{ type: 'CUSTOMER_HEARD', text: 'number two', rank: none }], atCustomers()).customer).toEqual(CASCADE);
    expect(run([{ type: 'CUSTOMER_HEARD', text: 'the one in Tacoma', rank: none }], atCustomers()).customer).toEqual(PACIFIC);
    expect(run([{ type: 'PICK_CUSTOMER', customer: SUMMIT }], atCustomers()).customer).toEqual(SUMMIT);
    const other: Candidate = { id: 'c9', label: 'Northwest Granite', city: 'Everett' };
    const s = run([{ type: 'CUSTOMER_HEARD', text: 'northwest granite', rank: { verdict: 'clear', candidates: [other] } }], atCustomers());
    expect(s).toMatchObject({ phase: 'ask', asking: 'type', customer: other });
  });
  it('two that sound alike ask which one; nothing on the phone asks the server', () => {
    const two = run([{ type: 'CUSTOMER_HEARD', text: 'smith granite', rank: { verdict: 'ambiguous', candidates: [SUMMIT, CASCADE] } }], atCustomers());
    expect(two).toMatchObject({ phase: 'pick', draft: expect.objectContaining({ customerQuery: 'smith granite' }) });
    const unknown = run([{ type: 'CUSTOMER_HEARD', text: 'zorblax', rank: none }], atCustomers());
    expect(unknown).toMatchObject({ phase: 'thinking', asking: 'customer', heard: 'zorblax' });
    expect(run([{ type: 'CUSTOMER_HEARD', text: '  ', rank: none }], atCustomers()).micPaused).toBe(true);
    const s = run([open()]);
    expect(run([{ type: 'CUSTOMER_HEARD', text: 'x', rank: none }], s)).toBe(s);
  });
  it('Someone else opens the search, and Back returns to the list listening', () => {
    const s = run([{ type: 'OPEN_SEARCH' }], atCustomers());
    expect(s.phase).toBe('search');
    const back = run([{ type: 'BACK' }], s);
    expect(back.phase).toBe('customers');
    expect(wantsMic(back)).toBe(true);
  });
  it('a list arriving later replaces the cards, and before opening changes nothing', () => {
    const s = run([{ type: 'NEARBY', cards: [PACIFIC], rough: true }], atCustomers());
    expect(s.candidates).toEqual([PACIFIC]);
    expect(s.nearby.rough).toBe(true);
    expect(run([nearby])).toBe(initialState);
  });
});

describe('what kind of visit, then the story', () => {
  it('asks the type with the managers\' labels, matched on the phone when said', () => {
    const s = atType();
    expect(s).toMatchObject({ phase: 'ask', asking: 'type' });
    expect(ai(s).say).toContain('Got it, Summit Countertops in Kent. What kind of visit do you want to log today? quick note, in-person meeting, or formal presentation?');
    const said = run([{ type: 'DONE', text: 'an in person meeting' }], s);
    expect(said).toMatchObject({ phase: 'ask', asking: 'story', draft: expect.objectContaining({ visitType: 'Sales Meeting' }) });
    expect(run([{ type: 'DONE', text: 'the usual kind' }], s)).toMatchObject({ phase: 'thinking', asking: 'type' });
  });
  it('asks "tell me how it went" once, and sends the story as one turn', () => {
    const s = atStory();
    expect(ai(s).q).toBe('Go ahead, tell me how it went.');
    expect(questionText(s)).toBe('Go ahead, tell me how it went.');
    expect(run([{ type: 'DONE', text: 'met Jeff talked about the 2027 program' }], s)).toMatchObject({ phase: 'thinking', asking: 'story' });
  });
  it('after the story asks only a REQUIRED missing field, never notes or an optional outcome', () => {
    const story = (type: string, d: Partial<SpokenVisit>) => run([
      { type: 'DONE', text: 'met Jeff talked about the program' },
      { type: 'TURN_OK', draft: draft({ customerQuery: 'Summit Countertops', visitType: type, ...d }), rank: null }
    ], atStory(type));
    const optional = story('Sales Meeting', { notes: 'Talked about the program' });
    expect(optional.phase).toBe('confirm');
    expect(optional.storyAsked).toBe(true);
    const required = story('Formal Presentation', { notes: 'Talked about the program', outcome: 'New opportunity' });
    expect(required).toMatchObject({ phase: 'ask', asking: 'followUp' });
  });
  it('keeps the rep\'s own words as the notes when the story was sorted into nothing', () => {
    const s = run([
      { type: 'DONE', text: 'it went fine really' },
      { type: 'TURN_OK', draft: draft({ customerQuery: 'Summit Countertops', visitType: 'Quick Note' }), rank: null }
    ], atStory('Quick Note'));
    expect(s).toMatchObject({ phase: 'confirm', draft: expect.objectContaining({ notes: 'it went fine really' }) });
  });
  it('a story answered "nothing" opens the card; a type with no story fields goes straight to the card', () => {
    expect(run([{ type: 'DONE', text: 'nothing' }], atStory()).phase).toBe('confirm');
    expect(atStory('Drop').phase).toBe('confirm');
  });
  it('a story already told in the first words is not asked for again', () => {
    const s = run([
      open(), { type: 'DONE', text: 'log a visit at Summit we dropped the quartz samples off' },
      { type: 'TURN_OK', draft: draft({ customerQuery: 'Summit', notes: 'Dropped the quartz samples off' }), rank: { verdict: 'clear', candidates: [SUMMIT] } },
      { type: 'PICK_TYPE', name: 'Quick Note' }
    ]);
    expect(s.phase).toBe('confirm');
  });
});

describe('the read-back, the save, and the next one', () => {
  const ready = () => run([
    { type: 'DONE', text: 'talked samples, he wants a quote' },
    { type: 'TURN_OK', draft: draft({ customerQuery: 'Summit Countertops', visitType: 'Sales Meeting', notes: 'We talked about the new quartz samples and the 2027 program for a long time today with Jeff', outcome: 'Wants a quote' }), rank: null }
  ], atStory());
  it('reads back the gist, not the whole story', () => {
    const say = ai(ready()).say;
    expect(say).toContain('Summit Countertops in Kent, in-person meeting, today.');
    expect(say).toContain('Outcome: wants a quote.');
    expect(say).not.toContain('2027');
    expect(say.endsWith('Save it?')).toBe(true);
  });
  it('saves with the visit\'s own id, so a repeat can never make two visits', () => {
    const s = ready();
    expect(canSave(s, true)).toBe(true);
    expect(saveValues(s, null)).toMatchObject({ _id: VISIT_ID, customerId: 'c1', purpose: 'Sales Meeting', byVoice: true });
  });
  it('after saving offers another one nearby, without the customer just logged', () => {
    const saved = run([{ type: 'SAVE', ready: true }, { type: 'SAVE_OK', visitId: VISIT_ID, customerId: 'c1', now: 1 }], ready());
    expect(ai(saved).say).toBe('Saved. Log another one nearby?');
    const next = run([{ type: 'ADD_ANOTHER', today: TODAY, visitId: 'aaaaaaaaaaaaaaaaaaaaaaaa' }], saved);
    expect(next).toMatchObject({ phase: 'customers', visitId: 'aaaaaaaaaaaaaaaaaaaaaaaa', customer: null, storyAsked: false });
    expect(next.candidates.map((c) => c.id)).toEqual(['c2', 'c3']);
    expect(next.easy).not.toBeNull();
  });
  it('spins while listening at Easy\'s own steps', () => {
    const s = run([{ type: 'MIC', on: true }], run([open()]));
    expect(isSpinning(s)).toBe(true);
    expect(isSpinning(run([open()]))).toBe(false);
  });
});

describe('no signal', () => {
  it('keeps the words instead of failing, at any turn', () => {
    const story = run([{ type: 'DONE', text: 'met Jeff about samples' }, { type: 'TURN_FAILED', why: 'network' }], atStory());
    expect(story).toMatchObject({ phase: 'kept', said: ['met Jeff about samples'], customer: SUMMIT });
    expect(ai(story).say).toContain('No signal right now');
    expect(wantsMic(story)).toBe(false);
    const first = run([open(), { type: 'DONE', text: 'log a visit at Summit we dropped the samples off' }, { type: 'TURN_FAILED', why: 'network' }]);
    expect(first.phase).toBe('kept');
  });
  it('without Easy, no signal is still the form with the words (as before)', () => {
    const s = run([
      { type: 'OPEN', today: TODAY, types: TYPES, available: true, permission: 'granted' },
      { type: 'DONE', text: 'log a visit at summit' }, { type: 'TURN_FAILED', why: 'network' }
    ]);
    expect(s).toMatchObject({ phase: 'error', error: { kind: 'turn-failed', why: 'network' } });
    expect(s.easy).toBeNull();
  });
  it('a kept visit is checked from the greeting and saved under its own id', () => {
    const kept = { id: 'bbbbbbbbbbbbbbbbbbbbbbbb', customer: SUMMIT, draft: draft({ customerQuery: 'Summit', visitType: 'Sales Meeting', notes: 'Dropped samples' }), said: ['dropped samples'], day: '2026-12-19' };
    const s = run([open({ waiting: 1 }), { type: 'REVIEW', visit: kept }]);
    expect(s).toMatchObject({ phase: 'confirm', reviewing: true, visitId: kept.id, today: '2026-12-19', customer: SUMMIT });
    expect(saveValues(s, null)).toMatchObject({ _id: kept.id, date: '2026-12-19' });
    const noType = run([open(), { type: 'REVIEW', visit: { ...kept, draft: draft({ notes: 'x' }) } }]);
    expect(noType).toMatchObject({ phase: 'ask', asking: 'type' });
    const c = atCustomers();
    expect(run([{ type: 'REVIEW', visit: kept }], c)).toBe(c);
  });
});
