import { describe, expect, it } from 'vitest';
import { GROUPS, buildNetwork, groupKeyOf, matchesQuery, pageGroups, rowOf, sortRows, visitAge } from './networkRules';

const TODAY = '2026-12-01';
const p = (o: Record<string, unknown>) => ({ _id: String(o.company), status: 'Onboarded', customerType: 'Dealer', ...o });

describe('groups', () => {
    it('are in the owner\'s order, with Other last', () => {
        expect(GROUPS.map((g) => g.label)).toEqual(['Fabricators', 'Builders', 'Contractors', 'Designers', 'Architects', 'Dealers', 'K&B', 'Other']);
    });
    it('put each stored type in its own section, any case, and anything unnamed in Other', () => {
        expect(groupKeyOf('Fabricator')).toBe('fabricator');
        expect(groupKeyOf(' builder ')).toBe('builder');
        expect(groupKeyOf('Contractor')).toBe('contractor');
        expect(groupKeyOf('Designer')).toBe('designer');
        expect(groupKeyOf('Architect')).toBe('architect');
        expect(groupKeyOf('Dealer')).toBe('dealer');
        expect(groupKeyOf('K&B')).toBe('kb');
        expect(groupKeyOf('Kitchen & Bath')).toBe('kb');
        expect(groupKeyOf('Floor Covering')).toBe('other');
        expect(groupKeyOf(undefined)).toBe('other');
    });
});

describe('visitAge', () => {
    it('says how long ago, in days then months', () => {
        expect(visitAge('2026-12-01', TODAY).label).toBe('Today');
        expect(visitAge('2026-11-30', TODAY).label).toBe('Yesterday');
        expect(visitAge('2026-11-18', TODAY)).toMatchObject({ days: 13, label: '13 days ago', tone: 'ok', needsVisit: false });
        expect(visitAge('2026-06-29', TODAY)).toMatchObject({ days: 155, label: '5 months ago', tone: 'bad', needsVisit: true });
    });
    it('warns past 30 days and asks for a visit past 45', () => {
        expect(visitAge('2026-11-01', TODAY).tone).toBe('ok');     // 30 days
        expect(visitAge('2026-10-31', TODAY).tone).toBe('warn');   // 31
        expect(visitAge('2026-10-17', TODAY)).toMatchObject({ tone: 'warn', needsVisit: false }); // 45
        expect(visitAge('2026-10-16', TODAY)).toMatchObject({ tone: 'bad', needsVisit: true });   // 46
    });
    it('reads a stored timestamp by its day, and never or garbage as never visited', () => {
        expect(visitAge('2026-11-18T09:30:00.000Z', TODAY).days).toBe(13);
        for (const v of [null, undefined, '', 'soon']) {
            expect(visitAge(v, TODAY)).toEqual({ days: null, label: 'Never visited', tone: 'bad', needsVisit: true });
        }
    });
    it('never goes negative for a visit dated ahead', () => {
        expect(visitAge('2026-12-05', TODAY)).toMatchObject({ days: 0, label: 'Today' });
    });
});

describe('rowOf', () => {
    it('names the company, the contact only when it is a different name, and formats the phone', () => {
        const row = rowOf(p({ company: 'Faber Construction', contactName: 'Ben Faber', phone: '3603543500' }), TODAY);
        expect(row).toMatchObject({ name: 'Faber Construction', initial: 'F', contact: 'Ben Faber', phone: '(360) 354-3500', group: 'dealer' });
        expect(rowOf(p({ company: 'Solo Pro', contactName: 'Solo Pro' }), TODAY).contact).toBe('');
    });
    it('uses the status\'s short label and tone', () => {
        expect(rowOf(p({ company: 'A', status: 'Contacted / In Discussion' }), TODAY).status).toMatchObject({ short: 'In discussion', tone: 'con' });
    });
});

describe('matchesQuery', () => {
    const row = rowOf(p({ company: 'HomePort Interiors', contactName: 'Pam DeLorme', phone: '(360) 441-0824' }), TODAY);
    it('finds by name, contact or phone, any case', () => {
        expect(matchesQuery(row, 'homeport')).toBe(true);
        expect(matchesQuery(row, 'DELORME')).toBe(true);
        expect(matchesQuery(row, '441-0824')).toBe(true);
        expect(matchesQuery(row, '3604410824')).toBe(true);
        expect(matchesQuery(row, 'zzz')).toBe(false);
        expect(matchesQuery(row, '  ')).toBe(true);
    });
});

describe('sortRows', () => {
    const rows = [
        rowOf(p({ company: 'Bravo', lastVisitDate: '2026-11-18' }), TODAY),
        rowOf(p({ company: 'Alpha', lastVisitDate: '2026-06-29' }), TODAY),
        rowOf(p({ company: 'Charlie' }), TODAY)
    ];
    it('by name, A–Z or reversed', () => {
        expect(sortRows(rows, 'name', 1).map((r) => r.name)).toEqual(['Alpha', 'Bravo', 'Charlie']);
        expect(sortRows(rows, 'name', -1).map((r) => r.name)).toEqual(['Charlie', 'Bravo', 'Alpha']);
    });
    it('by last visit: never first, then the longest ago; reversed puts the newest first', () => {
        expect(sortRows(rows, 'visit', 1).map((r) => r.name)).toEqual(['Charlie', 'Alpha', 'Bravo']);
        expect(sortRows(rows, 'visit', -1).map((r) => r.name)).toEqual(['Bravo', 'Alpha', 'Charlie']);
    });
});

describe('buildNetwork', () => {
    const partners = [
        p({ company: 'Zion Builders', customerType: 'Builder', lastVisitDate: '2026-11-17' }),
        p({ company: 'Slusher Homes', customerType: 'Builder', lastVisitDate: '2026-11-17' }),
        p({ company: 'Faber', customerType: 'Contractor', lastVisitDate: '2026-06-29' }),
        p({ company: 'Highline', customerType: 'Contractor' }),
        p({ company: 'Casey\'s', customerType: 'Floor Covering', lastVisitDate: '2026-10-13' })
    ];
    it('lists a section per type that has partners, in order, each A–Z, builders together', () => {
        const n = buildNetwork(partners, TODAY);
        expect(n.groups.map((g) => g.label)).toEqual(['Builders', 'Contractors', 'Other']);
        expect(n.groups[0].rows.map((r) => r.name)).toEqual(['Slusher Homes', 'Zion Builders']);
        expect(n).toMatchObject({ total: 5, matching: 5, needsVisitTotal: 3 });
    });
    it('keeps only those who need a visit, and counts them per section', () => {
        const n = buildNetwork(partners, TODAY, { needsVisitOnly: true });
        expect(n.groups.map((g) => [g.label, g.rows.map((r) => r.name)])).toEqual([['Contractors', ['Faber', 'Highline']], ['Other', ['Casey\'s']]]);
        expect(n.groups[0].needsVisit).toBe(2);
        expect(n).toMatchObject({ total: 5, matching: 3, needsVisitTotal: 3 });
    });
    it('searches across sections and drops the ones left empty', () => {
        const n = buildNetwork(partners, TODAY, { query: 'zion' });
        expect(n.groups.map((g) => g.label)).toEqual(['Builders']);
        expect(buildNetwork(partners, TODAY, { query: 'nope' })).toMatchObject({ groups: [], matching: 0, total: 5 });
    });
    it('sorts inside each section', () => {
        const n = buildNetwork(partners, TODAY, { sortKey: 'visit', dir: 1 });
        expect(n.groups[1].rows.map((r) => r.name)).toEqual(['Highline', 'Faber']);
    });
    it('is empty, not broken, with no partners', () => {
        expect(buildNetwork([], TODAY)).toEqual({ groups: [], total: 0, matching: 0, needsVisitTotal: 0 });
    });
});

describe('pageGroups', () => {
    const mk = (n: string) => rowOf(p({ company: n, customerType: 'Builder' }), TODAY);
    const groups = [
        { key: 'builder' as const, label: 'Builders', rows: ['A', 'B', 'C'].map(mk), needsVisit: 3 },
        { key: 'designer' as const, label: 'Designers', rows: ['D', 'E'].map(mk), needsVisit: 2 }
    ];
    it('cuts a page across sections and regroups it', () => {
        expect(pageGroups(groups, 0, 4).map((g) => [g.label, g.rows.map((r) => r.name)])).toEqual([['Builders', ['A', 'B', 'C']], ['Designers', ['D']]]);
        expect(pageGroups(groups, 4, 4).map((g) => [g.label, g.rows.map((r) => r.name)])).toEqual([['Designers', ['E']]]);
        expect(pageGroups(groups, 1, 1).map((g) => g.rows.map((r) => r.name))).toEqual([['B']]);
    });
    it('returns nothing past the end', () => {
        expect(pageGroups(groups, 10, 5)).toEqual([]);
    });
});
