import { useMemo } from 'react';
import { Eye, Loader, Pencil, Trash2 } from 'lucide-react';
import { useResourceFamilies, useResourceTypes } from '../../../api/typeLists';
import RowMenu from '../../../components/shared/RowMenu';
import type { RowMenuItem } from '../../../components/shared/RowMenu';
import { canDeleteVisit, canModifyVisit } from '../../../utils/visitAccess';
import { resourceQty } from '../../../utils/resourceForm';
import type { Loose } from '../../../types/records';
import { useResourceLocations } from '../../../api/visitLocations';
import { LocationChip } from '../../location';
import './ResourcesPanel.css';
import {
    familyColour, familyTag, customerParts, groupByWeek, loggedByOf, resourceDay, shortDay, typeInfoFrom, typeOf
} from './resourceList';

export type ResourceRowActions = {
    currentUser: Loose | null;
    currentUserId: string | null;
    /** What the viewer reaches (useMyTeam): the team their Edit / Delete level means. */
    team: unknown;
    /** The resource being opened (its row waits). */
    loadingResourceId: string | null;
    onViewResource: (resource: Loose) => void;
    onEditResource: (resource: Loose) => void;
    onDeleteResource: (resourceId: string, customerId?: string | null) => void;
};

type RowsProps = ResourceRowActions & {
    rows: Loose[];
    today: string;
    /** False on a customer's profile, where every row is that customer (the Resources tab). */
    showCustomer?: boolean;
};

/** Inactive / Archived beside the type; Active (or blank) says nothing. */
const StatusTag = ({ status }: { status: unknown }) => {
    const s = String(status || '').trim();
    return s && s.toLowerCase() !== 'active' ? <span className="rs-status">{s}</span> : null;
};

// A resource follows the visit rules, its uploader standing in for who logged
// the visit (resourceAccessArgs in server.ts, which checks it again).
const accessArgs = (a: ResourceRowActions, r: Loose) => [
    { ...a.currentUser, id: a.currentUserId },
    { createdBy: r.uploadedBy || r.createdBy },
    a.team
] as const;

const rowMenuItems = (a: ResourceRowActions, r: Loose): RowMenuItem[] => {
    const items: RowMenuItem[] = [{ key: 'view', label: 'View', icon: Eye, onClick: () => a.onViewResource(r) }];
    if (canModifyVisit(...accessArgs(a, r))) items.push({ key: 'edit', label: 'Edit', icon: Pencil, onClick: () => a.onEditResource(r) });
    if (canDeleteVisit(...accessArgs(a, r))) {
        items.push({ key: 'delete', label: 'Delete', icon: Trash2, danger: true, divider: true, onClick: () => a.onDeleteResource(r._id, r.customerId) });
    }
    return items;
};

/** The Resource Types list as a lookup: family and label for a stored type name. */
const useTypeInfo = () => {
    const { types } = useResourceTypes();
    const families = useResourceFamilies().types;
    return useMemo(() => typeInfoFrom(types, families), [types, families]);
};

const TypeChip = ({ type }: { type: string }) => {
    const { family, label } = useTypeInfo()(type);
    return <span className={`rs-type rs-type--${familyColour(family)}`}><i aria-hidden="true" />{type ? label : '—'}</span>;
};

/** Desktop and tablet: one row per resource; a click (or Enter) opens it. */
export function ResourceTable({ rows, today, showCustomer = true, ...a }: RowsProps) {
    // Where each was logged, for the viewers who may see it (the same rows on the Dashboard and the profile's Resources tab).
    const locations = useResourceLocations(rows.map((r) => String(r._id)));
    return (
        <div className="dashboard-table-wrapper">
            <table className="dashboard-table rs-table">
                <thead>
                    <tr>
                        <th>Date</th>
                        {showCustomer && <th>Customer</th>}
                        <th>Resource</th>
                        <th className="rs-num">Qty</th>
                        <th className="rs-col-note">Note</th>
                        <th className="rs-col-by">Logged by</th>
                        <th><span className="rs-sr">Actions</span></th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map((r) => {
                        const { company, contact } = customerParts(r);
                        const note = r.description || r.notes || '';
                        const sub = [contact, r.city].filter(Boolean).join(' · ');
                        const busy = a.loadingResourceId === r._id;
                        return (
                            <tr
                                key={r._id}
                                className="rs-row"
                                tabIndex={0}
                                aria-label={showCustomer ? `Open ${typeOf(r)} at ${company}` : `Open ${typeOf(r)}`}
                                onClick={() => !busy && a.onViewResource(r)}
                                onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget && !busy) a.onViewResource(r); }}
                            >
                                <td className="rs-date">{shortDay(resourceDay(r), today)}</td>
                                {showCustomer && (
                                    <td className="rs-cust">
                                        <strong>{company || '—'}</strong>
                                        {sub && <span className="rs-sub">{sub}</span>}
                                        {note && <span className="rs-note-inline">{note}</span>}
                                    </td>
                                )}
                                <td>
                                    <TypeChip type={typeOf(r)} /><StatusTag status={r.status} />
                                    <LocationChip location={locations[String(r._id)]} />
                                    {!showCustomer && note && <span className="rs-note-inline">{note}</span>}
                                </td>
                                <td className="rs-num">{resourceQty(r)}</td>
                                <td className="rs-col-note rs-note">{note || '—'}</td>
                                <td className="rs-col-by rs-by">{loggedByOf(r)}</td>
                                <td className="rs-actions" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                                    {busy
                                        ? <Loader size={16} className="animate-spin" aria-label="Opening" />
                                        : <RowMenu label="Resource actions" items={rowMenuItems(a, r)} />}
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}

/** Phones: cards under week headings; the whole card opens the resource (Edit / Delete are inside it). */
export function ResourceCards({ rows, today, showCustomer = true, ...a }: RowsProps) {
    const info = useTypeInfo();
    const families = useResourceFamilies().types;
    const locations = useResourceLocations(rows.map((r) => String(r._id)));
    return (
        <div className="rs-cards">
            {groupByWeek(rows, today).map((group) => (
                <section key={group.heading} className="rs-week" aria-label={group.heading}>
                    <h3 className="rs-week-head"><span>{group.heading}</span><span>{group.rows.length}</span></h3>
                    {group.rows.map((r) => {
                        const { company } = customerParts(r);
                        const type = typeOf(r);
                        const { family, label: typeLabel } = info(type);
                        const meta = [showCustomer ? r.city : '', loggedByOf(r)].filter(Boolean).join(' · ');
                        const note = r.description || r.notes || '';
                        const busy = a.loadingResourceId === r._id;
                        return (
                            <button key={r._id} type="button" className="rs-card" disabled={busy} onClick={() => a.onViewResource(r)}>
                                <span className={`rs-tile rs-type--${familyColour(family)}`} aria-hidden="true">{familyTag(family, families)}</span>
                                <span className="rs-card-text">
                                    {showCustomer
                                        ? <><strong>{company || '—'}</strong><span>{type ? typeLabel : '—'}<StatusTag status={r.status} /></span></>
                                        : <><strong>{type ? typeLabel : '—'}<StatusTag status={r.status} /></strong>{note && <span>{note}</span>}</>}
                                    {meta && <small>{meta}</small>}
                                    <LocationChip location={locations[String(r._id)]} />
                                </span>
                                <span className="rs-card-side">
                                    {busy ? <Loader size={14} className="animate-spin" aria-label="Opening" /> : shortDay(resourceDay(r), today)}
                                    <span className="rs-qty">×{resourceQty(r)}</span>
                                </span>
                            </button>
                        );
                    })}
                </section>
            ))}
        </div>
    );
}
