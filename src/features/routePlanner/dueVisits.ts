import { UNASSIGNED } from '../../utils/routePlannerScope';
import type { PersonWeek } from '../../api/visitCadence';
import type { Pin, RecencyKey, Toggles } from './types';

/**
 * Who is due a visit this week, as the map reads it. The rules are the Visit schedule's
 * (src/utils/visitCadence.ts, answered by GET /api/visit-cadence/week) — nothing here
 * works out a due day. This only turns the server's list into one answer per customer,
 * and decides which pins the quick chips and the due colours pick out.
 */
export type DueState = 'overdue' | 'due' | 'done';
export type DueInfo = { status: DueState; dueOn: string; daysOverdue: number; plannedOn: string };

/** The week's list for the checked reps, one entry per customer on it. A rep on leave has nobody due. */
export function dueMapOf(people: PersonWeek[] | null | undefined): Map<string, DueInfo> {
    const out = new Map<string, DueInfo>();
    for (const person of people ?? []) {
        if (person.onLeave) continue;
        for (const item of person.items) {
            out.set(String(item.customerId), { status: item.status, dueOn: item.dueOn, daysOverdue: item.daysOverdue, plannedOn: item.plannedOn });
        }
    }
    return out;
}

/** A pin with what the schedule says about it, if the schedule says anything (a customer not due this week has nothing). */
export const withDue = <T extends Pin>(pins: T[], due: Map<string, DueInfo>): T[] =>
    (due.size === 0 ? pins : pins.map(pin => {
        const info = due.get(String(pin._id));
        return info ? { ...pin, due: info } : pin;
    }));

/** The ticked reps the schedule can be asked about: every ticked rep but "Unassigned" (nobody's list), sorted so the same ticks ask the same question. The server drops any id it isn't allowed to answer for. */
export const repIdsOf = (active: Toggles): string[] =>
    Object.keys(active).filter(key => active[key] === true && key !== UNASSIGNED).sort();

// ── Colours ────────────────────────────────────────────────────────────────

/** The pin colours of "Due colours". A pin the schedule doesn't list is the calm grey of a recent visit. */
export type DueColors = Record<DueState | 'none', string>;
export const DUE_COLORS: Record<'dark' | 'light', DueColors> = {
    dark: { overdue: '#c62828', due: '#f2b705', done: '#8aa38c', none: '#7a7a75' },
    light: { overdue: '#c62828', due: '#c98a00', done: '#8aa38c', none: '#7a7a75' }
};
/** Fills bright enough that white ink loses contrast. */
export const DUE_DARK_INK = new Set<DueState | 'none'>(['due']);

export const DUE_KEYS: (DueState | 'none')[] = ['overdue', 'due', 'done', 'none'];
export const DUE_LABELS: Record<DueState | 'none', string> = {
    overdue: 'Overdue',
    due: 'Due this week',
    done: 'Visited this week',
    none: 'Not due this week'
};

export const dueKeyOf = (pin: { due?: DueInfo }): DueState | 'none' => pin.due?.status ?? 'none';

const dayName = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

/** "Overdue by 12 days", "Due Fri, Dec 4", "Visited this week" — or '' when the schedule has nothing on this customer. */
export function dueLabel(due: DueInfo | undefined): string {
    if (!due) return '';
    if (due.status === 'done') return 'Visited this week';
    if (due.status === 'overdue') return `Overdue by ${due.daysOverdue} ${due.daysOverdue === 1 ? 'day' : 'days'}`;
    return `Due ${dayName(due.dueOn)}`;
}

// ── Quick chips ────────────────────────────────────────────────────────────

/** The chips along the top of the map; one at a time, tapped again to turn off. */
export type QuickChip = 'due' | 'overdue' | 'unplanned' | 'never';
export const QUICK_CHIPS: { key: QuickChip; label: string }[] = [
    { key: 'due', label: 'Due this week' },
    { key: 'overdue', label: 'Overdue' },
    { key: 'unplanned', label: 'Not planned' },
    { key: 'never', label: 'Never visited' }
];

type ChipPin = { due?: DueInfo; recency: { key: RecencyKey } };

/** Is this pin one the chip picks out? Due this week = still to visit (overdue or due, not done). Not planned = of those, nothing on the calendar yet. */
export function matchesChip(pin: ChipPin, chip: QuickChip): boolean {
    const status = pin.due?.status;
    const toVisit = status === 'overdue' || status === 'due';
    switch (chip) {
        case 'due': return toVisit;
        case 'overdue': return status === 'overdue';
        case 'unplanned': return toVisit && !pin.due?.plannedOn;
        case 'never': return pin.recency.key === 'never';
        default: return true;
    }
}

export const chipCountsOf = (pins: ChipPin[]): Record<QuickChip, number> => {
    const out: Record<QuickChip, number> = { due: 0, overdue: 0, unplanned: 0, never: 0 };
    for (const pin of pins) for (const chip of QUICK_CHIPS) if (matchesChip(pin, chip.key)) out[chip.key] += 1;
    return out;
};

/** Pins a chip leaves on the map (all of them with no chip). */
export const applyChip = <T extends ChipPin>(pins: T[], chip: QuickChip | null): T[] =>
    (chip ? pins.filter(pin => matchesChip(pin, chip)) : pins);

/** Does anything come back for these pins? Nothing due and nothing tracked = the schedule isn't set up for these customers, so its chips and colours stay out of the way. */
export const hasDueData = (due: Map<string, DueInfo>, pins: { _id: string }[]): boolean =>
    due.size > 0 && pins.some(pin => due.has(String(pin._id)));
