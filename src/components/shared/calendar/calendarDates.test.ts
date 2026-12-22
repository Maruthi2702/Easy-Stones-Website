import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
    parseISO, isValidISO, parseMonth, parseYear, shiftDay, nextWeekday, shiftMonth, withMonth, shiftMonthKey,
    weekdayLabels, monthGrid, WEEK_STARTS_ON, startOfWeek, weekBounds, decadeStart, yearCells,
    dayOutside, monthOutside, yearOutside, clampDay,
    formatDateText, formatDateNumeric, formatMonthText, formatRangeText, dayAfterKey, inDays,
    readDateTime, roundedNow, clockParts, withClock, withDay, localDateTime, isoOf,
    dateOfISO, startOfDate, shiftDate, shiftDateMonth, daysBetween, atMinutesOf, monthBounds
} from './calendarDates';

describe('reading the strings', () => {
    it('accepts real days and refuses rolled ones', () => {
        expect(parseISO('2026-10-17')).toEqual({ y: 2026, m: 9, d: 17 });
        expect(isValidISO('2026-02-29')).toBe(false); // 2026 isn't a leap year
        expect(isValidISO('2028-02-29')).toBe(true);
        expect(isValidISO('2026-13-01')).toBe(false);
        expect(isValidISO('')).toBe(false);
        expect(isValidISO(undefined)).toBe(false);
        expect(isValidISO('10/17/2026')).toBe(false);
    });
    it('reads a date-time as its date', () => {
        expect(parseISO('2026-10-17T09:30:00.000')).toEqual({ y: 2026, m: 9, d: 17 });
    });
    it('reads months and years', () => {
        expect(parseMonth('2026-10')).toEqual({ y: 2026, m: 9 });
        expect(parseMonth('2026-13')).toBeNull();
        expect(parseMonth('2026-1')).toBeNull();
        expect(parseYear(2026)).toBe(2026);
        expect(parseYear('2026')).toBe(2026);
        expect(parseYear('26')).toBeNull();
    });
});

describe('moving around', () => {
    it('moves days across month and year ends', () => {
        expect(shiftDay('2026-10-31', 1)).toBe('2026-11-01');
        expect(shiftDay('2026-01-01', -1)).toBe('2025-12-31');
        expect(shiftDay('2026-10-17', 7)).toBe('2026-10-24');
    });
    it('clamps the day number when a month is shorter', () => {
        expect(shiftMonth('2026-01-31', 1)).toBe('2026-02-28');
        expect(shiftMonth('2026-03-31', -1)).toBe('2026-02-28');
        expect(shiftMonth('2028-03-31', -1)).toBe('2028-02-29');
        expect(shiftMonth('2026-10-17', 3)).toBe('2027-01-17');
        expect(shiftMonth('2026-10-17', -12)).toBe('2025-10-17');
    });
    it('moves a day into another month, clamped', () => {
        expect(withMonth('2026-01-31', '2026-02')).toBe('2026-02-28');
        expect(withMonth('2026-10-17', '2027-03')).toBe('2027-03-17');
        expect(withMonth('2026-10-17', 'junk')).toBe('2026-10-17');
    });
    it('finds the next given weekday, never the same day', () => {
        expect(nextWeekday('2026-10-31', 1)).toBe('2026-11-02'); // Saturday → Monday
        expect(nextWeekday('2026-11-02', 1)).toBe('2026-11-09'); // Monday → next Monday
        expect(nextWeekday('2026-11-01', 1)).toBe('2026-11-02'); // Sunday → tomorrow
        expect(nextWeekday('junk', 1)).toBe('junk');
    });
    it('moves a month key', () => {
        expect(shiftMonthKey('2026-12', 1)).toBe('2027-01');
        expect(shiftMonthKey('2026-01', -1)).toBe('2025-12');
    });
});

describe('the month grid', () => {
    it('is six Sunday-first rows spilling into the months either side', () => {
        const g = monthGrid(2026, 9); // October 2026 starts on a Thursday
        expect(g).toHaveLength(42);
        expect(g[0]).toBe('2026-09-27');
        expect(g[4]).toBe('2026-10-01');
        expect(g[34]).toBe('2026-10-31');
        expect(g[41]).toBe('2026-11-07');
    });
    it('starts on Monday when asked', () => {
        const g = monthGrid(2026, 9, 1);
        expect(g[0]).toBe('2026-09-28');
        expect(weekdayLabels(1)[0]).toBe('Mo');
    });
    it('labels Sunday first by default', () => {
        expect(weekdayLabels()).toEqual(['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']);
        expect(WEEK_STARTS_ON).toBe(0);
    });
    it('finds the first day of a week as a Date', () => {
        expect(isoOf(startOfWeek(new Date(2026, 9, 21)))).toBe('2026-10-18');
        expect(isoOf(startOfWeek(new Date(2026, 9, 18)))).toBe('2026-10-18');
        expect(isoOf(startOfWeek(new Date(2026, 9, 21), 1))).toBe('2026-10-19');
    });
    it('finds the week a day is in', () => {
        expect(weekBounds('2026-10-21')).toEqual({ start: '2026-10-18', end: '2026-10-24' });
        expect(weekBounds('2026-10-25')).toEqual({ start: '2026-10-25', end: '2026-10-31' }); // Sunday starts its week
        expect(weekBounds('2026-10-18')).toEqual({ start: '2026-10-18', end: '2026-10-24' });
        expect(weekBounds('2026-10-21', 1)).toEqual({ start: '2026-10-19', end: '2026-10-25' });
    });
    it('lays a decade out with a year either side', () => {
        expect(decadeStart(2026)).toBe(2020);
        expect(decadeStart(2030)).toBe(2030);
        expect(yearCells(2020)).toEqual([2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030]);
    });
});

describe('limits', () => {
    it('refuses days outside min / max', () => {
        expect(dayOutside('2026-10-16', '2026-10-17', '')).toBe(true);
        expect(dayOutside('2026-10-17', '2026-10-17', '2026-10-20')).toBe(false);
        expect(dayOutside('2026-10-21', '2026-10-17', '2026-10-20')).toBe(true);
        expect(dayOutside('2026-10-21', '', '')).toBe(false);
        expect(dayOutside('2026-10-21', undefined, undefined)).toBe(false);
    });
    it('refuses a month or year only when none of it fits', () => {
        expect(monthOutside('2026-10', '2026-10-17', '')).toBe(false); // the 17th onward is still allowed
        expect(monthOutside('2026-09', '2026-10-17', '')).toBe(true);
        expect(monthOutside('2026-11', '', '2026-10-31')).toBe(true);
        expect(yearOutside(2025, '2026-01-01', '')).toBe(true);
        expect(yearOutside(2026, '2026-10-17', '2026-12-31')).toBe(false);
    });
    it('pulls a day back inside', () => {
        expect(clampDay('2026-01-01', '2026-10-17', '')).toBe('2026-10-17');
        expect(clampDay('2027-01-01', '', '2026-12-31')).toBe('2026-12-31');
        expect(clampDay('2026-11-01', '2026-10-17', '2026-12-31')).toBe('2026-11-01');
    });
});

describe('words', () => {
    it('writes a date, a month and a run of days', () => {
        expect(formatDateText('2026-10-20')).toBe('Tue, Oct 20, 2026');
        expect(formatDateText('nope')).toBe('');
        expect(formatMonthText('2026-10')).toBe('October 2026');
        expect(formatMonthText('')).toBe('');
        expect(formatRangeText('2026-10-19', '2026-10-25')).toBe('Oct 19 – 25, 2026');
        expect(formatRangeText('2026-10-26', '2026-11-01')).toBe('Oct 26 – Nov 1, 2026');
        expect(formatRangeText('2026-12-28', '2027-01-03')).toBe('Dec 28, 2026 – Jan 3, 2027');
    });
});

describe('a saved day on a visit card', () => {
    // new Date('2026-08-25') is midnight UTC, which a US browser prints as Aug 24. Run in a US zone to prove it.
    const before = process.env.TZ;
    beforeAll(() => { process.env.TZ = 'America/Los_Angeles'; });
    afterAll(() => { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; });

    it('reads a plain day as written, in a US timezone', () => {
        expect(new Date('2026-08-25').toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' })).toBe('08/24/2026');
        expect(formatDateNumeric('2026-08-25')).toBe('08/25/2026');
        expect(formatDateNumeric('2026-01-01')).toBe('01/01/2026');
    });
    it('reads an older stored value with a time by its own day', () => {
        expect(formatDateNumeric('2026-08-25T00:00:00.000Z')).toBe('08/25/2026');
    });
    it('gives nothing for what is not a real day', () => {
        expect(formatDateNumeric('')).toBe('');
        expect(formatDateNumeric('2026-02-31')).toBe('');
        expect(formatDateNumeric('nope')).toBe('');
    });
});

describe('keyboard', () => {
    it('moves by day, week, month and year', () => {
        expect(dayAfterKey('2026-10-17', 'ArrowLeft')).toBe('2026-10-16');
        expect(dayAfterKey('2026-10-17', 'ArrowRight')).toBe('2026-10-18');
        expect(dayAfterKey('2026-10-17', 'ArrowUp')).toBe('2026-10-10');
        expect(dayAfterKey('2026-10-17', 'ArrowDown')).toBe('2026-10-24');
        expect(dayAfterKey('2026-10-31', 'PageDown')).toBe('2026-11-30');
        expect(dayAfterKey('2026-10-17', 'PageUp', true)).toBe('2025-10-17');
    });
    it('jumps to the ends of the week and ignores other keys', () => {
        expect(dayAfterKey('2026-10-21', 'Home')).toBe('2026-10-18');
        expect(dayAfterKey('2026-10-21', 'End')).toBe('2026-10-24');
        expect(dayAfterKey('2026-10-21', 'a')).toBeNull();
        expect(dayAfterKey('2026-10-21', 'Enter')).toBeNull();
    });
});

describe('shortcuts', () => {
    it('lands days from today', () => {
        expect(inDays('+1 week', 7, '2026-10-17')).toEqual({ label: '+1 week', value: '2026-10-24' });
    });
});

describe('a date with a time', () => {
    it('reads local times as typed, with or without a Z', () => {
        const a = readDateTime('2026-10-17T14:30:00.000');
        const b = readDateTime('2026-10-17T14:30:00.000Z');
        expect(a.getHours()).toBe(14);
        expect(b.getHours()).toBe(14);
        expect(readDateTime('garbage') instanceof Date).toBe(true);
    });
    it('rounds now to five minutes, rolling the hour', () => {
        expect(localDateTime(roundedNow(new Date(2026, 9, 17, 9, 32)))).toBe('2026-10-17T09:30:00.000');
        expect(localDateTime(roundedNow(new Date(2026, 9, 17, 9, 58)))).toBe('2026-10-17T10:00:00.000');
        expect(localDateTime(roundedNow(new Date(2026, 9, 17, 23, 58)))).toBe('2026-10-18T00:00:00.000');
    });
    it('splits and rebuilds the 12-hour clock', () => {
        expect(clockParts(new Date(2026, 9, 17, 0, 3))).toEqual({ hour: 12, minute: 5, period: 'AM' });
        expect(clockParts(new Date(2026, 9, 17, 12, 0))).toEqual({ hour: 12, minute: 0, period: 'PM' });
        expect(clockParts(new Date(2026, 9, 17, 15, 40))).toEqual({ hour: 3, minute: 40, period: 'PM' });
        expect(withClock('2026-10-17T09:00:00.000', 12, 0, 'AM')).toBe('2026-10-17T00:00:00.000');
        expect(withClock('2026-10-17T09:00:00.000', 12, 30, 'PM')).toBe('2026-10-17T12:30:00.000');
        expect(withClock('2026-10-17T09:00:00.000', 3, 15, 'PM')).toBe('2026-10-17T15:15:00.000');
    });
    it('moves the day and keeps the time, even onto a 31st', () => {
        expect(withDay('2026-02-10T14:30:00.000', '2026-03-31')).toBe('2026-03-31T14:30:00.000');
        expect(withDay('2026-10-17T14:30:00.000', 'junk')).toBe('2026-10-17T14:30:00.000');
    });
    it('writes isoOf for a local date', () => {
        expect(isoOf(new Date(2026, 0, 5))).toBe('2026-01-05');
    });
});

describe('local Date objects (the Sales Planner)', () => {
    const at = (y: number, m: number, d: number, h = 0, min = 0, sec = 0) => new Date(y, m - 1, d, h, min, sec);

    it('reads a day as local midnight and refuses one that is not real', () => {
        expect(dateOfISO('2026-10-31')?.getTime()).toBe(at(2026, 10, 31).getTime());
        expect(dateOfISO('2026-02-29')).toBeNull();
        expect(dateOfISO('2026-13-01')).toBeNull();
        expect(dateOfISO('')).toBeNull();
        expect(dateOfISO('31/10/2026')).toBeNull();
    });

    it('takes a Date or milliseconds to its local midnight without changing the one passed in', () => {
        const d = at(2026, 10, 31, 17, 45, 12);
        expect(startOfDate(d).getTime()).toBe(at(2026, 10, 31).getTime());
        expect(startOfDate(d.getTime()).getTime()).toBe(at(2026, 10, 31).getTime());
        expect(d.getHours()).toBe(17);
    });

    it('moves by whole days, keeping the clock time, across a month and a year', () => {
        expect(shiftDate(at(2026, 10, 31, 9, 30), 1).getTime()).toBe(at(2026, 11, 1, 9, 30).getTime());
        expect(shiftDate(at(2026, 12, 31, 9, 30), 1).getTime()).toBe(at(2027, 1, 1, 9, 30).getTime());
        expect(shiftDate(at(2026, 3, 1), -1).getTime()).toBe(at(2026, 2, 28).getTime());
        expect(shiftDate(at(2026, 10, 14), 0).getTime()).toBe(at(2026, 10, 14).getTime());
    });

    it('moves by months with the 29th–31st clamped, never into the month after', () => {
        expect(isoOf(shiftDateMonth(at(2026, 10, 31), 1))).toBe('2026-11-30');
        expect(isoOf(shiftDateMonth(at(2026, 10, 31), -1))).toBe('2026-09-30');
        expect(isoOf(shiftDateMonth(at(2026, 1, 31), 1))).toBe('2026-02-28');
        expect(isoOf(shiftDateMonth(at(2028, 1, 30), 1))).toBe('2028-02-29');
        expect(isoOf(shiftDateMonth(at(2026, 3, 29), -1))).toBe('2026-02-28');
        expect(isoOf(shiftDateMonth(at(2026, 12, 31), 1))).toBe('2027-01-31');
        expect(isoOf(shiftDateMonth(at(2027, 1, 31), -1))).toBe('2026-12-31');
        expect(isoOf(shiftDateMonth(at(2026, 5, 15), 12))).toBe('2027-05-15');
        expect(isoOf(shiftDateMonth(at(2026, 5, 15), 0))).toBe('2026-05-15');
    });

    it('keeps the clock time on a month step and leaves the Date passed in alone', () => {
        const d = at(2026, 10, 31, 14, 5, 9);
        const next = shiftDateMonth(d, 1);
        expect([next.getHours(), next.getMinutes(), next.getSeconds()]).toEqual([14, 5, 9]);
        expect(isoOf(d)).toBe('2026-10-31');
    });

    it('a month on from the 31st, twelve times over, lands on the last day each time it must', () => {
        let d = at(2026, 1, 31);
        const seen: string[] = [];
        for (let i = 0; i < 12; i++) { d = shiftDateMonth(d, 1); seen.push(isoOf(d).slice(0, 7)); }
        // One step is one month: never two in one press, never the same twice.
        expect(seen).toEqual(['2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01']);
    });

    it('counts whole days between two Dates whatever their times, either way', () => {
        expect(daysBetween(at(2026, 10, 31, 23, 59), at(2026, 11, 1, 0, 1))).toBe(1);
        expect(daysBetween(at(2026, 11, 1), at(2026, 10, 31))).toBe(-1);
        expect(daysBetween(at(2026, 1, 1), at(2026, 12, 31))).toBe(364);
        expect(daysBetween(at(2026, 6, 1, 8), at(2026, 6, 1, 20))).toBe(0);
    });

    it('puts a day at minutes past midnight, rolling past the end of the day', () => {
        expect(atMinutesOf(at(2026, 10, 31, 16, 20), 600).getTime()).toBe(at(2026, 10, 31, 10, 0).getTime());
        expect(atMinutesOf(at(2026, 10, 31), 0).getTime()).toBe(at(2026, 10, 31).getTime());
        expect(atMinutesOf(at(2026, 10, 31), 24 * 60 + 5).getTime()).toBe(at(2026, 11, 1, 0, 5).getTime());
    });

    it("gives a month's first and last day, leap Februaries included, and nothing for a day that isn't real", () => {
        expect(monthBounds('2026-10-17')).toEqual({ start: '2026-10-01', end: '2026-10-31' });
        expect(monthBounds('2026-02-10')).toEqual({ start: '2026-02-01', end: '2026-02-28' });
        expect(monthBounds('2028-02-10')).toEqual({ start: '2028-02-01', end: '2028-02-29' });
        expect(monthBounds('2026-12-31')).toEqual({ start: '2026-12-01', end: '2026-12-31' });
        expect(monthBounds('2026-02-30')).toBeNull();
        expect(monthBounds('nope')).toBeNull();
    });

    it("writes a date-time with :00 seconds, or the Date's own seconds when asked", () => {
        const d = at(2026, 10, 25, 9, 5, 30);
        expect(localDateTime(d)).toBe('2026-10-25T09:05:00.000');
        expect(localDateTime(d, true)).toBe('2026-10-25T09:05:30.000');
    });
});
