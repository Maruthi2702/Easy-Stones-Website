import { Loader } from 'lucide-react';
import { SegmentedToggle } from '../../../components/shared/form/FormControls';
import { repTotals } from '../repBreakdown';
import type { RepRow } from '../repBreakdown';
import './RepBreakdown.css';

/**
 * Sales Visits → "By rep" (repBreakdown.ts): one row per person in view with
 * their visits, resources, follow-ups and how many of those are late, for the
 * period and filters on screen, and a total row that matches the tiles. A
 * row opens that person's work in the list (`onPick`).
 */
export type RepBreakdownTableProps = {
    rows: RepRow[];
    loading?: boolean;
    /** The "Today" column (stops on their calendar today) — only with the team calendar. */
    showToday?: boolean;
    /** The "On site" column (visits logged on site, of those with a verdict): only for viewers with "See where visits were logged". */
    showOnSite?: boolean;
    onPick: (id: string) => void;
    /** The "Due visits" column (this week's visits done of the customers due, from each branch's visit schedule), by person id; hidden while nobody has anything tracked. */
    dueVisits?: ReadonlyMap<string, { done: number; target: number; overdue: number; onLeave: boolean }>;
};

export default function RepBreakdownTable({ rows, loading = false, showToday = false, showOnSite = false, onPick, dueVisits }: RepBreakdownTableProps) {
    const showDue = Boolean(dueVisits) && [...dueVisits!.values()].some((d) => d.target > 0 || d.onLeave);
    const dueTotal = showDue ? [...dueVisits!.values()].filter((d) => !d.onLeave).reduce((a, d) => ({ done: a.done + d.done, target: a.target + d.target, overdue: a.overdue + d.overdue }), { done: 0, target: 0, overdue: 0 }) : null;
    if (rows.length === 0) {
        return (
            <div className="dfx-empty">
                {loading ? <span><Loader size={16} className="animate-spin" /> Loading…</span> : <span>No one to show for these filters.</span>}
            </div>
        );
    }
    const total = repTotals(rows);
    return (
        <div className="drb-wrap">
            <table className="drb-table">
                <thead>
                    <tr>
                        <th scope="col">Rep</th>
                        <th scope="col" className="drb-num">Visits</th>
                        <th scope="col" className="drb-num"><span className="drb-long">Resources</span><span className="drb-short" aria-hidden="true">Res.</span></th>
                        <th scope="col" className="drb-num"><span className="drb-long">Follow-ups</span><span className="drb-short" aria-hidden="true">F-ups</span></th>
                        <th scope="col" className="drb-num">Late</th>
                        {showDue && <th scope="col" className="drb-num" title="This week's visits done, of the customers due (each branch's visit schedule)">Due visits</th>}
                        {showOnSite && <th scope="col" className="drb-num" title="Visits logged on site, of the in-person visits with a location">On site</th>}
                        {showToday && <th scope="col" className="drb-num" title="Stops on their calendar today">Today</th>}
                    </tr>
                </thead>
                <tbody>
                    {rows.map((r) => {
                        const pickable = Boolean(r.id);
                        return (
                            <tr key={r.id || 'none'} className={pickable ? 'is-pickable' : ''} onClick={pickable ? () => onPick(r.id) : undefined}>
                                <th scope="row">
                                    {pickable ? (
                                        <button type="button" className="drb-name" title={`Show ${r.name}'s work`} onClick={(e) => { e.stopPropagation(); onPick(r.id); }}>
                                            {r.name}{r.you ? ' (you)' : ''}
                                        </button>
                                    ) : <span className="drb-name drb-name--plain">{r.name}</span>}
                                    {(r.branch || r.inactive) && (
                                        <span className="drb-sub">{[r.branch, r.inactive ? 'inactive' : ''].filter(Boolean).join(' · ')}</span>
                                    )}
                                </th>
                                <td className={`drb-num${r.visits ? '' : ' is-zero'}`}>{r.visits}</td>
                                <td className={`drb-num${r.resources ? '' : ' is-zero'}`}>{r.resources}</td>
                                <td className={`drb-num${r.followUps ? '' : ' is-zero'}`}>{r.followUps}</td>
                                <td className={`drb-num${r.late ? ' is-late' : ' is-zero'}`}>{r.late}</td>
                                {showDue && (() => {
                                    const d = dueVisits!.get(r.id);
                                    if (!d) return <td className="drb-num is-zero">—</td>;
                                    if (d.onLeave) return <td className="drb-num is-zero">On leave</td>;
                                    return <td className={`drb-num${d.overdue ? ' is-late' : d.target ? '' : ' is-zero'}`} title={d.overdue ? `${d.overdue} overdue` : undefined}>{d.target ? `${d.done} of ${d.target}` : '—'}</td>;
                                })()}
                                {showOnSite && <td className={`drb-num${r.judged ? '' : ' is-zero'}`}>{r.judged ? `${r.onSite} of ${r.judged}` : '—'}</td>}
                                {showToday && <td className={`drb-num${r.todayStops ? '' : ' is-zero'}`}>{r.todayStops}</td>}
                            </tr>
                        );
                    })}
                </tbody>
                <tfoot>
                    <tr>
                        <th scope="row">Total</th>
                        <td className="drb-num">{total.visits}</td>
                        <td className="drb-num">{total.resources}</td>
                        <td className="drb-num">{total.followUps}</td>
                        <td className={`drb-num${total.late ? ' is-late' : ''}`}>{total.late}</td>
                        {showDue && <td className={`drb-num${dueTotal?.overdue ? ' is-late' : ''}`}>{dueTotal?.target ? `${dueTotal.done} of ${dueTotal.target}` : '—'}</td>}
                        {showOnSite && <td className="drb-num">{total.judged ? `${total.onSite} of ${total.judged}` : '—'}</td>}
                        {showToday && <td className="drb-num">{total.todayStops}</td>}
                    </tr>
                </tfoot>
            </table>
        </div>
    );
}

/**
 * The Sales Visits "List | By rep" switch, in the Filters panel. The same
 * SegmentedToggle as Follow-ups' Status (owner, 2026-11-19: "keep the same for
 * both"), so the two read alike.
 */
export function VisitsViewSwitch({ value, onChange }: { value: 'list' | 'byRep'; onChange: (v: 'list' | 'byRep') => void }) {
    return (
        <SegmentedToggle<'list' | 'byRep'>
            label="Show visits as"
            value={value}
            onChange={onChange}
            options={[{ value: 'list', label: 'List' }, { value: 'byRep', label: 'By rep' }]}
        />
    );
}
