import React, { useEffect, useMemo } from 'react';
import { X, Pencil, ChevronRight, Users as UsersIcon, MapPin, Mail } from 'lucide-react';
import { prettifyUsername } from '../../../utils/textUtils';
import { homeLocationOf } from '../../../utils/locationFilter';
import { onlineStatusOf } from '../../../utils/userPresence';
import { roleDisplayName } from './usersList';
import { FLAG_WORDS } from './peopleFlags';
import { personSummary, seesLabel } from './personSummary';
import type { PresenceRow } from '../../../utils/userPresence';
import type { PeopleFlags } from './peopleFlags';
import type { RoleRecord, UserRecord } from '../types';

export type PersonPanelProps = {
    user: UserRecord;
    users: UserRecord[];
    roles: RoleRecord[];
    flags?: PeopleFlags;
    live: Map<string, PresenceRow>;
    canEdit: boolean;
    onEdit: (user: UserRecord) => void;
    /** Opens someone else from the panel (a manager in the chain, a direct report). */
    onOpen: (user: UserRecord) => void;
    onClose: () => void;
};

const CARD_NAMES: Record<string, string> = { visits: 'Visits', location_tracking: 'Location Tracking', notifications: 'Notifications' };

/**
 * Users → a person: who they report to (the whole line up), who reports to them, what's wrong with their Reports to,
 * and whose work they see on each people feature, counted with the rule every screen uses. Edit user is one tap away.
 */
export default function PersonPanel({ user, users, roles, flags, live, canEdit, onEdit, onOpen, onClose }: PersonPanelProps) {
    const summary = useMemo(() => personSummary(user, users, roles), [user, users, roles]);
    const byId = useMemo(() => new Map(users.map((u) => [String(u._id), u])), [users]);
    const name = String(user.displayName || '').trim() || prettifyUsername(user.username);
    const status = onlineStatusOf(user, live);
    const marks = flags?.byId.get(String(user._id)) || [];
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);
    const open = (id: string) => { const u = byId.get(id); if (u) onOpen(u); };
    const cards = [...new Set(summary.reach.map((r) => r.card))];

    return (
        <div className="pp-scrim" onClick={onClose}>
            <aside className="pp-panel" role="dialog" aria-modal="true" aria-label={name} onClick={(e) => e.stopPropagation()}>
                <header className="pp-head">
                    <span className="avatar-small pp-avatar">{(user.displayName || user.username).substring(0, 2).toUpperCase()}</span>
                    <div className="pp-who">
                        <h3>{name}</h3>
                        <div className="pp-sub">
                            <span className={`role-badge ${user.role}`}>{roleDisplayName(roles, user.role)}</span>
                            <span className={`online-status ${status.kind}`}><span className={`online-dot ${status.kind}`} />{status.label}</span>
                        </div>
                    </div>
                    <button type="button" className="pp-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
                </header>

                <div className="pp-body">
                    <div className="pp-facts">
                        <span><MapPin size={14} /> {homeLocationOf(user) || 'No location'}{(user.assignedLocations || []).includes('*') ? ' · All locations' : (user.assignedLocations || []).length > 1 ? ` · ${(user.assignedLocations || []).length} locations` : ''}</span>
                        {user.email && <span><Mail size={14} /> {user.email}</span>}
                    </div>

                    {marks.length > 0 && (
                        <div className="pp-alerts">
                            {marks.map((m) => (
                                <div key={m} className={`pp-alert ${FLAG_WORDS[m].tone}`}>
                                    <strong>{FLAG_WORDS[m].row}.</strong> {FLAG_WORDS[m].title}
                                </div>
                            ))}
                        </div>
                    )}

                    <section className="pp-section">
                        <h4>Reports to</h4>
                        {summary.chain.length === 0 ? (
                            <p className="pp-muted">No one. They’re at the top of the chart.</p>
                        ) : (
                            <ol className="pp-chain">
                                {summary.chain.map((c, i) => (
                                    <li key={c.id}>
                                        <button type="button" className={`pp-link ${c.inactive ? 'pp-inactive' : ''}`} onClick={() => open(c.id)}>{c.name}{c.inactive ? ' (deactivated)' : ''}</button>
                                        {i < summary.chain.length - 1 && <ChevronRight size={14} aria-hidden="true" />}
                                    </li>
                                ))}
                                <li aria-current="true"><ChevronRight size={14} aria-hidden="true" /><strong>{name}</strong></li>
                            </ol>
                        )}
                    </section>

                    <section className="pp-section">
                        <h4><UsersIcon size={14} /> Their people</h4>
                        {summary.direct.length === 0 ? (
                            <p className="pp-muted">Nobody reports to them.</p>
                        ) : (
                            <>
                                <p className="pp-muted">{summary.direct.length} report straight to them{summary.belowCount > summary.direct.length ? `, ${summary.belowCount} in all below them` : ''}.</p>
                                <div className="pp-chips">
                                    {summary.direct.slice(0, 12).map((d) => <button key={d.id} type="button" className="pp-chip" onClick={() => open(d.id)}>{d.name}</button>)}
                                    {summary.direct.length > 12 && <span className="pp-muted">+{summary.direct.length - 12} more</span>}
                                </div>
                            </>
                        )}
                    </section>

                    <section className="pp-section">
                        <h4>Whose work they see</h4>
                        <p className="pp-muted">From the {roleDisplayName(roles, user.role)} role, counted from today’s Reports to and locations.</p>
                        {cards.map((card) => (
                            <div key={card} className="pp-reach-group">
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
                        <p className="pp-muted pp-note">Daily Report, Payments, Deliveries, Check-In Log, Team Files and Holds go by their locations.</p>
                    </section>
                </div>

                <footer className="pp-foot">
                    <button type="button" className="add-user-btn" onClick={() => onEdit(user)}>
                        <Pencil size={16} /> {canEdit ? 'Edit user' : 'View details'}
                    </button>
                </footer>
            </aside>
        </div>
    );
}
