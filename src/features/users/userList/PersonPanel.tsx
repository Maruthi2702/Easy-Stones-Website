import React, { useEffect, useMemo, useRef } from 'react';
import { X, Pencil, ChevronRight, ChevronUp, ChevronDown, Users as UsersIcon, GitBranch, Eye, UserRound } from 'lucide-react';
import { prettifyUsername } from '../../../utils/textUtils';
import { homeLocationOf } from '../../../utils/locationFilter';
import { onlineStatusOf } from '../../../utils/userPresence';
import { LocationTag } from '../../customers/list/parts';
import { roleDisplayName } from './usersList';
import { FLAG_WORDS } from './peopleFlags';
import { personSummary, seesLabel } from './personSummary';
import type { PresenceRow } from '../../../utils/userPresence';
import type { PeopleFlags } from './peopleFlags';
import type { RoleRecord, UserRecord } from '../types';
import '../../customers/list/CustomerList.css';

export type PersonPanelProps = {
    user: UserRecord;
    users: UserRecord[];
    roles: RoleRecord[];
    flags?: PeopleFlags;
    live: Map<string, PresenceRow>;
    canEdit: boolean;
    onEdit: (user: UserRecord) => void;
    /** Opens someone else from the panel (a manager in the chain, a direct report, ↑ ↓). */
    onOpen: (user: UserRecord) => void;
    onClose: () => void;
    /** The list the panel was opened from, for ↑ ↓ and "3 of 25" (as on the Customers drawer). */
    list?: UserRecord[];
};

const CARD_NAMES: Record<string, string> = { visits: 'Visits', location_tracking: 'Location Tracking', notifications: 'Notifications' };
const nameOf = (u: UserRecord | undefined) => (u ? String(u.displayName || '').trim() || prettifyUsername(u.username) : '');
const initials = (u: UserRecord) => nameOf(u).split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

/**
 * Users → a person, in the Customers drawer's look: ↑ ↓ through the list, who they report to (the whole line up),
 * who reports to them, what's wrong with their Reports to, their account, and whose work they see on each people
 * feature, counted with the rule every screen uses. Edit user is in the drawer's top bar.
 */
export default function PersonPanel({ user, users, roles, flags, live, canEdit, onEdit, onOpen, onClose, list = [] }: PersonPanelProps) {
    const summary = useMemo(() => personSummary(user, users, roles), [user, users, roles]);
    const byId = useMemo(() => new Map(users.map((u) => [String(u._id), u])), [users]);
    const name = nameOf(user);
    const status = onlineStatusOf(user, live);
    const marks = flags?.byId.get(String(user._id)) || [];
    const at = list.findIndex((u) => String(u._id) === String(user._id));
    const prev = at > 0 ? list[at - 1] : null;
    const next = at >= 0 && at < list.length - 1 ? list[at + 1] : null;
    const closeRef = useRef<HTMLButtonElement>(null);
    useEffect(() => { closeRef.current?.focus({ preventScroll: true }); }, []);
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
            const t = e.target as HTMLElement;
            if (/input|textarea|select/i.test(t.tagName)) return;
            if (e.key === 'ArrowUp' && prev) { e.preventDefault(); onOpen(prev); }
            if (e.key === 'ArrowDown' && next) { e.preventDefault(); onOpen(next); }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose, onOpen, prev, next]);
    const open = (id: string) => { const u = byId.get(id); if (u) onOpen(u); };
    const cards = [...new Set(summary.reach.map((r) => r.card))];
    const assigned = user.assignedLocations || [];

    return (
        <>
            <div className="cl-scrim users-cl-scrim" onClick={onClose} aria-hidden="true" />
            <aside className="cl-drawer cl users-cl-drawer" role="dialog" aria-modal="true" aria-label={`${name} details`}>
                <div className="cl-drawer-top">
                    <div className="cl-rowmenu">
                        <button type="button" className="cl-btn sm" onClick={() => onEdit(user)}>
                            <Pencil size={14} aria-hidden="true" />{canEdit ? 'Edit user' : 'View account'}
                        </button>
                    </div>
                    {at >= 0 && list.length > 1 ? (
                        <div className="cl-pager" role="group" aria-label="Move between people">
                            <button type="button" className="cl-pager-btn" aria-label="Previous person" title="Previous (↑)" disabled={!prev} onClick={() => prev && onOpen(prev)}><ChevronUp size={18} /></button>
                            <span className="cl-pager-pos" aria-live="polite">{at + 1} <span className="of">of {list.length}</span></span>
                            <button type="button" className="cl-pager-btn" aria-label="Next person" title="Next (↓)" disabled={!next} onClick={() => next && onOpen(next)}><ChevronDown size={18} /></button>
                        </div>
                    ) : <span />}
                    <button ref={closeRef} type="button" className="fm-close cl-drawer-close" aria-label="Close details" title="Close (Esc)" onClick={onClose}><X size={18} /></button>
                </div>

                <div className="cl-drawer-body">
                    <div className="cl-dh" style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                        <span className="cl-av lg" aria-hidden="true" style={{ width: 48, height: 48, fontSize: 15 }}>{initials(user)}</span>
                        <div style={{ minWidth: 0 }}>
                            <h3>{name}</h3>
                            <div className="cl-dh-meta">
                                <span className="cl-lvl">{roleDisplayName(roles, user.role)}</span>
                                {assigned.includes('*') ? <span className="cl-lvl">All locations</span> : homeLocationOf(user) && <LocationTag name={homeLocationOf(user)} />}
                                <span className="cl-sd"><span className={`cl-dot ${user.isActive === false ? 'closed' : status.kind === 'active' ? 'on' : status.kind === 'idle' ? 'try' : 'closed'}`} aria-hidden="true" />{user.isActive === false ? 'Deactivated' : status.label}</span>
                            </div>
                        </div>
                    </div>

                    {marks.map((m) => (
                        <div key={m} className={`pp-alert ${FLAG_WORDS[m].tone}`}><strong>{FLAG_WORDS[m].row}.</strong> {FLAG_WORDS[m].title}</div>
                    ))}

                    <section className="cl-sec" aria-label="Reporting line">
                        <h4><GitBranch size={15} aria-hidden="true" />Reports to</h4>
                        {summary.chain.length === 0 ? (
                            <div className="cl-muted" style={{ fontSize: 13.5 }}>No one. They’re at the top of the chart.</div>
                        ) : (
                            <ol className="pp-chain">
                                {summary.chain.map((c) => (
                                    <li key={c.id}>
                                        <button type="button" className={`pp-link ${c.inactive ? 'pp-inactive' : ''}`} onClick={() => open(c.id)}>{c.name}{c.inactive ? ' (deactivated)' : ''}</button>
                                        <ChevronRight size={14} aria-hidden="true" />
                                    </li>
                                ))}
                                <li aria-current="true"><strong>{name}</strong></li>
                            </ol>
                        )}
                    </section>

                    <section className="cl-sec" aria-label="Their people">
                        <h4><UsersIcon size={15} aria-hidden="true" />Their people {summary.direct.length > 0 && <span className="cl-plus" style={{ margin: 0 }}>{summary.belowCount}</span>}</h4>
                        {summary.direct.length === 0 ? (
                            <div className="cl-muted" style={{ fontSize: 13.5 }}>Nobody reports to them.</div>
                        ) : (
                            <>
                                <div className="cl-muted" style={{ fontSize: 13.5, marginBottom: 10 }}>
                                    {summary.direct.length} report straight to them{summary.belowCount > summary.direct.length ? `, ${summary.belowCount} in all below them` : ''}.
                                </div>
                                <div className="pp-chips">
                                    {summary.direct.slice(0, 12).map((d) => <button key={d.id} type="button" className="pp-chip" onClick={() => open(d.id)}>{d.name}</button>)}
                                    {summary.direct.length > 12 && <span className="cl-muted">+{summary.direct.length - 12} more</span>}
                                </div>
                            </>
                        )}
                    </section>

                    <section className="cl-sec" aria-label="Whose work they see">
                        <h4><Eye size={15} aria-hidden="true" />Whose work they see</h4>
                        <div className="cl-muted" style={{ fontSize: 13, marginBottom: 4 }}>From the {roleDisplayName(roles, user.role)} role, counted from today’s Reports to and locations.</div>
                        {cards.map((card) => (
                            <div key={card}>
                                <div className="pp-reach-card">{CARD_NAMES[card] || card}</div>
                                {summary.reach.filter((r) => r.card === card).map((r) => (
                                    <div key={r.id} className={`pp-reach ${r.sees === null ? 'off' : ''}`}>
                                        <span>{r.label}</span>
                                        <span className="pp-reach-level">{r.levelLabel}</span>
                                        <span className="pp-reach-count">{seesLabel(r)}</span>
                                    </div>
                                ))}
                            </div>
                        ))}
                        <div className="cl-muted" style={{ fontSize: 12.5, marginTop: 10 }}>Daily Report, Payments, Deliveries, Check-In Log, Team Files and Holds go by their locations.</div>
                    </section>

                    <section className="cl-sec" aria-label="Account">
                        <h4><UserRound size={15} aria-hidden="true" />Account</h4>
                        <dl className="cl-kv">
                            <dt>Username</dt><dd>{user.username}</dd>
                            <dt>Email</dt><dd>{user.email || <span className="cl-miss">No email</span>}</dd>
                            <dt>Phone</dt><dd>{user.phone || <span className="cl-miss">No phone</span>}</dd>
                            <dt>Locations</dt><dd>{assigned.includes('*') ? 'All locations' : (assigned.join(', ') || <span className="cl-miss">None</span>)}</dd>
                            <dt>Joined</dt><dd>{user.joiningDate ? new Date(String(user.joiningDate)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}</dd>
                        </dl>
                    </section>
                </div>
            </aside>
        </>
    );
}
