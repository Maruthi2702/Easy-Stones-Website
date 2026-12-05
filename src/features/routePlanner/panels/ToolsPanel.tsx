import { useState } from 'react';
import { Target, Circle, Lasso, X, CalendarPlus, ChevronUp, ChevronDown, GripVertical } from 'lucide-react';
import { nameOf } from '../helpers';
import AreaScheduleSection from './AreaScheduleSection';
import AreaLeads from './AreaLeads';
import type { AreaLeadsProps } from './AreaLeads';
import type { DayScheduleProps } from './AreaScheduleSection';
import type { DrawMode, MapPin, RecencyColors, ReturnPanel } from '../types';
import './ToolsPanel.css';

/**
 * The "Tools" panel — same fixed right column every other rpv2-panel uses,
 * opened from RunDrawer's tool icon rather than a pin click. This is the
 * one way a day gets built: pick Radius (drag a circle) or Lasso (trace a
 * freehand outline) anywhere on the map, and whatever falls inside becomes
 * the stop-ordered selected customers listed below — replacing whatever
 * was selected before, not adding to it. That selection persists
 * independent of the type/recency/rep filters narrowing the map, and
 * across removing points one at a time, until it's cleared or scheduled.
 * The standalone "Selected customers" panel this used to share the same
 * selection with (RunDrawer's Users icon, MapCanvas's old showAreaList)
 * was removed once this panel covered the identical ground — one place
 * to view/manage a selection, not two.
 *
 * Scheduling reuses AreaScheduleSection as-is (the same date/start-time/
 * mins-per-stop fields and run summary that removed panel used to show for
 * this identical day) — a plain "Create Route" button used to sit here
 * instead, calling the same scheduleDay underneath but with none of that
 * context visible before committing. The trigger itself is its own
 * full-width button here rather than a small icon for a header row
 * beside a title — alone in this footer
 * (which used to hold a full-width primary button) it read as an
 * undersized, floating afterthought instead of this panel's one
 * committing action.
 */
export type ToolsPanelProps = DayScheduleProps & {
    onClose: () => void;
    mode: DrawMode;
    onArmRadius: () => void;
    onArmLasso: () => void;
    selectedPins: MapPin[];
    orderById: Map<string, number>;
    colors: RecencyColors;
    onRemovePoint: (pin: MapPin) => void;
    onReorderStop: (draggedId: string, targetId: string) => void;
    onSelectPin: (pin: MapPin, origin?: ReturnPanel) => void;
    scheduleOpen: boolean;
    onToggleSchedule: () => void;
    /** The Leads tab: found leads inside the drawn shape, and the search that looks only there. */
    leads: AreaLeadsProps;
    /** Where the day starts: the rep's own location (true) or its first stop. */
    startsFromYou?: boolean;
};

const ToolsPanel = ({
    onClose,
    mode, onArmRadius, onArmLasso,
    selectedPins, orderById, colors, onRemovePoint, onReorderStop, onSelectPin,
    can, saving,
    date, onDateChange, startAt, onStartAtChange, stopMinutes, onStopMinutesChange,
    day, summary, onScheduleDay, replaceExisting, onReplaceExistingChange, onClearPlannedDay, saved,
    scheduleOpen, onToggleSchedule, leads, startsFromYou = false
}: ToolsPanelProps) => {
    // Which stop is mid-drag, and which row it's currently hovering over —
    // both null outside a drag. Local to this panel: the drop only needs to
    // report the two ids involved (see onReorderStop), not the whole gesture.
    const [dragId, setDragId] = useState<string | null>(null);
    const [overId, setOverId] = useState<string | null>(null);
    const [view, setView] = useState<'customers' | 'leads'>('customers');
    // The list in stop order — what is drawn, and what the ▲ ▼ buttons move within.
    const ordered = [...selectedPins].sort((a, b) => (orderById.get(a._id) ?? Infinity) - (orderById.get(b._id) ?? Infinity));
    const routedIds = ordered.filter(p => orderById.has(p._id)).map(p => p._id);

    return (
    <div className="rpv2-panel" data-dialog="tools">
        <div className="rpv2-panel-head">
            <div className="rpv2-panel-head-top">
                <Target size={16} />
                <span className="rpv2-panel-head-title">Tools</span>
                <button type="button" className="rpv2-panel-close" onClick={onClose} aria-label="Close">
                    <X size={18} />
                </button>
            </div>
        </div>

        <div className="rpv2-tools-body">
            <div className="rpv2-tools-mode-row">
                <button
                    type="button"
                    className={`rpv2-tools-mode-btn ${mode === 'radius' ? 'is-armed' : ''}`}
                    onClick={onArmRadius}
                    aria-pressed={mode === 'radius'}
                >
                    <Circle size={15} />
                    Radius
                </button>
                <button
                    type="button"
                    className={`rpv2-tools-mode-btn ${mode === 'lasso' ? 'is-armed' : ''}`}
                    onClick={onArmLasso}
                    aria-pressed={mode === 'lasso'}
                >
                    <Lasso size={15} />
                    Lasso
                </button>
            </div>
            <p className="rpv2-tools-hint">
                {mode === 'radius' && 'Click and drag on the map to draw a circle — everything inside it becomes the selection below.'}
                {mode === 'lasso' && 'Click and drag to trace an outline — everything inside it becomes the selection below.'}
                {!mode && 'Choose Radius or Lasso, then draw on the map to select customers and list the leads inside.'}
            </p>

            <div className="rpv2-tools-tabs" role="tablist">
                <button type="button" role="tab" aria-selected={view === 'customers'} className={view === 'customers' ? 'is-on' : ''} onClick={() => setView('customers')}>
                    Customers ({selectedPins.length})
                </button>
                <button type="button" role="tab" aria-selected={view === 'leads'} className={view === 'leads' ? 'is-on' : ''} onClick={() => setView('leads')}>
                    Leads ({leads.leads.length})
                </button>
            </div>
        </div>

        {view === 'leads' ? <AreaLeads {...leads} /> : (
        <div className="rpv2-panel-list rpv2-tools-list">
            {selectedPins.length === 0 && (
                <p className="rpv2-panel-list-empty">Nothing selected yet.</p>
            )}
            {/* Stop order, not whatever order selectedPins itself happens
                to be in — reads as an itinerary rather than an arbitrary
                list. */}
            {ordered
                .map(pin => {
                    // Only routed stops (the ones a "Stop N" badge shows for)
                    // are draggable — a pin orderStops couldn't place has no
                    // position in the day to drop it into.
                    const canDrag = Boolean(onReorderStop) && orderById.has(pin._id);
                    return (
                    <div
                        key={pin._id}
                        className={[
                            'rpv2-panel-list-row',
                            dragId === pin._id ? 'is-dragging' : '',
                            overId === pin._id && dragId && dragId !== pin._id ? 'is-drop-target' : ''
                        ].filter(Boolean).join(' ')}
                        draggable={canDrag}
                        onDragStart={(e) => {
                            if (!canDrag) return;
                            e.dataTransfer.setData('text/plain', pin._id);
                            e.dataTransfer.effectAllowed = 'move';
                            setDragId(pin._id);
                        }}
                        onDragEnd={() => { setDragId(null); setOverId(null); }}
                        onDragOver={(e) => {
                            if (!canDrag || !dragId || dragId === pin._id) return;
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'move';
                            setOverId(pin._id);
                        }}
                        onDragLeave={() => setOverId(prev => (prev === pin._id ? null : prev))}
                        onDrop={(e) => {
                            e.preventDefault();
                            if (!canDrag || !dragId || dragId === pin._id) return;
                            onReorderStop(dragId, pin._id);
                            setDragId(null);
                            setOverId(null);
                        }}
                    >
                        {canDrag && (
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
                        {canDrag && (
                            // A tap-sized way to reorder: dragging a row needs a mouse (and is unproven under a finger).
                            <span className="rpv2-panel-move">
                                <button
                                    type="button"
                                    className="rpv2-panel-icon-btn"
                                    disabled={routedIds[0] === pin._id}
                                    onClick={() => onReorderStop(pin._id, routedIds[routedIds.indexOf(pin._id) - 1])}
                                    aria-label={`Move ${nameOf(pin)} earlier`}
                                    title="Move earlier"
                                >
                                    <ChevronUp size={14} />
                                </button>
                                <button
                                    type="button"
                                    className="rpv2-panel-icon-btn"
                                    disabled={routedIds[routedIds.length - 1] === pin._id}
                                    onClick={() => onReorderStop(pin._id, routedIds[routedIds.indexOf(pin._id) + 1])}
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
        )}

        {scheduleOpen && (
            <AreaScheduleSection
                date={date}
                onDateChange={onDateChange}
                startAt={startAt}
                onStartAtChange={onStartAtChange}
                stopMinutes={stopMinutes}
                onStopMinutesChange={onStopMinutesChange}
                day={day}
                summary={summary}
                can={can}
                saving={saving}
                onScheduleDay={onScheduleDay}
                replaceExisting={replaceExisting}
                onReplaceExistingChange={onReplaceExistingChange}
                onClearPlannedDay={onClearPlannedDay}
                saved={saved}
                startsFromYou={startsFromYou}
            />
        )}

        <div className="rpv2-panel-actions rpv2-tools-actions">
            <button
                type="button"
                className="is-primary"
                onClick={onToggleSchedule}
                aria-expanded={scheduleOpen}
            >
                {scheduleOpen ? <ChevronUp size={14} /> : <CalendarPlus size={14} />}
                {scheduleOpen ? 'Hide schedule' : 'Schedule'}
                {day.length > 0 && <span className="rpv2-tools-schedule-count">{day.length}</span>}
            </button>
        </div>
    </div>
    );
};

export default ToolsPanel;
