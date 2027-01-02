// The voice assistant's outcome and follow-up stay the rep's own words (2026-12-20, Krish's test on build 23), and a day of the month
// said with the follow-up is its date. Positive and negative cases for every rule in spokenGrounding.ts, then through cleanSpokenVisit.
import { describe, expect, it } from 'vitest';
import {
  addedWords, dayOfMonthSaid, followUpDayFrom, groundField, hasNegative, nextDayOfMonth, plainWords, quotedFrom, saysNothing, tidyQuote
} from './spokenGrounding';
import { cleanSpokenVisit, spokenVisitInstruction, spokenVisitSchema } from './assistantVisit';
import type { SpokenType } from './assistantVisit';

// What the server heard in Krish's test, word for word.
const KRISH = 'Me the customer looks like they are a big customer and they have good potential to grow the business Also we figured out we have some nice plans for the 2027 so we need to get over them better price and I need to call them next week and follow up on what\'s going on On the par for the 27th So yeah it\'s a good meeting and we have a nice chat about the color and our company and their company and everything good';
const KRISH_FOLLOW = 'I need to call them next week and follow up on what\'s going on On the par for the 27th';
const TODAY = '2026-12-20';

describe('plain words and quotes', () => {
  it('compares words without case, punctuation or apostrophes', () => {
    expect(plainWords('What\'s going on, Dec. 27th?')).toEqual(['whats', 'going', 'on', 'dec', '27th']);
    expect(plainWords('')).toEqual([]);
  });
  it('a quote counts only when it is really in what was said', () => {
    expect(quotedFrom(KRISH_FOLLOW, KRISH)).toBe(true);
    expect(quotedFrom('follow up on the color palette', KRISH)).toBe(false);
    expect(quotedFrom('', KRISH)).toBe(false);
    expect(quotedFrom('...', KRISH)).toBe(false);
    // Part of a word is not a quote ("on" inside "going").
    expect(quotedFrom('oing', KRISH)).toBe(false);
  });
});

describe('words added to a field', () => {
  it('finds the guessed word', () => {
    expect(addedWords('Call customer next week and follow up on the color palette for 2027', KRISH_FOLLOW)).toEqual(['customer', 'color', 'palette', '2027']);
  });
  it('allows trimming, re-ordering and another form of the same word', () => {
    expect(addedWords('Call them next week', KRISH_FOLLOW)).toEqual([]);
    expect(addedWords('Calling about pricing', 'call him about the price')).toEqual([]);
    expect(addedWords('Send the samples to them', 'send samples')).toEqual([]);
  });
  it('a number must be the number said', () => {
    expect(addedWords('Follow up on the 27th', 'follow up on the 27th')).toEqual([]);
    expect(addedWords('Follow up in 2027', 'follow up on the 27th')).toEqual(['2027']);
  });
});

describe('tidying the rep\'s words into a field', () => {
  it('drops how the sentence started and capitalises', () => {
    expect(tidyQuote(KRISH_FOLLOW)).toBe('Call them next week and follow up on what\'s going on On the par for the 27th');
    expect(tidyQuote('and so I\'ll send them the quote.')).toBe('Send them the quote');
    expect(tidyQuote('we need to bring samples')).toBe('Bring samples');
    expect(tidyQuote('gonna call Jeff')).toBe('Call Jeff');
    expect(tidyQuote('  good meeting!  ')).toBe('Good meeting');
  });
  it('leaves words that only look like a start alone, and nothing stays nothing', () => {
    expect(tidyQuote('Illinois order next week')).toBe('Illinois order next week');
    expect(tidyQuote('')).toBe('');
    expect(tidyQuote('I need to')).toBe('I need to');
  });
});

describe('grounding a field', () => {
  it('Krish\'s follow-up: the guess is replaced by his own words', () => {
    expect(groundField('Call customer next week and follow up on the color palette for 2027', KRISH_FOLLOW, KRISH))
      .toBe('Call them next week and follow up on what\'s going on On the par for the 27th');
  });
  it('a tidy made only of the rep\'s words is kept as Claude wrote it', () => {
    expect(groundField('Good meeting', 'So yeah it\'s a good meeting', KRISH)).toBe('Good meeting');
    expect(groundField('Call them next week', KRISH_FOLLOW, KRISH)).toBe('Call them next week');
  });
  it('a made-up quote counts as none: the field is checked against everything said', () => {
    expect(groundField('Call them next week', 'call them tomorrow', KRISH)).toBe('Call them next week');
    expect(groundField('Send the color palette', 'send the palette', KRISH)).toBe('');
  });
  it('no quote and a word nobody said: the field is left empty rather than guessed', () => {
    expect(groundField('Wants a quote', '', 'they liked the white quartz')).toBe('');
  });
  it('an empty field stays empty', () => {
    expect(groundField('', KRISH_FOLLOW, KRISH)).toBe('');
    expect(groundField('   ', KRISH_FOLLOW, KRISH)).toBe('');
  });
});

describe('a day of the month said with the follow-up', () => {
  it('reads the day, with or without its month', () => {
    expect(dayOfMonthSaid(KRISH_FOLLOW)).toEqual({ day: 27, month: null });
    expect(dayOfMonthSaid('call him on January 5th')).toEqual({ day: 5, month: 0 });
    expect(dayOfMonthSaid('Dec 3')).toEqual({ day: 3, month: 11 });
    expect(dayOfMonthSaid('the 2nd of March')).toEqual({ day: 2, month: 2 });
    expect(dayOfMonthSaid('sept 21st')).toEqual({ day: 21, month: 8 });
  });
  it('is not fooled by plain numbers, years, or a month that is also a word', () => {
    expect(dayOfMonthSaid('send 27 slabs')).toBeNull();
    expect(dayOfMonthSaid('plans for 2027')).toBeNull();
    expect(dayOfMonthSaid('we may 2 of them')).toBeNull();
    expect(dayOfMonthSaid('may 2nd')).toEqual({ day: 2, month: 4 });
    expect(dayOfMonthSaid('the 45th')).toBeNull();
    expect(dayOfMonthSaid('')).toBeNull();
  });
  it('two different days are not clear: none is taken', () => {
    expect(dayOfMonthSaid('the 3rd or the 4th')).toBeNull();
    expect(dayOfMonthSaid('the 3rd, yes the 3rd of January')).toEqual({ day: 3, month: 0 });
  });
  it('finds the next such day from today', () => {
    expect(nextDayOfMonth({ day: 27, month: null }, TODAY)).toBe('2026-12-27');
    expect(nextDayOfMonth({ day: 20, month: null }, TODAY)).toBe('2026-12-20');
    expect(nextDayOfMonth({ day: 5, month: null }, TODAY)).toBe('2027-01-05');
    expect(nextDayOfMonth({ day: 30, month: null }, '2027-01-31')).toBe('2027-03-30'); // February has no 30th
    expect(nextDayOfMonth({ day: 5, month: 0 }, TODAY)).toBe('2027-01-05');
    expect(nextDayOfMonth({ day: 29, month: 1 }, TODAY)).toBe(''); // no February 29th within a year
    expect(nextDayOfMonth({ day: 3, month: null }, 'not a day')).toBe('');
  });
  it('the day said wins over the date worked out from "next week"; nothing said keeps Claude\'s', () => {
    expect(followUpDayFrom('2026-12-28', KRISH_FOLLOW, KRISH, TODAY)).toBe('2026-12-27');
    expect(followUpDayFrom('2026-12-28', 'call them next week', 'call them next week', TODAY)).toBe('2026-12-28');
    expect(followUpDayFrom('2026-12-28', 'the 27th', 'nothing like it', TODAY)).toBe('2026-12-28');
    expect(followUpDayFrom('2026-12-28', 'the 31st of February', 'the 31st of February', TODAY)).toBe('2026-12-28');
  });
});

describe('through cleanSpokenVisit (what the server keeps of Claude\'s answer)', () => {
  const types: SpokenType[] = [{ name: 'In-Person Sales Meeting', label: 'In-Person Sales Meeting', active: true }];
  const claude = {
    customerQuery: '', cityHint: '', visitType: 'In-Person Sales Meeting', visitDate: '',
    notes: 'Met the customer.', outcome: 'Good meeting', outcomeSaid: 'it\'s a good meeting',
    followUp: 'Call customer next week and follow up on the color palette for 2027', followUpSaid: KRISH_FOLLOW, followUpDate: '2026-12-28'
  };
  it('Krish\'s turn: his own follow-up words and the 27th', () => {
    const v = cleanSpokenVisit(claude, { types, today: TODAY, said: KRISH });
    expect(v.followUp).toBe('Call them next week and follow up on what\'s going on On the par for the 27th');
    expect(v.followUpDate).toBe('2026-12-27');
    expect(v.outcome).toBe('Good meeting');
    expect(v).not.toHaveProperty('followUpSaid');
    expect(v).not.toHaveProperty('outcomeSaid');
  });
  it('a draft sent back by the phone (no words with it) is not re-checked', () => {
    const v = cleanSpokenVisit(claude, { types, today: TODAY });
    expect(v.followUp).toBe(claude.followUp);
    expect(v.followUpDate).toBe('2026-12-28');
  });
  it('an invented outcome with no words behind it is dropped', () => {
    const v = cleanSpokenVisit({ ...claude, outcome: 'Placed an order', outcomeSaid: '' }, { types, today: TODAY, said: KRISH });
    expect(v.outcome).toBe('');
  });
  it('asks Claude for the words each came from, and tells it not to guess', () => {
    const schema = spokenVisitSchema(types) as { required: string[]; properties: Record<string, unknown> };
    expect(schema.required).toEqual(expect.arrayContaining(['outcomeSaid', 'followUpSaid']));
    expect(Object.keys(schema.properties)).toEqual(expect.arrayContaining(['outcomeSaid', 'followUpSaid']));
    const rules = spokenVisitInstruction(types);
    expect(rules).toMatch(/never fill it with a guess/);
    expect(rules).toMatch(/on the 27th/);
  });
});

// 2026-12-31, Easy's story tests: a dropped "not", fields that only say "none", and ordinals that count things.
describe('a negative the tidy dropped', () => {
  const said = 'had a call about pricing, they are not interested at this price';
  it('falls back to the rep\'s words when the tidy loses "not" / "won\'t"', () => {
    expect(groundField('Interested at this price', 'they are not interested at this price', said)).toBe('They are not interested at this price');
    expect(groundField('Will order in February', 'they won\'t order until February', 'they won\'t order until February')).toBe('They won\'t order until February');
  });
  it('keeps a tidy that kept the negative', () => {
    expect(groundField('Not interested', 'they are not interested at this price', said)).toBe('Not interested');
    expect(groundField('Won\'t order yet', 'they won\'t order yet', 'they won\'t order yet')).toBe('Won\'t order yet');
  });
  it('a self-correction ("no wait") is not a negative', () => {
    expect(hasNegative('call them on the 5th, no wait the 8th')).toBe(false);
    expect(hasNegative('no actually make it Monday')).toBe(false);
    expect(groundField('Call them', 'call them on the 5th, no wait the 8th', 'call them on the 5th, no wait the 8th')).toBe('Call them');
  });
  it('with no usable quote the old rule stands (the rule needs the words the field came from)', () => {
    expect(groundField('Interested', 'something never said', said)).toBe('Interested');
    expect(hasNegative('')).toBe(false);
  });
});

describe('a field that only says there is nothing', () => {
  it.each(['None', 'none.', 'Nothing', 'N/A', 'No follow up needed', 'No follow-up', 'no followups for now', 'Not needed', 'no outcome yet',
    'No next steps', 'There\'s no need to follow up', 'We don\'t need a follow up', 'No'])('"%s" is empty', (t) => {
    expect(saysNothing(t)).toBe(true);
    expect(groundField(t, t, `outcome ${t}`)).toBe('');
  });
  it.each(['Not interested', 'No samples left, send more', 'Nothing in stock, order Monday', 'Follow up Friday', 'None of the colors fit'])('"%s" is a real field', (t) => {
    expect(saysNothing(t)).toBe(false);
  });
  it('a tidy that is real but came from a "none" quote is dropped, not replaced by "none"', () => {
    expect(groundField('Send pricing', 'none', 'outcome none')).toBe('');
  });
});

describe('an ordinal that counts a thing', () => {
  it.each(['the 2nd kitchen next week', 'the 3rd floor job Monday', 'quote for the first and 2nd slabs by Friday', 'their 4th location'])('"%s" has no day of the month', (t) => {
    expect(dayOfMonthSaid(t)).toBeNull();
  });
  it.each([
    ['on the 27th to check the quote', 27], ['the 5th in the morning', 5], ['by the 8th, Friday', 8], ['on the 9th Friday', 9], ['the 12th', 12],
    ['January 5th order', 5], ['the 3rd of next month', 3]
  ] as const)('"%s" is still day %i', (t, day) => {
    expect(dayOfMonthSaid(t)?.day).toBe(day);
  });
  it('the model\'s "next week" stands when the ordinal counted something', () => {
    const said = 'they want pricing on the 2nd kitchen, I will send it next week';
    expect(followUpDayFrom('2027-01-04', 'pricing on the 2nd kitchen, I will send it next week', said, '2026-12-31')).toBe('2027-01-04');
  });
});

describe('cleanSpokenVisit and "nothing"', () => {
  const t: SpokenType[] = [{ name: 'Call', label: 'Call', active: true, fields: { notes: true, outcome: true, followUp: 'optional' } }];
  it('a follow-up that is "no follow-up needed" takes its day with it', () => {
    const v = cleanSpokenVisit({ followUp: 'No follow up needed', followUpSaid: 'no follow up needed', followUpDate: '2027-01-04' }, { types: t, today: '2026-12-31', said: 'no follow up needed' });
    expect(v).toMatchObject({ followUp: '', followUpDate: '' });
  });
  it('a day with only "none" quoted and no words is dropped too', () => {
    const v = cleanSpokenVisit({ followUp: '', followUpSaid: 'none', followUpDate: '2027-01-04' }, { types: t, today: '2026-12-31', said: 'follow up none' });
    expect(v.followUpDate).toBe('');
  });
  it('a day alone, with no "none", is still a follow-up', () => {
    const v = cleanSpokenVisit({ followUp: '', followUpSaid: '', followUpDate: '2027-01-04' }, { types: t, today: '2026-12-31', said: 'monday' });
    expect(v.followUpDate).toBe('2027-01-04');
  });
  it('a draft sent back by a client with outcome "None" comes back empty; its other fields are kept', () => {
    expect(cleanSpokenVisit({ outcome: 'None', followUp: 'Call him' }, { types: t, today: '2026-12-31' })).toMatchObject({ outcome: '', followUp: 'Call him' });
  });
});
