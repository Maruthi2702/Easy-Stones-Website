import React, { useMemo, useState } from 'react';
import { ChevronRight, ChevronsDownUp, ChevronsUpDown } from 'lucide-react';
import LocationPicker from '../../../components/shared/form/LocationPicker';
import { prettifyUsername } from '../../../utils/textUtils';
import { homeLocationOf } from '../../../utils/locationFilter';
import { roleDisplayName } from '../userList/usersList';
import { FLAG_WORDS } from '../userList/peopleFlags';
import { allParents, chartFor, chartSize, openAtStart } from './orgChartView';
import type { ChartRow } from './orgChartView';
import type { PeopleFlags } from '../userList/peopleFlags';
import type { AdminLocation, RoleRecord, UserRecord } from '../types';

export type OrgChartViewProps = {
    users: UserRecord[];
    roles: RoleRecord[];
    locations: AdminLocation[];
    flags: PeopleFlags;
    /** Opens the person (Edit user, or View details). */
    onOpen: (user: UserRecord) => void;
};

/**
 * Users → Org chart: who reports to whom, from each person's Reports to. A location narrows it to the people there,
 * with the people above them faded so the line to the top stays whole. Deactivated people aren't drawn; their people
 * hang under the next manager up and carry the "Manager deactivated" mark until someone is picked.
 */
export default function OrgChartView({ users, roles, locations, flags, onOpen }: OrgChartViewProps) {
    const [location, setLocation] = useState('');
    const rows = useMemo(() => chartFor(users, location), [users, location]);
    const [open, setOpen] = useState<Set<string> | null>(null);
    const shown = open ?? openAtStart(rows);
    const everyParent = useMemo(() => allParents(rows), [rows]);
    const allOpen = everyParent.size > 0 && [...everyParent].every((id) => shown.has(id));
    const toggle = (id: string) => setOpen(() => { const next = new Set(shown); if (next.has(id)) next.delete(id); else next.add(id); return next; });

    const renderRow = (row: ChartRow, depth: number): React.ReactNode => {
        const u = row.person as UserRecord;
        const name = String(u.displayName || '').trim() || prettifyUsername(u.username);
        const isOpen = shown.has(row.id);
        const marks = flags.byId.get(row.id) || [];
        return (
            <li key={row.id} className="org-node">
                <div className={`org-card ${row.here ? '' : 'org-card-context'}`} style={{ '--org-depth': depth } as React.CSSProperties}>
                    {row.reports.length > 0 ? (
                        <button type="button" className={`org-toggle ${isOpen ? 'open' : ''}`} aria-expanded={isOpen} aria-label={`${isOpen ? 'Hide' : 'Show'} ${name}'s people`} onClick={() => toggle(row.id)}>
                            <ChevronRight size={16} />
                        </button>
                    ) : <span className="org-toggle-space" />}
                    <button type="button" className="org-person" onClick={() => onOpen(u)}>
                        <span className="avatar-small">{(u.displayName || u.username).substring(0, 2).toUpperCase()}</span>
                        <span className="org-person-names">
                            <span className="org-person-name">{name}</span>
                            <small>{homeLocationOf(u) || 'No location'}</small>
                        </span>
                    </button>
                    <span className={`role-badge ${u.role}`}>{roleDisplayName(roles, u.role)}</span>
                    {marks.map((m) => <span key={m} className={`people-flag-pill ${FLAG_WORDS[m].tone}`} title={FLAG_WORDS[m].title}>{FLAG_WORDS[m].row}</span>)}
                    {row.below > 0 && <span className="org-count">{row.below} below</span>}
                </div>
                {isOpen && row.reports.length > 0 && <ul className="org-children">{row.reports.map((r) => renderRow(r, depth + 1))}</ul>}
            </li>
        );
    };

    return (
        <div className="org-chart">
            <div className="org-chart-toolbar">
                <div className="org-chart-location">
                    <LocationPicker id="org-chart-location" value={location} onChange={(v) => { setLocation(v); setOpen(null); }} options={locations} allLabel="All locations" sheetTitle="Location" />
                </div>
                <span className="org-chart-count">{chartSize(rows)} {chartSize(rows) === 1 ? 'person' : 'people'}</span>
                {everyParent.size > 0 && (
                    <button type="button" className="online-filter-btn" onClick={() => setOpen(allOpen ? new Set() : everyParent)}>
                        {allOpen ? <ChevronsDownUp size={16} /> : <ChevronsUpDown size={16} />}
                        {allOpen ? 'Collapse all' : 'Expand all'}
                    </button>
                )}
            </div>
            {location && <p className="org-chart-note">Faded people work elsewhere. They’re shown so the line up to the top stays whole.</p>}
            {rows.length === 0
                ? <div className="empty-table-row">Nobody works at {location}.</div>
                : <ul className="org-tree">{rows.map((r) => renderRow(r, 0))}</ul>}
        </div>
    );
}
