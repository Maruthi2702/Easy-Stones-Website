import { diffDays } from '../../../utils/visitCadence';

/**
 * Customer profile → Details → Visit schedule: where this customer is in its cycle (design: claude.ai artifact
 * "Customer Details Tab Redesign", option C). Only presentation of what the server already worked out — last visit, next
 * due and today on the customer's branch clock (`CustomerSchedule`). The rhythm and the due day themselves are
 * `src/utils/visitCadence.ts`'s; nothing here decides them.
 */
export type CycleTone = 'ok' | 'warn' | 'late';

export type Cycle = {
    tone: CycleTone;
    /** The state pill: On track / Due soon / Due today / Overdue by 3 days. */
    pill: string;
    /** "in 6 weeks", "tomorrow", "3 days ago". */
    inText: string;
    /** Whole days from today to the due day (negative once past). */
    left: number;
    /** The bar: how far through the cycle today is, 0–100. Null when there is no last visit to start from. */
    pct: number | null;
    /** What sits under the middle of the bar. */
    todayText: string;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function inText(left: number): string {
    if (left === 0) return 'today';
    if (left === 1) return 'tomorrow';
    if (left === -1) return 'yesterday';
    if (left < 0) return `${plural(-left, 'day')} ago`;
    if (left < 14) return `in ${left} days`;
    return `in ${plural(Math.round(left / 7), 'week')}`;
}

export function cycleOf(input: { lastVisit: string; nextDue: string; today: string }): Cycle | null {
    const { lastVisit, nextDue, today } = input;
    if (!nextDue || !today) return null;
    const left = diffDays(today, nextDue);
    const total = lastVisit ? diffDays(lastVisit, nextDue) : 0;
    const elapsed = lastVisit ? Math.max(0, diffDays(lastVisit, today)) : 0;
    const pct = total > 0 ? Math.min(100, Math.round((elapsed / total) * 1000) / 10) : null;
    const tone: CycleTone = left < 0 ? 'late' : left <= 7 ? 'warn' : 'ok';
    const pill = left < 0 ? `Overdue by ${plural(-left, 'day')}` : left === 0 ? 'Due today' : left <= 7 ? 'Due soon' : 'On track';
    const todayText = left < 0 ? `Today · ${plural(-left, 'day')} late` : pct === null ? 'Today' : `Today · day ${elapsed} of ${total}`;
    return { tone, pill, inText: inText(left), left, pct, todayText };
}
