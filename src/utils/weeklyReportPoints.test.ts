import { describe, expect, it } from 'vitest';
import { emptySections, emptyFacts } from './weeklyReport.ts';
import type { Point, Sections } from './weeklyReport.ts';
import {
  applyEdit, cleanSection, cleanSections, cleanText, customersOfRefs, dayName, factsDraft, hasContent, knownRefsOf, mergeRefresh, newPointId,
  numbersLine, plural, pointCount, readSections, salesLine, sectionsToSend, signatureOf, unmentionedCustomers
} from './weeklyReportPoints.ts';
import { WEEK, hex, sampleFacts } from './weeklyReportFixtures.ts';

let n = 0;
const id = () => `id${++n}`;
const pt = (over: Partial<Point> = {}): Point => ({ id: id(), text: 'A point', refs: [], origin: 'rep', ...over });

describe('words', () => {
  it('folds a note onto one line and drops control characters', () => {
    expect(cleanText('  line one\n\nline\ttwo \u0000\u200bend ')).toBe('line one line two end');
    expect(cleanText('x'.repeat(2000))).toHaveLength(1200);
    expect(cleanText(null)).toBe('');
  });
  it('names days and counts', () => {
    expect(dayName('2026-12-15')).toBe('Tue Dec 15');
    expect(dayName('garbage')).toBe('garbage');
    expect(plural(1, 'visit')).toBe('1 visit');
    expect(plural(2, 'visit')).toBe('2 visits');
  });
  it('writes the numbers line from the counts, never from Claude', () => {
    expect(numbersLine(sampleFacts().numbers)).toBe('5 visits (2 Showroom visit, 2 Call, 1 Jobsite visit) to 3 customers · 1 new customer · 1 display placed · 1 follow-up closed');
    expect(numbersLine(emptyFacts(WEEK, { id: 'u', name: 'U' }).numbers)).toBe('No visits logged');
    expect(numbersLine({ visitsTotal: 1, visitsByType: [], customersSeen: 1, newCustomers: 0, displaysPlaced: 2, bindersPlaced: 6, followUpsClosed: 0 })).toBe('1 visit to 1 customer · 2 displays and 6 binders placed');
  });
  it('words the sales line with its goal and the upload it came from', () => {
    expect(salesLine(sampleFacts().sales)).toBe('December sales $84,200 of $120,000 goal (70%), as of the SPS upload on Fri Dec 18');
    expect(salesLine({ month: '2026-12', monthName: 'December', salesCents: 100000, goalCents: null, asOf: '2026-12-18' })).toBe('December sales $1,000, as of the SPS upload on Fri Dec 18');
    expect(salesLine(null)).toBe('');
  });
});

describe('cleaning what the screen sends', () => {
  it('keeps good points and drops empty, malformed and over-long ones', () => {
    const list = cleanSection([
      { id: 'a1', text: ' Visited Acme ', refs: [`v:${hex(1)}`, 'x:bad', 'junk', `v:${hex(1)}`, `l:${hex(2)}`], origin: 'ai', edited: true, customerId: hex(1) },
      { text: '   ' }, null, 'string', { id: 'a1', text: 'same id twice' }, { text: 'no id', origin: 'weird' }
    ], 'accomplished');
    expect(list).toHaveLength(3);
    expect(list[0]).toMatchObject({ id: 'a1', text: 'Visited Acme', refs: [`v:${hex(1)}`], origin: 'ai', edited: true, customerId: hex(1) });
    expect(list[1]!.id).not.toBe('a1');
    expect(list[2]).toMatchObject({ origin: 'rep', refs: [] });
    expect(cleanSection('nope', 'plan')).toEqual([]);
    expect(cleanSection(Array.from({ length: 60 }, (_, i) => ({ text: `p${i}` })), 'plan')).toHaveLength(40);
  });
  it('lets only ideas carry Keep', () => {
    expect(cleanSection([{ text: 'Try it', kept: true }], 'ideas')[0]!.kept).toBe(true);
    expect(cleanSection([{ text: 'Try it' }], 'ideas')[0]!.kept).toBe(false);
    expect(cleanSection([{ text: 'Not an idea', kept: true }], 'plan')[0]!.kept).toBeUndefined();
  });
  it('reads a stored or missing value as five lists', () => {
    expect(readSections(undefined)).toEqual(emptySections());
    expect(Object.keys(cleanSections({ plan: [{ text: 'x' }] }))).toEqual(['accomplished', 'plan', 'activities', 'issues', 'ideas']);
    expect(pointCount(readSections({ plan: [{ text: 'x' }], issues: [{ text: 'y' }] }))).toBe(2);
    expect(newPointId()).toMatch(/^p[a-z0-9]+$/);
  });
  it('sends sections 1–4 whole and only the ideas the rep kept', () => {
    const s = emptySections();
    s.plan = [pt()]; s.ideas = [pt({ kept: true, text: 'keep' }), pt({ kept: false, text: 'drop' })];
    expect(sectionsToSend(s).ideas.map((p) => p.text)).toEqual(['keep']);
    expect(sectionsToSend(s).plan).toHaveLength(1);
    expect(hasContent(s)).toBe(true);
    expect(hasContent({ ...emptySections(), ideas: [pt()] })).toBe(false);
  });
});

describe('saving an edit', () => {
  const known = new Set([`v:${hex(11)}`, `v:${hex(12)}`]);
  const stored = (): Sections => ({
    ...emptySections(),
    accomplished: [pt({ id: 'ai1', text: 'AI wrote this', refs: [`v:${hex(11)}`], origin: 'ai' }), pt({ id: 'ai2', text: 'And this', refs: [`v:${hex(12)}`], origin: 'ai' }), pt({ id: 'mine', text: 'Mine', origin: 'rep' })],
    ideas: [pt({ id: 'i1', text: 'Idea', origin: 'ai', kept: false })]
  });

  it('marks an AI point the rep reworded as edited, and keeps what it cites whatever the screen sends', () => {
    const { sections } = applyEdit(stored(), { accomplished: [{ id: 'ai1', text: 'Reworded', refs: [], origin: 'rep' }, { id: 'ai2', text: 'And this', refs: [`v:${hex(12)}`] }, { id: 'mine', text: 'Mine' }], ideas: [{ id: 'i1', text: 'Idea', kept: true }] }, [], known);
    const [a, b, c] = sections.accomplished;
    expect(a).toMatchObject({ id: 'ai1', text: 'Reworded', origin: 'ai', edited: true, refs: [`v:${hex(11)}`] });
    expect(b!.edited).toBeUndefined();
    expect(c).toMatchObject({ origin: 'rep' });
    expect(sections.ideas[0]).toMatchObject({ kept: true });
  });
  it('remembers an AI point the rep deleted, but not their own', () => {
    const r = applyEdit(stored(), { accomplished: [{ id: 'ai2', text: 'And this' }], ideas: [] }, [], known);
    expect(r.dismissed).toContain(`v:${hex(11)}`);
    expect(r.dismissed.some((d) => d.includes('mine'))).toBe(false);
    expect(r.dismissed).toHaveLength(2); // the deleted AI point and the deleted idea (by its words)
    expect(r.dismissed).toContain('t:idea');
    expect(r.sections.accomplished.map((p) => p.id)).toEqual(['ai2']);
  });
  it('makes a new point the rep adds theirs, and trusts only refs the week really holds', () => {
    const { sections } = applyEdit(stored(), { accomplished: [{ id: 'n1', text: 'Typed by hand', refs: [`v:${hex(11)}`, `v:${hex(99)}`] }, { id: 'n2', text: 'Free text' }], ideas: [{ id: 'n3', text: 'My idea' }] }, [], known);
    expect(sections.accomplished[0]).toMatchObject({ origin: 'facts', refs: [`v:${hex(11)}`] });
    expect(sections.accomplished[1]).toMatchObject({ origin: 'rep', refs: [] });
    expect(sections.ideas[0]).toMatchObject({ origin: 'rep', kept: true });
  });
  it('carries a customer on a point and keeps the dismissed list bounded', () => {
    const prev = { ...emptySections(), activities: [pt({ id: 'c1', text: 'About Acme', refs: [`v:${hex(11)}`], origin: 'ai', customerId: hex(1) })] };
    const many = Array.from({ length: 500 }, (_, i) => `sig${i}`);
    const r = applyEdit(prev, { activities: [{ id: 'c1', text: 'About Acme' }, { id: 'new', text: 'Typed', customerId: hex(2) }] }, many, known);
    expect(r.sections.activities[0]).toMatchObject({ customerId: hex(1) });
    expect(r.sections.activities[1]).toMatchObject({ customerId: hex(2) });
    expect(r.dismissed.length).toBeLessThanOrEqual(400);
  });
});

describe('refresh from my log keeps my edits', () => {
  const ref = (k: number) => `v:${hex(k)}`;
  it('keeps what the rep wrote or reworded, replaces untouched AI points, and skips what was already said or deleted', () => {
    const current: Sections = {
      ...emptySections(),
      accomplished: [
        pt({ id: 'a', text: 'Old AI, untouched', refs: [ref(1)], origin: 'ai' }),
        pt({ id: 'b', text: 'Reworded by the rep', refs: [ref(2)], origin: 'ai', edited: true }),
        pt({ id: 'c', text: 'Typed by the rep', origin: 'rep' })
      ],
      activities: [pt({ id: 'd', text: 'Edited Acme', refs: [ref(1)], origin: 'ai', edited: true, customerId: hex(1) })],
      ideas: [pt({ id: 'e', text: 'Kept idea', origin: 'ai', kept: true }), pt({ id: 'f', text: 'Unkept idea', origin: 'ai', kept: false })]
    };
    const fresh: Sections = {
      ...emptySections(),
      accomplished: [
        pt({ id: 'n1', text: 'New AI about visit 1', refs: [ref(1)], origin: 'ai' }),
        pt({ id: 'n2', text: 'New AI about visit 2 (already reworded)', refs: [ref(2)], origin: 'ai' }),
        pt({ id: 'n3', text: 'New AI about visit 3', refs: [ref(3)], origin: 'ai' }),
        pt({ id: 'n4', text: 'Deleted before', refs: [ref(4)], origin: 'ai' }),
        pt({ id: 'n5', text: 'Same words as a kept point', refs: [], origin: 'ai' })
      ],
      activities: [pt({ id: 'n6', text: 'Acme again', refs: [ref(9)], origin: 'ai', customerId: hex(1) }), pt({ id: 'n7', text: 'Bayside', refs: [ref(5)], origin: 'ai', customerId: hex(2) })],
      ideas: [pt({ id: 'n8', text: 'Fresh idea', origin: 'ai', kept: false })]
    };
    fresh.accomplished[4]!.text = 'Typed by the rep';
    const merged = mergeRefresh(current, fresh, [ref(4)]);
    expect(merged.accomplished.map((p) => p.id)).toEqual(['b', 'c', 'n1', 'n3']); // n5 says what the rep already wrote
    expect(merged.activities.map((p) => p.id)).toEqual(['d', 'n7']); // Acme is the rep's already
    expect(merged.ideas.map((p) => p.id)).toEqual(['e', 'n8']); // the unkept old idea is replaced
  });
  it('never exceeds the section limit and drops repeats inside the new draft', () => {
    const fresh = { ...emptySections(), plan: Array.from({ length: 60 }, (_, i) => pt({ id: `x${i}`, text: `t${i}`, refs: [`s:${hex(100 + i)}`], origin: 'ai' })) };
    fresh.plan.push({ ...fresh.plan[0]!, id: 'dup' });
    const merged = mergeRefresh(emptySections(), fresh, []);
    expect(merged.plan).toHaveLength(40);
    expect(merged.plan.find((p) => p.id === 'dup')).toBeUndefined();
  });
  it('signs a point by what it cites, else by its first words', () => {
    expect(signatureOf({ refs: ['v:b', 'v:a', 'v:a'], text: 'x' })).toBe('v:a|v:b');
    expect(signatureOf({ refs: [], text: '  Try THIS  ' })).toBe('t:try this');
  });
});

describe('the facts-only draft', () => {
  const f = sampleFacts();
  const draft = factsDraft(f, id);

  it('writes the week under the headings from the facts, citing every line', () => {
    expect(draft.accomplished.map((p) => p.text)).toEqual([
      '2 Showroom visits: Acme Stone, Cedar Kitchens.', '2 Call visits: Acme Stone, Cedar Kitchens.', '1 Jobsite visit: Bayside Builders.',
      'Placed 1 display.', 'Closed 1 follow-up.'
    ]);
    expect(draft.plan.map((p) => p.refs[0]?.[0])).toEqual(['s', 'd', 'c']);
    expect(draft.plan[0]!.text).toBe('Mon Dec 21 9:00 AM: Visit with Bayside Builders — Bring porcelain samples.');
    expect(draft.plan[2]!.text).toContain('9 days overdue');
    expect(draft.activities).toHaveLength(4); // three customers and a lead
    expect(draft.activities[0]).toMatchObject({ customerId: hex(1), origin: 'facts' });
    expect(draft.activities[0]!.text).toContain('Quote to follow');
    expect(draft.activities[3]!.text).toContain('Harbor Point Apartments');
    expect(draft.issues[0]!.text).toBe('Lost sale: Acme Stone — Calacatta Gold ($8,200); reason: Price; went to Stone Depot.');
    expect(draft.ideas).toEqual([]);
  });
  it('cites only lines the week holds', () => {
    const known = knownRefsOf(f);
    for (const list of Object.values(draft)) for (const p of list) for (const r of p.refs) expect(known.has(r)).toBe(true);
  });
  it('is empty for an empty week, and says "an overdue follow-up" and "a customer" when it must', () => {
    expect(factsDraft(emptyFacts(WEEK, { id: 'u', name: 'U' }))).toEqual(emptySections());
    const g = sampleFacts();
    g.next.followUpsDue = [{ ...g.next.followUpsDue[0]!, overdue: true, note: '' }];
    g.next.overdueCustomers = [{ ...g.next.overdueCustomers[0]!, customerId: 'ghost', daysOverdue: 0 }];
    g.lostSales = [{ ...g.lostSales[0]!, customerName: '', customerId: 'ghost', valueCents: null, reason: '', competitor: '' }];
    const d = factsDraft(g, id);
    expect(d.plan[1]!.text).toBe('Overdue follow-up with Acme Stone (due Tue Dec 22).');
    expect(d.plan[2]!.text).toBe('a customer is due for a visit (was due Thu Dec 10).');
    expect(d.issues[0]!.text).toBe('Lost sale: a customer — Calacatta Gold.');
  });
  it('offers the customers no point mentions yet', () => {
    const s = { ...emptySections(), activities: [pt({ text: 'Acme covered', customerId: hex(1), refs: [`v:${hex(11)}`] })] };
    const list = unmentionedCustomers(s, f, id);
    expect(list.map((x) => x.name)).toEqual(['Bayside Builders', 'Cedar Kitchens']);
    expect(list[0]!.point.refs).toEqual([`v:${hex(13)}`]);
    expect(unmentionedCustomers(factsDraft(f, id), f, id)).toEqual([]);
  });
  it('knows which customers a set of lines is about', () => {
    expect([...customersOfRefs(f, [`v:${hex(11)}`, `r:${hex(21)}`, `l:${hex(51)}`, `s:${hex(61)}`, `x:${hex(0)}`])].sort()).toEqual([hex(1), hex(2)].sort());
    expect(customersOfRefs(f, [`p:${hex(41)}`]).size).toBe(0);
  });
});
