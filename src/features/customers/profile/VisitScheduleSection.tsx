import { useState } from 'react';
import { CalendarClock, CalendarPlus } from 'lucide-react';
import { clearOverride, saveOverride, useCustomerSchedule } from '../../../api/visitCadence';
import type { CustomerSchedule } from '../../../api/visitCadence';
import FormModal from '../../../components/shared/form/FormModal';
import { FormField, FormPicker, SegmentedToggle } from '../../../components/shared/form/FormControls';
import { DatePicker } from '../../../components/shared/calendar/Calendar';
import { todayISO } from '../../../components/shared/calendar/calendarDates';
import { CADENCE_WEEKS, MAX_REASON, MIN_REASON, weeksLabel } from '../../../utils/visitCadence';
import type { Weeks } from '../../../utils/visitCadence';
import { cycleOf } from './visitCycle';

/**
 * Customer profile → Details → "Visit schedule" (design: claude.ai artifact "Weekly Visit Targets"): how often this
 * customer should be visited, why (its Level's rule at its branch, or an override), the last visit and when the next is
 * due. Everyone who can open the profile sees it; the Override button comes only with Set visit schedule at this
 * customer's branch (the server decides: `canChange`, and it refuses the write without it). The override form is a
 * FormModal: Follow the Level / Custom weeks / Not tracked, an optional end day and a required reason.
 */
const dayText = (iso: string) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');

type Mode = 'level' | 'every' | 'none';

function OverrideForm({ customerId, schedule, onSaved, onClose }: { customerId: string; schedule: CustomerSchedule; onSaved: (s: CustomerSchedule) => void; onClose: () => void }) {
    const ov = schedule.override;
    const start: { mode: Mode; weeks: number; until: string; reason: string } = { mode: ov ? ov.mode : 'every', weeks: ov?.weeks ?? 8, until: ov?.until ?? '', reason: ov?.reason ?? '' };
    const [mode, setMode] = useState<Mode>(start.mode);
    const [weeks, setWeeks] = useState<number>(start.weeks);
    const [until, setUntil] = useState(start.until);
    const [reason, setReason] = useState(start.reason);
    const [touched, setTouched] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const follow = mode === 'level';
    const reasonProblem = follow ? '' : reason.trim().length < MIN_REASON ? `Add a reason of at least ${MIN_REASON} characters.` : '';
    const dirty = (mode !== start.mode ? 1 : 0) + (mode !== 'level' && (weeks !== start.weeks || until !== start.until || reason !== start.reason) ? 1 : 0);
    const levelText = schedule.levelWeeks == null ? 'not tracked' : weeksLabel(schedule.levelWeeks).toLowerCase();

    const submit = async () => {
        setTouched(true);
        if (reasonProblem) return;
        setSaving(true);
        setError('');
        const r = follow
            ? (ov ? await clearOverride(customerId) : { ok: true as const, schedule })
            : await saveOverride(customerId, { mode, weeks: mode === 'every' ? (weeks as Weeks) : null, until, reason: reason.trim() });
        setSaving(false);
        if (!r.ok) { setError(r.message); return; }
        onSaved(r.schedule);
        onClose();
    };

    return (
        <FormModal
            title="Visit schedule"
            size="s"
            submitLabel="Save"
            saving={saving}
            submitDisabled={dirty === 0}
            dirtyCount={dirty}
            errors={{ reason: touched ? reasonProblem : '' }}
            showErrors={touched}
            fieldLabels={{ reason: 'Reason' }}
            onClose={onClose}
            onSubmit={() => { void submit(); }}
        >
            {error ? <p role="alert" className="vs-error">{error}</p> : null}
            <FormField id="vs-mode" label="How often">
                <SegmentedToggle<Mode> label="How often" value={mode} onChange={setMode} options={[
                    { value: 'level', label: `Level ${schedule.level}` }, { value: 'every', label: 'Custom' }, { value: 'none', label: 'Not tracked' }
                ]} />
            </FormField>
            {follow ? (
                <p className="vs-note">Follows the {schedule.location} rule for Level {schedule.level}: {levelText}.</p>
            ) : (
                <>
                    {mode === 'every' && (
                        <FormField id="vs-weeks" label="Visit every">
                            <FormPicker<number> id="vs-weeks" value={weeks} onChange={setWeeks} keepInForm sheetTitle="Visit every"
                                options={CADENCE_WEEKS.map((w) => ({ value: w, label: weeksLabel(w) }))} />
                        </FormField>
                    )}
                    <FormField id="vs-until" label="Until (optional)">
                        <DatePicker id="vs-until" value={until} onChange={setUntil} min={todayISO()} clearable sheetTitle="Until" placeholder="No end date" />
                    </FormField>
                    <FormField name="reason" id="vs-reason" label="Reason" required error={touched ? reasonProblem : ''}>
                        <textarea id="vs-reason" className="fm-input" rows={3} maxLength={MAX_REASON} value={reason} disabled={saving}
                            autoCapitalize="sentences" placeholder="Why this customer differs from its Level" onChange={(e) => setReason(e.target.value)} />
                    </FormField>
                </>
            )}
        </FormModal>
    );
}

const shortDay = (iso: string) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '');

export default function VisitScheduleSection({ customerId, onPlanVisit }: { customerId: string; /** Opens the Calendar's add form on this customer (the Visits due panel's Plan visit). */ onPlanVisit?: () => void }) {
    const { data, setData } = useCustomerSchedule(customerId);
    const [editing, setEditing] = useState(false);
    // No answer (no access, or the server could not be reached): the Details tab simply has no such card.
    if (!data || typeof data.level !== 'number') return null;
    const s = data;
    const why = s.override ? `Override: ${s.override.reason}${s.override.until ? ` (until ${dayText(s.override.until)})` : ''}`
        : s.source === 'level' ? `Level ${s.level} rule at ${s.location}`
        : s.branchStarted ? `No rule for Level ${s.level} at ${s.location}` : `${s.location} has no visit schedule yet`;
    const due = s.tracked && s.nextDue;
    const cycle = due ? cycleOf({ lastVisit: s.lastVisit, nextDue: s.nextDue, today: s.today }) : null;
    return (
        <section className="cl-sec cl-dt-visit" aria-label="Visit schedule">
            <h4 className="cl-dt-h">
                <span className="cl-dt-ic"><CalendarClock size={15} aria-hidden="true" /></span>Visit schedule
                {cycle && <span className={`cl-dt-pill ${cycle.tone} cl-dt-push`}>{cycle.pill}</span>}
            </h4>
            <div className="cl-dt-due">
                <span className="cl-dt-l">Next visit due</span>
                <span className="cl-dt-big">{due ? dayText(s.nextDue) : 'None'}</span>
                <span className="cl-dt-s">{cycle ? `${cycle.inText} · ${weeksLabel(s.weeks).toLowerCase()}` : s.tracked ? 'No due day yet' : 'Not on a visit list'}</span>
            </div>
            {cycle && cycle.pct !== null && (
                <div className="cl-dt-cyc" role="img" aria-label={`${cycle.todayText}, from ${shortDay(s.lastVisit)} to ${shortDay(s.nextDue)}`}>
                    <div className="cl-dt-track">
                        <div className={`cl-dt-fill ${cycle.tone}`} style={{ width: `${cycle.pct}%` }} />
                        <div className="cl-dt-today" style={{ left: `${cycle.pct}%` }} />
                    </div>
                    <div className="cl-dt-cyc-l"><span><b>{shortDay(s.lastVisit)}</b> last visit</span><span>{cycle.todayText}</span><span><b>{shortDay(s.nextDue)}</b> due</span></div>
                </div>
            )}
            <div className="cl-dt-cells">
                <div className="cl-dt-cell">
                    <span className="cl-dt-l">Visit every</span>
                    <span className="cl-dt-v">{s.tracked ? weeksLabel(s.weeks) : 'Not tracked'}</span>
                    <span className="cl-dt-s">{s.tracked ? why : 'Inactive and closed-out customers are not on a visit list'}</span>
                </div>
                <div className="cl-dt-cell">
                    <span className="cl-dt-l">Last visit</span>
                    <span className="cl-dt-v">{s.lastVisit ? dayText(s.lastVisit) : 'None on record'}</span>
                    <span className="cl-dt-s">in person only</span>
                </div>
            </div>
            {(onPlanVisit || (s.canChange && s.tracked)) && (
                <div className="cl-dt-actions">
                    {onPlanVisit && <button type="button" className="cl-btn gold sm" onClick={onPlanVisit}><CalendarPlus size={14} aria-hidden="true" />Plan visit</button>}
                    {s.canChange && s.tracked && <button type="button" className="cl-btn sm" onClick={() => setEditing(true)}>{s.override ? 'Edit override' : 'Override'}</button>}
                </div>
            )}
            {s.history.length > 0 && (
                <details className="vs-history">
                    <summary>History</summary>
                    <ul>{s.history.map((h, i) => <li key={i}><b>{h.by || 'Someone'}</b> · {h.summary} <span className="cl-muted">{new Date(h.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span></li>)}</ul>
                </details>
            )}
            {editing && <OverrideForm customerId={customerId} schedule={s} onSaved={setData} onClose={() => setEditing(false)} />}
        </section>
    );
}
