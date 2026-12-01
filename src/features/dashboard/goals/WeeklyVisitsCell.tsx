import GoalBar from './GoalBar';
import type { PersonWeek } from '../../../api/visitCadence';

/**
 * The Goals table's "Weekly visits" cell (design: claude.ai artifact "Weekly Visit Targets"): this week's visits done
 * of the customers due, a bar, and how many are overdue. Nothing tracked (the branch has not set its visit schedule, or
 * the rep owns no customer on it) reads "Not set up"; a rep on time off reads "On leave".
 */
export type WeeklyTotals = { done: number; target: number; overdue: number };

/** The cell for a total (the table's last row), or for one person's week. */
export default function WeeklyVisitsCell({ week, totals }: { week?: PersonWeek; totals?: WeeklyTotals }) {
    if (week?.onLeave) return <span className="gl-nogoal">On leave</span>;
    const t: WeeklyTotals | null = totals ?? (week?.summary ? { done: week.summary.done, target: week.summary.target, overdue: week.summary.overdue } : null);
    if (!t) return <span className="gl-nogoal">—</span>;
    if (t.target === 0) return <span className="gl-nogoal">{week && week.notDue > 0 ? 'None due this week' : 'Not set up'}</span>;
    const pct = Math.round((t.done / t.target) * 100);
    const state = t.done >= t.target ? 'met' : t.overdue === 0 ? 'onpace' : 'behind';
    return (
        <div className="gl-cell">
            <span className="gl-cell-top gl-amt"><b>{t.done} of {t.target}</b> <i>this week</i></span>
            <span className="gl-cell-bar">
                <GoalBar pct={pct} state={state} label={`${t.done} of ${t.target} visits done this week`} />
                {t.overdue > 0 ? <span className="gl-pill gl-pill--dn">{t.overdue} overdue</span> : <em className="gl-ok">{t.done >= t.target ? 'All done' : 'On track'}</em>}
            </span>
        </div>
    );
}
