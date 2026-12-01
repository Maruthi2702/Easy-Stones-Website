import type { DueItem, PersonWeek } from '../../../api/visitCadence';

/** What the panel asks the server for: the People filter's ids, or "team" when it is My team (an empty list). */
export const reqFor = (people: string[]) => (people.length ? people.join(',') : 'team');

/** The week's list split the way the panel shows it. */
export const groupItems = (items: DueItem[]) => ({
    overdue: items.filter((i) => i.status === 'overdue'),
    due: items.filter((i) => i.status === 'due'),
    done: items.filter((i) => i.status === 'done')
});

const dayName = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

/** "Overdue 3 days · was due Fri, Nov 27", "Due Fri, Dec 4", "Visited this week". */
export const dueLine = (i: DueItem) => {
    if (i.status === 'done') return 'Visited this week';
    if (i.status === 'overdue') return `Overdue ${i.daysOverdue} ${i.daysOverdue === 1 ? 'day' : 'days'} · was due ${dayName(i.dueOn)}`;
    return `Due ${dayName(i.dueOn)}`;
};

/** The panel header's number: customers still to go, across everyone shown (someone on leave counts for nothing). */
export const panelCount = (people: PersonWeek[]) => people.filter((p) => !p.onLeave).reduce(
    (n, p) => ({ left: n.left + p.summary.left, target: n.target + p.summary.target }), { left: 0, target: 0 });
