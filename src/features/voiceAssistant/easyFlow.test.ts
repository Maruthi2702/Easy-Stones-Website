import { describe, expect, it } from 'vitest';
import {
  actionsFor, chatReply, customersLine, EASY_ACTIONS, firstNameOf, GREETED_KEY, greetingKind, greetingLine, matchTypeWords, menuLine,
  nearbyCards, readOpening, typeAskLine
} from './easyFlow';

const TYPES = [
  { name: 'Quick Note', label: 'Quick note', active: true },
  { name: 'Scheduled in Person Sales Meeting', label: 'In-person meeting', active: true },
  { name: 'Follow Up Call', label: 'Follow-up call', active: true },
  { name: 'Old', label: 'Retired type', active: false }
];
const ACTIONS = actionsFor(() => true);

describe('the greeting', () => {
  it('uses the first word of the person\'s name, capitalised, and nothing that is not a name', () => {
    expect(firstNameOf('Krish Patel')).toBe('Krish');
    expect(firstNameOf('krish.p')).toBe('Krish');
    expect(firstNameOf('  maría  ')).toBe('María');
    expect(firstNameOf('')).toBe('');
    expect(firstNameOf(null)).toBe('');
    expect(firstNameOf('123abc')).toBe('');
  });
  it('greets in full once a day, then briefly', () => {
    expect(greetingKind(null, '2026-12-20')).toBe('full');
    expect(greetingKind('2026-12-19', '2026-12-20')).toBe('full');
    expect(greetingKind('2026-12-20', '2026-12-20')).toBe('short');
    expect(GREETED_KEY('u1')).not.toBe(GREETED_KEY('u2'));
    expect(GREETED_KEY(null)).toContain('anon');
  });
  it('says waiting visits first, and works with no name', () => {
    expect(greetingLine('Krish', 'full').say).toBe('Hey Krish, how’s your day going?');
    expect(greetingLine('Krish', 'short').q).toBe('Hi Krish, what’s next?');
    expect(greetingLine('', 'full').q).toBe('Hey, how’s your day going?');
    expect(greetingLine('Krish', 'short', 1).say).toBe('You have 1 visit waiting for you to check. Hi Krish, what’s next?');
    expect(greetingLine('Krish', 'short', 3).text).toContain('3 visits');
  });
});

describe('reading the first words', () => {
  it('small talk is chat, with a mood', () => {
    expect(readOpening('I\'m doing well', ACTIONS)).toEqual({ kind: 'chat', mood: 'good' });
    expect(readOpening('it\'s slow today', ACTIONS)).toEqual({ kind: 'chat', mood: 'slow' });
    expect(readOpening('hmm', ACTIONS)).toEqual({ kind: 'chat', mood: 'other' });
  });
  it('an action alone goes to that action; with more said it is the story', () => {
    expect(readOpening('log a visit', ACTIONS)).toEqual({ kind: 'action', id: 'log_visit' });
    expect(readOpening('I would like to log a visit please', ACTIONS)).toEqual({ kind: 'action', id: 'log_visit' });
    expect(readOpening('visit', ACTIONS)).toEqual({ kind: 'action', id: 'log_visit' });
    expect(readOpening('log a visit at Summit Countertops we dropped samples', ACTIONS)).toEqual({ kind: 'story' });
  });
  it('a long story with no action named is the story; "yes" at the menu picks the only action', () => {
    expect(readOpening('met Jeff at Summit and showed him the new quartz samples today', ACTIONS)).toEqual({ kind: 'story' });
    expect(readOpening('yes', ACTIONS, true)).toEqual({ kind: 'action', id: 'log_visit' });
    expect(readOpening('yes', ACTIONS)).toEqual({ kind: 'chat', mood: 'other' });
    expect(readOpening('banana', ACTIONS, true)).toEqual({ kind: 'unclear' });
    expect(readOpening('', ACTIONS)).toEqual({ kind: 'unclear' });
  });
  it('answers small talk in one line, and offers the actions', () => {
    expect(chatReply('good')).toBe('Glad to hear it.');
    expect(chatReply('slow')).toBe('Hope it picks up.');
    expect(chatReply('other')).toBe('Okay.');
    expect(menuLine(ACTIONS, 'Glad to hear it.').say).toBe('Glad to hear it. Do you want to log a visit today?');
    expect(menuLine([]).q).toBe('What can I do for you?');
    const many = [...EASY_ACTIONS, { ...EASY_ACTIONS[0], say: 'add a resource' }, { ...EASY_ACTIONS[0], say: 'plan a day' }];
    expect(menuLine(many).q).toBe('Do you want to log a visit or add a resource, or something else?');
    expect(actionsFor(() => false)).toEqual([]);
  });
});

describe('which customer', () => {
  it('turns the nearby answer into cards: a stop says when, a near one how far', () => {
    const cards = nearbyCards([
      { id: 'a', label: 'Summit', city: 'Kent', miles: 0, stoppedAt: '2026-12-20T20:10:00Z' },
      { id: 'b', label: 'Cascade', city: '', miles: 0.04 },
      { id: 'c', label: 'Pacific', city: 'Tacoma', miles: 2.36 },
      { id: 'd', label: 'Nowhere', city: '', miles: 0 }
    ], () => '2:10 PM');
    expect(cards.map((c) => c.note)).toEqual(['Stopped here at 2:10 PM, not logged', 'right here', '2.4 miles', '']);
  });
  it('reads the first three aloud, numbered, and says when it is still looking or has none', () => {
    const cards = ['A', 'B', 'C', 'D'].map((l, i) => ({ id: l, label: l, city: i === 0 ? 'Kent' : '' }));
    const line = customersLine(cards);
    expect(line.say).toBe('Which customer? 1, A in Kent. 2, B. 3, C. Or say another name.');
    expect(customersLine(cards, { rough: true }).text).toBe('Customers around here:');
    expect(customersLine([], { loading: true }).text).toBe('Finding customers near you…');
    expect(customersLine([]).say).toContain('Someone else');
  });
});

describe('what kind of visit', () => {
  it('names the managers\' first three labels, in their order', () => {
    expect(typeAskLine(TYPES, 'Summit in Kent').say).toBe('Got it, Summit in Kent. What kind of visit do you want to log today? quick note, in-person meeting, or follow-up call?');
    expect(typeAskLine([TYPES[0]], '').say).toBe('What kind of visit do you want to log today? quick note?');
    expect(typeAskLine([], '').say).toBe('What kind of visit do you want to log today?');
  });
  it('matches a type said outright or sounding like exactly one, never a hidden one', () => {
    expect(matchTypeWords('just a quick note', TYPES)).toBe('Quick Note');
    expect(matchTypeWords('it was an in-person meeting', TYPES)).toBe('Scheduled in Person Sales Meeting');
    expect(matchTypeWords('follow up call', TYPES)).toBe('Follow Up Call');
    expect(matchTypeWords('quik note', TYPES)).toBe('Quick Note');
    expect(matchTypeWords('retired type', TYPES)).toBe('');
    expect(matchTypeWords('the usual kind', TYPES)).toBe('');
    expect(matchTypeWords('', TYPES)).toBe('');
    expect(matchTypeWords('quick note', [])).toBe('');
  });
});
