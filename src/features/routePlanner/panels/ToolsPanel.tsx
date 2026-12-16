import { useState } from 'react';
import { Target, Circle, Lasso, X, Navigation, Wand2, Eye, EyeOff, Sparkles } from 'lucide-react';
import AreaScheduleSection from './AreaScheduleSection';
import AreaLeads from './AreaLeads';
import StopRows from './StopRows';
import SheetHandle from './SheetHandle';
import type { SheetSnap } from '../sheetSnap';
import { startRouteLegs } from '../startRoute';
import { freshPosition } from '../../../utils/geolocationAccess';
import type { AreaLeadsProps } from './AreaLeads';
import type { DayScheduleProps } from './AreaScheduleSection';
import type { DrawMode, MapPin, RecencyColors, ReturnPanel } from '../types';
import './ToolsPanel.css';

/**
 * The "Plan day" panel — the same fixed right column every other rpv2-panel
 * uses, opened from the rail's Plan day icon. One way a day gets built, in
 * three steps:
 *
 *   1 Pick   draw a Radius or Lasso anywhere on the map; whatever falls inside
 *            becomes the selection (replacing the last one), listed below with
 *            the leads inside the same shape. It persists across filter changes
 *            and removing rows, until it's cleared or scheduled.
 *   2 Order  the stops in driving order; move one with ▲ ▼ (or drag with a
 *            mouse), or put them back in the best order.
 *   3 Go     the date and times, put it on the calendar, or open it in Google
 *            Maps. What's already booked that day can be shown on the map.
 *
 * Tools and its inline "Schedule" toggle used to be two things in one panel; the
 * scheduling form is now simply step 3. The steps only gate on having a
 * selection, so a rep can still jump straight to any of them.
 */
export type PlanStep = 'pick' | 'order' | 'go';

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
    /** Drops the whole selection. */
    onClearSelection?: () => void;
    /** Puts the stops back in the best driving order after moving some by hand. */
    onReoptimize?: () => void;
    /** Some stops have been moved by hand, so Re-optimize has something to undo. */
    manuallyOrdered?: boolean;
    /** The Leads tab: found leads inside the drawn shape, and the search that looks only there. */
    leads: AreaLeadsProps;
    /** Calendar entries already on the chosen day, drawn on the map when this is on. */
    bookedCount?: number;
    showBooked?: boolean;
    onToggleBooked?: () => void;
    /** Opens on this step (Plan my day lands on Order; the panel remembers its own step while open). */
    initialStep?: PlanStep;
    /** Where the phone sheet rests when it opens: Plan my day opens it low so the route it drew is the thing you see. */
    sheetStart?: SheetSnap;
    /** "Plan my day": picks a day's worth of due customers near you and puts them here. */
    onPlanMyDay?: () => void;
};

const STEPS: { key: PlanStep; label: string }[] = [
    { key: 'pick', label: 'Pick' },
    { key: 'order', label: 'Order' },
    { key: 'go', label: 'Go' }
];

const ToolsPanel = ({
    onClose,
    mode, onArmRadius, onArmLasso,
    selectedPins, orderById, colors, onRemovePoint, onReorderStop, onSelectPin, onClearSelection, onReoptimize, manuallyOrdered = false,
    can, saving,
    date, onDateChange, startAt, onStartAtChange, stopMinutes, onStopMinutesChange,
    day, summary, onScheduleDay, replaceExisting, onReplaceExistingChange, onClearPlannedDay, saved,
    leads, startsFromYou = false,
    bookedCount = 0, showBooked = false, onToggleBooked, initialStep = 'pick', sheetStart, onPlanMyDay
}: ToolsPanelProps) => {
    const [step, setStep] = useState<PlanStep>(initialStep);
    const [view, setView] = useState<'customers' | 'leads'>('customers');
    const hasStops = selectedPins.length > 0;
    // A step past Pick needs something picked; sitting on one when the selection empties goes back to Pick.
    const shownStep: PlanStep = !hasStops && step !== 'pick' ? 'pick' : step;
    const legs = startRouteLegs(day.map(stop => stop.coordinates), startsFromYou, freshPosition());

    return (
    <div className="rpv2-panel" data-dialog="tools" data-sheet>
        <SheetHandle onClose={onClose} collapse={mode !== null} startAt={sheetStart} />
        <div className="rpv2-panel-head">
            <div className="rpv2-panel-head-top">
                <Target size={16} />
                <span className="rpv2-panel-head-title">Plan day</span>
                <button type="button" className="rpv2-panel-close" onClick={onClose} aria-label="Close">
                    <X size={18} />
                </button>
            </div>
            <div className="rpv2-plan-steps" role="tablist" aria-label="Plan day steps">
                {STEPS.map((s, i) => (
                    <button
                        key={s.key}
                        type="button"
                        role="tab"
                        aria-selected={shownStep === s.key}
                        className={shownStep === s.key ? 'is-on' : ''}
                        disabled={s.key !== 'pick' && !hasStops}
                        onClick={() => setStep(s.key)}
                    >
                        <span className="rpv2-plan-step-num">{i + 1}</span>{s.label}
                    </button>
                ))}
            </div>
        </div>

        {shownStep === 'pick' && (
            <>
                <div className="rpv2-tools-body">
                    <div className="rpv2-tools-mode-row">
                        <button type="button" className={`rpv2-tools-mode-btn ${mode === 'radius' ? 'is-armed' : ''}`} onClick={onArmRadius} aria-pressed={mode === 'radius'}>
                            <Circle size={15} />
                            Radius
                        </button>
                        <button type="button" className={`rpv2-tools-mode-btn ${mode === 'lasso' ? 'is-armed' : ''}`} onClick={onArmLasso} aria-pressed={mode === 'lasso'}>
                            <Lasso size={15} />
                            Lasso
                        </button>
                    </div>
                    <p className="rpv2-tools-hint">
                        {mode === 'radius' && 'Click and drag on the map to draw a circle — everything inside it becomes the selection below.'}
                        {mode === 'lasso' && 'Click and drag to trace an outline — everything inside it becomes the selection below.'}
                        {!mode && 'Choose Radius or Lasso, then draw on the map to select customers and list the leads inside.'}
                    </p>

                    {onPlanMyDay && !hasStops && (
                        <button type="button" className="rpv2-plan-suggest" onClick={onPlanMyDay}>
                            <Sparkles size={14} aria-hidden="true" /> Plan my day for me
                            <span>due customers near you, in driving order</span>
                        </button>
                    )}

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
                    <StopRows selectedPins={selectedPins} orderById={orderById} colors={colors} onRemovePoint={onRemovePoint} onSelectPin={onSelectPin} />
                )}
            </>
        )}

        {shownStep === 'order' && (
            <>
                <div className="rpv2-plan-order-head">
                    <span>{day.length} stop{day.length === 1 ? '' : 's'} · {summary.road ? `${summary.miles} mi by road` : `about ${summary.miles} mi`}</span>
                    {onReoptimize && (
                        <button type="button" className="rpv2-plan-linkbtn" onClick={onReoptimize} disabled={!manuallyOrdered} title="Put the stops back in the best driving order">
                            <Wand2 size={13} /> Re-optimize
                        </button>
                    )}
                </div>
                <StopRows selectedPins={selectedPins} orderById={orderById} colors={colors} onRemovePoint={onRemovePoint} onSelectPin={onSelectPin} onReorderStop={onReorderStop} />
            </>
        )}

        {shownStep === 'go' && (
            <div className="rpv2-plan-go">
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

                {onToggleBooked && (
                    <button type="button" className={`rpv2-plan-booked ${showBooked ? 'is-on' : ''}`} onClick={onToggleBooked} aria-pressed={showBooked} disabled={bookedCount === 0 && !showBooked}>
                        {showBooked ? <EyeOff size={14} /> : <Eye size={14} />}
                        {showBooked ? 'Hide' : 'Show'} what&rsquo;s booked that day on the map
                        <span className="rpv2-plan-booked-count">{bookedCount}</span>
                    </button>
                )}

                <div className="rpv2-plan-start">
                    <span className="rpv2-plan-start-title">Start route</span>
                    <div className="rpv2-plan-start-links">
                        {legs.map(leg => (
                            <a key={leg.url} className="rpv2-plan-start-link" href={leg.url} target="_blank" rel="noopener noreferrer">
                                <Navigation size={14} />
                                Open in Google Maps{legs.length > 1 ? ` · ${leg.label}` : ''}
                            </a>
                        ))}
                    </div>
                    {legs.length > 1 && <p className="rpv2-plan-start-note">Google Maps takes up to 11 points a link, so a long day opens in {legs.length} parts, one after the other.</p>}
                </div>
            </div>
        )}

        <div className="rpv2-panel-actions rpv2-tools-actions">
            {shownStep === 'pick' && (
                <>
                    {hasStops && onClearSelection && (
                        <button type="button" onClick={onClearSelection}>Clear</button>
                    )}
                    <button type="button" className="is-primary" disabled={!hasStops} onClick={() => setStep('order')}>
                        Next: order stops{hasStops ? ` (${selectedPins.length})` : ''}
                    </button>
                </>
            )}
            {shownStep === 'order' && (
                <>
                    <button type="button" onClick={() => setStep('pick')}>Back</button>
                    <button type="button" className="is-primary" onClick={() => setStep('go')}>Next: schedule or go</button>
                </>
            )}
            {shownStep === 'go' && (
                <button type="button" onClick={() => setStep('order')}>Back</button>
            )}
        </div>
    </div>
    );
};

export default ToolsPanel;
