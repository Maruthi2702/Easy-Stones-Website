import { useState } from 'react';
import { CalendarPlus, Send } from 'lucide-react';
import { remindRep, useVisitsDue } from '../../../api/visitCadence';
import type { DueItem, PersonWeek } from '../../../api/visitCadence';
import { weeksLabel } from '../../../utils/visitCadence';
import { dueLine, groupItems, panelCount, reqFor } from './visitsDue';
import './VisitsDue.css';

/**
 * Dashboard → Visits → the "Visits due" panel (design: claude.ai artifact "Weekly Visit Targets"). Who is on this
 * week's list for the people the dashboard's People filter picks: a rep sees their own customers; with Team goals,
 * "My team" shows each rep's done / overdue / last week and a Remind button. Others' rows are read only. What comes
 * back is exactly what the viewer may see (src/routes/visitCadence.ts), so nothing is hidden here.
 */
export type VisitsDuePanelProps = {
    /** The People filter's ids; an empty list is "My team". */
    people: string[];
    /** Changes when visits or the calendar change, so the list asks again. */
    refreshKey?: number;
    /** Plan visit: opens the Calendar's add form on this customer. */
    onPlanVisit: (customerId: string) => void;
    /** A row's customer: its basic card. */
    onViewDetails: (customerId: string, company: string) => void;
};

const MAX_ROWS = 6;

function Row({ item, mine, onPlan, onView }: { item: DueItem; mine: boolean; onPlan: () => void; onView: () => void }) {
    const planned = item.plannedOn ? new Date(`${item.plannedOn}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short' }) : '';
    return (
        <li className={`vdue-row vdue-row--${item.status}`}>
            <button type="button" className="vdue-who" onClick={onView}>
                <span className="vdue-company">{item.company}</span>
                <span className="vdue-sub">Level {String(item.level).match(/\d/)?.[0] ?? '3'} · {weeksLabel(item.weeks).toLowerCase()} · {dueLine(item)}</span>
            </button>
            {item.status === 'done' ? <span className="vdue-pill vdue-pill--done">Done</span>
                : planned ? <span className="vdue-pill vdue-pill--planned">Planned {planned}</span>
                : mine ? <button type="button" className="vdue-plan" onClick={onPlan}><CalendarPlus size={14} aria-hidden="true" /> Plan visit</button>
                : <span className="vdue-pill">Not planned</span>}
        </li>
    );
}

function Person({ week, showHeader, onPlanVisit, onViewDetails, onReminded }: { week: PersonWeek; showHeader: boolean } & Pick<VisitsDuePanelProps, 'onPlanVisit' | 'onViewDetails'> & { onReminded: () => void }) {
    const [all, setAll] = useState(false);
    const [sending, setSending] = useState(false);
    const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
    const groups = groupItems(week.items);
    const shown = (list: DueItem[]) => (all ? list : list.slice(0, MAX_ROWS));
    const remind = async () => {
        setSending(true);
        const r = await remindRep(week.id);
        setSending(false);
        setNote({ ok: r.ok, text: r.message });
        if (r.ok) onReminded();
    };
    const total = week.items.length;
    let budget = all ? Infinity : MAX_ROWS;
    return (
        <div className="vdue-person">
            {showHeader && (
                <div className="vdue-head">
                    <div>
                        <b>{week.name}{week.you ? ' (you)' : ''}</b>
                        <small>
                            {week.onLeave ? 'On leave this week'
                                : `${week.summary.done} of ${week.summary.target} this week${week.summary.overdue ? ` · ${week.summary.overdue} overdue` : ''} · last week ${week.lastWeek.done} of ${week.lastWeek.target}`}
                        </small>
                    </div>
                    {week.canRemind && (
                        <button type="button" className="vdue-remind" onClick={remind} disabled={sending}><Send size={14} aria-hidden="true" /> {sending ? 'Sending…' : 'Remind'}</button>
                    )}
                </div>
            )}
            {note && <p className={`vdue-note${note.ok ? '' : ' is-bad'}`} role="status">{note.text}</p>}
            {week.onLeave ? null : total === 0 ? <p className="dfx-muted">Nothing due this week.</p> : (
                <>
                    {!showHeader && week.summary.left > 0 && (
                        <p className="vdue-banner" role="status">
                            <b>{week.summary.left} {week.summary.left === 1 ? 'customer' : 'customers'} to visit this week.</b>{' '}
                            {week.summary.overdue ? `${week.summary.overdue} overdue, ` : ''}{week.summary.planned} planned. Plan the rest so none slip.
                        </p>
                    )}
                    {!showHeader && week.summary.left === 0 && <p className="vdue-banner vdue-banner--ok" role="status"><b>You’re caught up.</b> Everyone due this week has been visited.</p>}
                    {([['Overdue', groups.overdue], ['Due this week', groups.due], ['Done this week', groups.done]] as const).map(([label, list]) => {
                        if (!list.length) return null;
                        const take = Math.max(0, Math.min(list.length, budget));
                        budget -= take;
                        if (take === 0) return null;
                        return (
                            <section key={label} aria-label={label}>
                                <h3 className="vdue-group">{label} · {list.length}</h3>
                                <ul className="vdue-list">
                                    {list.slice(0, take).map((item) => (
                                        <Row key={item.customerId} item={item} mine={week.you}
                                            onPlan={() => onPlanVisit(item.customerId)} onView={() => onViewDetails(item.customerId, item.company)} />
                                    ))}
                                </ul>
                            </section>
                        );
                    })}
                    {total > MAX_ROWS && (
                        <button type="button" className="dfx-link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${total}`}</button>
                    )}
                </>
            )}
        </div>
    );
}

export default function VisitsDuePanel({ people, refreshKey = 0, onPlanVisit, onViewDetails }: VisitsDuePanelProps) {
    const { data, loading, error, reload } = useVisitsDue(reqFor(people), true, refreshKey);
    // An optional panel that can't load (no access, or the visit-schedule tables aren't on the database yet) stays out of the way:
    // no box and no error for everyone who opens the Dashboard. Only once it has loaded and then fails to refresh does it say so.
    if (!data && !loading && error) return null;
    const list = data?.people ?? [];
    // Nothing tracked for anyone shown (no branch has a visit schedule yet, or they own no customer on one): no panel at all.
    if (data && list.every((p) => p.summary.target === 0 && p.notDue === 0 && !p.onLeave)) return null;
    const several = list.length > 1 || (list.length === 1 && !list[0]!.you);
    const count = panelCount(list);
    return (
        <section className="dfx-panel vdue" aria-label="Visits due" aria-busy={loading}>
            <div className="dfx-panel-head">
                <h2>Visits due</h2>
                <span className={count.left ? 'dfx-count' : undefined}>{data ? (count.left ? `${count.left} to go` : count.target ? 'All done' : 'This week') : 'Loading…'}</span>
            </div>
            {!data && loading && <p className="dfx-muted">Loading…</p>}
            {data && list.length === 0 && <p className="dfx-muted">No one to show.</p>}
            {list.map((week) => (
                <Person key={week.id} week={week} showHeader={several} onPlanVisit={onPlanVisit} onViewDetails={onViewDetails} onReminded={reload} />
            ))}
        </section>
    );
}
