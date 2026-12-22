import { useState, type MouseEvent } from 'react';
import { Check, AlertTriangle, Ellipsis } from 'lucide-react';
import type { PlannerItem } from '../plannerSchedule';
import type { StopMove } from '../useMoveStop';
import { activityModifier, activityColor, customerName, isPastStop, lengthOf, timeLabel, timeParts, visitFlag } from '../salesPlanner';
import type { Loose } from '../../../types/records';
import useIsPhone from '../../../components/shared/form/useIsPhone';
import PlannerActionsSheet from './PlannerActionsSheet';
import PlannerStopMenu from './PlannerStopMenu';
import { openDirections } from '../directions';
import useNow from '../useNow';

export type CardActions = {
    move: StopMove;
    onSelectCustomer?: (customer: Loose) => void;
    /** Open the customer's basic card (View details in a stop's menu). */
    onViewDetails?: (customer: { customerId: string; company: string }) => void;
    /** Add visit / Add resource in a stop's menu, on that stop's customer. Absent when the login can't add them. */
    onAddVisit?: (customer: { _id: string; company: string }) => void;
    onAddResource?: (customer: { _id: string; company: string }) => void;
    onEdit: (item: PlannerItem) => void;
    onDelete: (id: string) => void;
    /** Whether this stop is yours to change (the team calendar shows others', read only). */
    editable?: (item: PlannerItem) => boolean;
    /** More than you is on screen: each stop says whose calendar it's on. */
    showOwner?: boolean;
};

/**
 * One stop in a day column or the weekend rail: open, edit, delete, drag.
 * On a phone (SalesPlanner.css, under 640px) the time sits in its own column and
 * the pencil and bin collapse into one "⋯" that opens a bottom sheet, so a
 * long name keeps its width and every action is a full touch target.
 */
export default function PlannerCard({ item, move, onSelectCustomer, onViewDetails, onAddVisit, onAddResource, onEdit, onDelete, editable, showOwner = false }: { item: PlannerItem } & CardActions) {
    const flag = visitFlag(item);
    const past = isPastStop(item, useNow());
    const canChange = editable ? editable(item) : true;
    const owner = showOwner ? String(item.ownerName || '').trim() : '';
    const drag = move.dragProps(item);
    const movable = 'draggable' in drag;
    const [open, setOpen] = useState(false);
    const phone = useIsPhone();
    // A stop's customer is populated (an object) or only its id.
    const directionsId = typeof item.customerId === 'string' ? item.customerId : String(item.customerId?._id || '');
    const viewDetails = onViewDetails && directionsId ? () => onViewDetails({ customerId: directionsId, company: customerName(item) }) : undefined;
    const addVisit = onAddVisit && directionsId ? () => onAddVisit({ _id: directionsId, company: customerName(item) }) : undefined;
    const addResource = onAddResource && directionsId ? () => onAddResource({ _id: directionsId, company: customerName(item) }) : undefined;
    const { clock, period } = timeParts(item.startTime);
    const length = lengthOf(item);
    // Clicking the card itself opens Edit schedule on your own stop, View details
    // on someone else's (owner's pick, 2026-12-16). The name, ⋯, kebab and sheet keep
    // their own actions; a click that bubbles from the portaled menu or sheet
    // (React events cross portals, the DOM doesn't) is ignored.
    const openCard = (e: MouseEvent<HTMLDivElement>) => {
        const target = e.target as Node;
        if (!e.currentTarget.contains(target)) return;
        if ((target as Element).closest?.('button, a, input, select, textarea, [role="dialog"], [role="menu"]')) return;
        if (canChange) onEdit(item);
        else viewDetails?.();
    };
    return (
        <div
            className={`pl-item pl-item--${activityModifier(item.activityType)}${move.itemState(item)}${flag ? ` is-${flag}` : ''}${open ? ' is-open' : ''}${past ? ' is-past' : ''}${canChange ? '' : ' is-readonly'}${canChange || viewDetails ? ' is-clickable' : ''}`}
            title={movable ? `${customerName(item)} — drag to another day, or press Space to move it with the arrow keys` : `${customerName(item)}${owner ? ` — ${owner}'s calendar` : ''}`}
            onClick={openCard}
            {...drag}
        >
            <div className="pl-time">
                <span className="pl-time-clock">{clock}</span>
                {period && <span className="pl-time-period">{period}</span>}
            </div>
            <div className="pl-item-top">
                <span
                    className="pl-typedot"
                    style={{ background: activityColor(item.activityType) }}
                    aria-hidden="true"
                />
                <button
                    type="button"
                    className="pl-name"
                    onClick={() => onSelectCustomer && onSelectCustomer(item.customerId as Loose)}
                    title={`Open ${customerName(item)}`}
                >
                    {customerName(item)}
                </button>
                {!phone && (
                    <PlannerStopMenu
                        item={item}
                        onDirections={directionsId ? () => { void openDirections(directionsId); } : undefined}
                        onViewDetails={viewDetails}
                        onOpenCustomer={onSelectCustomer ? () => onSelectCustomer(item.customerId as Loose) : undefined}
                        onAddVisit={addVisit}
                        onAddResource={addResource}
                        onEdit={canChange ? () => onEdit(item) : undefined}
                        onDelete={canChange ? () => onDelete(item._id) : undefined}
                    />
                )}
                {canChange && (
                <button
                    type="button"
                    className="pl-kebab"
                    aria-expanded={open}
                    aria-haspopup="dialog"
                    aria-label={`More for ${customerName(item)}`}
                    onClick={() => setOpen(o => !o)}
                >
                    <Ellipsis size={20} />
                </button>
                )}
            </div>
            <div className="pl-meta">
                {owner && <span className="pl-owner">{owner} · </span>}
                <span className="pl-meta-time">{timeLabel(item.startTime)} · </span>{item.activityType || 'Visit'}{length && ` · ${length}`}
                {/* source 'visit_log' = added by logging a visit with
                    nothing scheduled (src/services/visitSchedule.ts). */}
                {flag === 'done' && (item.source === 'visit_log' ? (
                    <span className="pl-visit-flag pl-visit-flag--done" title="Not planned — added when the visit was logged">
                        <Check size={11} /> Drop-in
                    </span>
                ) : (
                    <span className="pl-visit-flag pl-visit-flag--done"><Check size={11} /> Visited</span>
                ))}
                {flag === 'missed' && (
                    <span className="pl-visit-flag pl-visit-flag--missed"><AlertTriangle size={11} /> Missed</span>
                )}
            </div>
            {item.notes && <div className="pl-note" title={item.notes}>{item.notes}</div>}
            {canChange && phone && open && (
                <PlannerActionsSheet
                    item={item}
                    onClose={() => setOpen(false)}
                    onViewDetails={viewDetails}
                    onOpenCustomer={onSelectCustomer ? () => onSelectCustomer(item.customerId as Loose) : undefined}
                    onDirections={directionsId ? () => { void openDirections(directionsId); } : undefined}
                    onAddVisit={addVisit}
                    onAddResource={addResource}
                    onEdit={() => onEdit(item)}
                    onDelete={() => onDelete(item._id)}
                />
            )}
        </div>
    );
}
