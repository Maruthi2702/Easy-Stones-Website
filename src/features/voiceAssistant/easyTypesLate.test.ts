// Krish's test on build 23 (2026-12-20): Easy opened before the visit types had loaded, so the phone's list was empty. The story
// filled the type, notes, outcome and follow-up, yet Easy asked "What kind of visit?" again, the card stayed "Filling in" and Save
// stayed dim. These pin the fix: the list reaching the open sheet (TYPES), and a story told at the type question sorted as a story.
import { describe, expect, it } from 'vitest';
import { EMPTY_SPOKEN_VISIT } from '../../utils/assistantVisit';
import type { SpokenType, SpokenVisit } from '../../utils/assistantVisit';
import { assistantReducer, initialState, STORY_MIN_WORDS } from './assistantMachine';
import type { AssistantEvent, AssistantState, Candidate } from './assistantMachine';
import { actionsFor } from './easyFlow';

const TYPES: SpokenType[] = [
  { name: 'Quick Note', label: 'Quick note', active: true, fields: { notes: true, outcome: false, followUp: 'none' } },
  { name: 'In-Person Sales Meeting', label: 'In-Person Sales Meeting', active: true, fields: { notes: true, outcome: true, followUp: 'optional' } },
  { name: 'Formal Presentation', label: 'Formal presentation', active: true, fields: { notes: true, outcome: true, followUp: 'always' } }
];
const FOSSIL: Candidate = { id: 'c1', label: 'Fossil Granite LLC', city: 'Aubrey' };
const draft = (p: Partial<SpokenVisit> = {}): SpokenVisit => ({ ...EMPTY_SPOKEN_VISIT, ...p });
const run = (events: AssistantEvent[], from: AssistantState = initialState) => events.reduce(assistantReducer, from);
const ai = (s: AssistantState) => [...s.log].reverse().find((l) => l.who === 'ai')!;
const open = (types: SpokenType[]): AssistantEvent => ({
  type: 'OPEN', today: '2026-12-20', types, available: true, permission: 'granted', visitId: '6584a1b2c3d4e5f6a7b8c9d0',
  easy: { firstName: 'Krish', greeting: 'full', actions: actionsFor(() => true), waiting: 0 }
});
/** At "What kind of visit?" for Fossil Granite, with the list the sheet opened with. */
const atType = (types: SpokenType[]) => run([
  open(types), { type: 'NEARBY', cards: [FOSSIL], rough: false }, { type: 'DONE', text: 'log a visit' },
  { type: 'CUSTOMER_HEARD', text: 'the first one', rank: { verdict: 'none', candidates: [] } }
]);
const STORY = 'Met the customer, looks like a big customer with good potential, I need to call them next week and follow up';
const FILLED = draft({ customerQuery: 'Fossil Granite', visitType: 'In-Person Sales Meeting', notes: 'Met the customer', outcome: 'Good meeting', followUp: 'Call them next week', followUpDate: '2026-12-28' });

describe('the visit types arrive after Easy opened', () => {
  it('reproduces the loop without the list, then moves to the read-back the moment the list lands', () => {
    const asked = atType([]);
    expect(asked).toMatchObject({ phase: 'ask', asking: 'type' });
    const told = run([{ type: 'DONE', text: STORY }], asked);
    const back = run([{ type: 'TURN_OK', draft: FILLED, rank: null }], told);
    // The phone can't tell the type is real without the list: it asks again (what Krish saw) …
    expect(back).toMatchObject({ phase: 'ask', asking: 'type' });
    // … until the list arrives: then the card is complete and Easy reads it back.
    const done = run([{ type: 'TYPES', types: TYPES }], back);
    expect(done.phase).toBe('confirm');
    expect(done.types).toEqual(TYPES);
    expect(ai(done).q).toBe('Save it?');
  });
  it('with the list in time, the same turn goes straight to the read-back (never asks the type twice)', () => {
    const s = run([{ type: 'TYPES', types: TYPES }], atType([]));
    expect(s).toMatchObject({ phase: 'ask', asking: 'type' });
    const done = run([{ type: 'DONE', text: STORY }, { type: 'TURN_OK', draft: FILLED, rank: null }], s);
    expect(done.phase).toBe('confirm');
    expect(done.log.filter((l) => l.who === 'ai' && l.q === 'What kind of visit do you want to log today?')).toHaveLength(1);
  });
  it('a list that arrives while the type is still unknown only updates the chips', () => {
    const s = run([{ type: 'TYPES', types: TYPES }], atType([]));
    expect(s).toMatchObject({ phase: 'ask', asking: 'type', types: TYPES });
    expect(run([{ type: 'PICK_TYPE', name: 'Quick Note' }], s).draft.visitType).toBe('Quick Note');
  });
  it('the same list again changes nothing; a closed sheet ignores it', () => {
    const s = atType(TYPES);
    expect(run([{ type: 'TYPES', types: TYPES.map((t) => ({ ...t })) }], s)).toBe(s);
    expect(run([{ type: 'TYPES', types: TYPES }])).toBe(initialState);
  });
  it('a manager changing a type mid-visit is taken in', () => {
    const s = atType(TYPES);
    const changed = TYPES.map((t) => (t.name === 'Quick Note' ? { ...t, label: 'Short note' } : t));
    expect(run([{ type: 'TYPES', types: changed }], s).types[0].label).toBe('Short note');
  });
  it('at the read-back a new list keeps the card as it is', () => {
    const s = run([{ type: 'DONE', text: STORY }, { type: 'TURN_OK', draft: FILLED, rank: null }], atType(TYPES));
    expect(s.phase).toBe('confirm');
    expect(run([{ type: 'TYPES', types: [...TYPES].reverse() }], s).phase).toBe('confirm');
  });
});

describe('a story told at "What kind of visit?"', () => {
  it('goes to the server as the story, so notes, outcome and follow-up are sorted', () => {
    const s = run([{ type: 'DONE', text: STORY }], atType(TYPES));
    expect(s).toMatchObject({ phase: 'thinking', asking: 'story', heard: STORY });
    const done = run([{ type: 'TURN_OK', draft: FILLED, rank: null }], s);
    expect(done).toMatchObject({ phase: 'confirm', storyAsked: true });
  });
  it('if the story named no type, the type is asked after it and the story is not asked again', () => {
    const s = run([{ type: 'DONE', text: STORY }, { type: 'TURN_OK', draft: { ...FILLED, visitType: '' }, rank: null }], atType(TYPES));
    expect(s).toMatchObject({ phase: 'ask', asking: 'type', storyAsked: true });
    const picked = run([{ type: 'PICK_TYPE', name: 'In-Person Sales Meeting' }], s);
    expect(picked.phase).toBe('confirm');
  });
  it('a short answer is still a type answer for the server (a type said in other words)', () => {
    const words = 'it was the usual thing';
    expect(words.split(' ').length).toBeLessThan(STORY_MIN_WORDS);
    expect(run([{ type: 'DONE', text: words }], atType(TYPES))).toMatchObject({ phase: 'thinking', asking: 'type' });
  });
  it('a type said outright is matched on the phone with no server turn, however long the sentence', () => {
    const s = run([{ type: 'DONE', text: 'it was an in-person sales meeting with the owner and his whole team today' }], atType(TYPES));
    expect(s).toMatchObject({ phase: 'ask', asking: 'story', turns: 0 });
    expect(s.draft.visitType).toBe('In-Person Sales Meeting');
  });
  it('without Easy a long answer stays a type answer (the older flow is unchanged)', () => {
    const plain = run([
      { type: 'OPEN', today: '2026-12-20', types: TYPES, available: true, permission: 'granted' },
      { type: 'DONE', text: 'Fossil Granite' }, { type: 'TURN_OK', draft: draft({ customerQuery: 'Fossil Granite' }), rank: { verdict: 'clear', candidates: [FOSSIL] } }
    ]);
    expect(plain).toMatchObject({ phase: 'ask', asking: 'type' });
    expect(run([{ type: 'DONE', text: STORY }], plain)).toMatchObject({ phase: 'thinking', asking: 'type' });
  });
});
