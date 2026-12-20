import { describe, expect, it } from 'vitest';
import { EMPTY_SPOKEN_VISIT } from '../../utils/assistantVisit';
import {
  addLine, LOG_MAX, OPENING, pickLine, placeOf, questionLine, readBackLine, repLine, spokenDay, typeLabelOf
} from './assistantLines';

const TODAY = '2026-12-19';
const TYPES = [{ name: 'Sample Drop', label: 'Sample drop-off', active: true }];
const KENT = { id: 'c1', label: 'Summit Stone Works', city: 'Kent' };
const BELL = { id: 'c2', label: 'Summit Stone Works', city: 'Bellingham' };

describe('spokenDay', () => {
  it('says today / yesterday / tomorrow, else the weekday and date in full', () => {
    expect(spokenDay(TODAY, TODAY)).toBe('today');
    expect(spokenDay('2026-12-18', TODAY)).toBe('yesterday');
    expect(spokenDay('2026-12-20', TODAY)).toBe('tomorrow');
    expect(spokenDay('2026-12-21', TODAY)).toBe('Monday, December 21');
    expect(spokenDay('nope', TODAY)).toBe('');
  });
});

describe('the lines', () => {
  it('names a customer with its city, and a type by its label', () => {
    expect(placeOf(KENT)).toBe('Summit Stone Works in Kent');
    expect(placeOf({ ...KENT, city: '' })).toBe('Summit Stone Works');
    expect(placeOf(null)).toBe('');
    expect(typeLabelOf(TYPES, 'Sample Drop')).toBe('Sample drop-off');
    expect(typeLabelOf(TYPES, 'Other')).toBe('Other');
  });
  it('the opening is shown, not said', () => {
    expect(OPENING.silent).toBe(true);
  });
  it('a question acknowledges what was just understood', () => {
    const q = questionLine('type', { justPicked: KENT });
    expect(q.text).toBe('Got it, Summit Stone Works in Kent.');
    expect(q.q).toBe('What kind of visit was it?');
    expect(q.say).toBe('Got it, Summit Stone Works in Kent. What kind of visit was it?');
    expect(questionLine('notes', { heardSomething: true }).say).toBe('Got it. What happened? Say the notes.');
    expect(questionLine('outcome', {}).say).toBe('What was the outcome? You can say none.');
  });
  it('a customer nobody matches says what was heard', () => {
    const q = questionLine('customer', { customerMiss: 'Zebra Plumbing' });
    expect(q.q).toBe('I didn’t catch the customer');
    expect(q.text).toContain('Zebra Plumbing');
    expect(q.say).not.toContain('“');
    expect(questionLine('customer', {}).say).toBe('Which customer was it?');
  });
  it('"Which one?" reads out the places', () => {
    const same = pickLine([KENT, BELL], 'summit');
    expect(same.q).toBe('Which one?');
    expect(same.text).toBe('I found two Summit Stone Works.');
    expect(same.say).toContain('the one in Kent, or the one in Bellingham?');
    const mixed = pickLine([KENT, { id: 'c3', label: 'Summit Stone', city: '' }], 'summit');
    expect(mixed.text).toContain('sound like');
    expect(mixed.say).toContain('Summit Stone Works in Kent, or Summit Stone?');
    expect(pickLine([KENT], 'x').say).toContain('the one in Kent?');
  });
  it('the read-back says the whole visit, then "Save it?"', () => {
    const line = readBackLine({
      customer: KENT, types: TYPES, today: TODAY,
      draft: { ...EMPTY_SPOKEN_VISIT, visitType: 'Sample Drop', notes: 'left Calacatta Gold samples', outcome: 'Wants a quote', followUp: 'send the quote', followUpDate: '2026-12-21' }
    });
    expect(line.q).toBe('Save it?');
    expect(line.text).toBe('Summit Stone Works in Kent, sample drop-off, today. Left Calacatta Gold samples. Outcome: wants a quote. Follow up Monday, December 21 to send the quote.');
    expect(line.say.endsWith('Save it?')).toBe(true);
    // What the visit type doesn't use is not read out.
    const short = readBackLine({ customer: KENT, types: TYPES, today: TODAY, draft: { ...EMPTY_SPOKEN_VISIT, visitType: 'Sample Drop', notes: 'x', outcome: 'y', followUpDate: '2026-12-20' }, fields: { notes: false, outcome: false, followUp: 'none' } });
    expect(short.text).toBe('Summit Stone Works in Kent, sample drop-off, today.');
    const dateOnly = readBackLine({ customer: null, types: TYPES, today: TODAY, draft: { ...EMPTY_SPOKEN_VISIT, followUp: 'to call back' } });
    expect(dateOnly.text).toBe('Today. Follow up to call back.');
  });
  it('adds lines with ids, never repeats the assistant back to back, and keeps a bounded log', () => {
    let log = addLine([], 'ai', OPENING);
    expect(log).toEqual([{ id: 1, who: 'ai', ...OPENING }]);
    expect(addLine(log, 'ai', OPENING)).toBe(log);
    log = addLine(log, 'rep', repLine('hi'));
    expect(addLine(log, 'ai', OPENING)).toHaveLength(3);
    for (let i = 0; i < LOG_MAX + 5; i++) log = addLine(log, 'rep', repLine(String(i)));
    expect(log).toHaveLength(LOG_MAX);
    expect(log[log.length - 1].id).toBeGreaterThan(LOG_MAX);
  });
});

describe('lower (2026-12-20: the read-back showed "in-Person Sales Meeting")', () => {
  it('lower-cases only a first word capitalised for the sentence', async () => {
    const { lower } = await import('./assistantLines');
    expect(lower('Good meeting')).toBe('good meeting');
    expect(lower('Call Jeff next week')).toBe('call Jeff next week');
    expect(lower('In-Person Sales Meeting')).toBe('In-Person Sales Meeting');
    expect(lower('SPS order')).toBe('SPS order');
    expect(lower('quick note')).toBe('quick note');
    expect(lower('')).toBe('');
  });
});
