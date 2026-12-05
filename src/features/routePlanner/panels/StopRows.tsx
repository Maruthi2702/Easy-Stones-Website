import { useState } from 'react';
import { X, ChevronUp, ChevronDown, GripVertical } from 'lucide-react';
import { nameOf } from '../helpers';
import type { MapPin, RecencyColors, ReturnPanel } from '../types';

/**
 * The Plan day panel's customer list, in stop order. "Pick" shows it to read and
 * remove from; "Order" adds the ways to move a stop — the ▲ ▼ pair (a tap works
 * where dragging a row is unproven under a finger) and dragging a row with a mouse.
 */
export type StopRowsProps = {
    selectedPins: MapPin[];
    orderById: Map<string, number>;
    colors: RecencyColors;
    onRemovePoint: (pin: MapPin) => void;
    onSelectPin: (pin: MapPin, origin?: ReturnPanel) => void;
    /** Set on the Order step: the rows can be moved. */
    onReorderStop?: (draggedId: string, targetId: string) => void;
    emptyText?: string;
};

const StopRows = ({ selectedPins, orderById, colors, onRemovePoint, onSelectPin, onReorderStop, emptyText = 'Nothing selected yet.' }: StopRowsProps) => {
    // Which stop is mid-drag, and which row it's hovering over — both null outside a drag.
    const [dragId, setDragId] = useState<string | null>(null);
    const [overId, setOverId] = useState<string | null>(null);
    // Stop order, not whatever order selectedPins is in — reads as an itinerary.
    const ordered = [...selectedPins].sort((a, b) => (orderById.get(a._id) ?? Infinity) - (orderById.get(b._id) ?? Infinity));
    const routedIds = ordered.filter(p => orderById.has(p._id)).map(p => p._id);

    return (
        <div className="rpv2-panel-list rpv2-tools-list">
            {selectedPins.length === 0 && <p className="rpv2-panel-list-empty">{emptyText}</p>}
            {ordered.map(pin => {
                // Only routed stops (the ones a "Stop N" badge shows for) can move — a pin
                // orderStops couldn't place has no position in the day to drop it into.
                const canMove = Boolean(onReorderStop) && orderById.has(pin._id);
                return (
                    <div
                        key={pin._id}
                        className={[
                            'rpv2-panel-list-row',
                            dragId === pin._id ? 'is-dragging' : '',
                            overId === pin._id && dragId && dragId !== pin._id ? 'is-drop-target' : ''
                        ].filter(Boolean).join(' ')}
                        draggable={canMove}
                        onDragStart={(e) => {
                            if (!canMove) return;
                            e.dataTransfer.setData('text/plain', pin._id);
                            e.dataTransfer.effectAllowed = 'move';
                            setDragId(pin._id);
                        }}
                        onDragEnd={() => { setDragId(null); setOverId(null); }}
                        onDragOver={(e) => {
                            if (!canMove || !dragId || dragId === pin._id) return;
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'move';
                            setOverId(pin._id);
                        }}
                        onDragLeave={() => setOverId(prev => (prev === pin._id ? null : prev))}
                        onDrop={(e) => {
                            e.preventDefault();
                            if (!canMove || !dragId || dragId === pin._id) return;
                            onReorderStop!(dragId, pin._id);
                            setDragId(null);
                            setOverId(null);
                        }}
                    >
                        {canMove && (
                            <span className="rpv2-panel-list-drag" aria-hidden="true" title="Drag to reorder">
                                <GripVertical size={14} />
                            </span>
                        )}
                        <span className="rpv2-panel-list-dot" style={{ background: colors[pin.recency.key] }} aria-hidden="true" />
                        <div
                            className="rpv2-panel-list-body"
                            role="button"
                            tabIndex={0}
                            onClick={() => onSelectPin(pin, 'tools')}
                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelectPin(pin, 'tools'); } }}
                        >
                            <span className="rpv2-panel-list-name">{nameOf(pin)}</span>
                            <span className="rpv2-panel-list-meta">{[pin.city, pin.customerType].filter(Boolean).join(' · ')}</span>
                        </div>
                        {orderById.has(pin._id) && <span className="rpv2-panel-stop">Stop {orderById.get(pin._id)}</span>}
                        {canMove && (
                            <span className="rpv2-panel-move">
                                <button
                                    type="button"
                                    className="rpv2-panel-icon-btn"
                                    disabled={routedIds[0] === pin._id}
                                    onClick={() => onReorderStop!(pin._id, routedIds[routedIds.indexOf(pin._id) - 1])}
                                    aria-label={`Move ${nameOf(pin)} earlier`}
                                    title="Move earlier"
                                >
                                    <ChevronUp size={14} />
                                </button>
                                <button
                                    type="button"
                                    className="rpv2-panel-icon-btn"
                                    disabled={routedIds[routedIds.length - 1] === pin._id}
                                    onClick={() => onReorderStop!(pin._id, routedIds[routedIds.indexOf(pin._id) + 1])}
                                    aria-label={`Move ${nameOf(pin)} later`}
                                    title="Move later"
                                >
                                    <ChevronDown size={14} />
                                </button>
                            </span>
                        )}
                        <button
                            type="button"
                            className="rpv2-panel-icon-btn is-danger"
                            onClick={() => onRemovePoint(pin)}
                            title="Remove from selection"
                            aria-label={`Remove ${nameOf(pin)} from the selection`}
                        >
                            <X size={14} />
                        </button>
                    </div>
                );
            })}
        </div>
    );
};

export default StopRows;
