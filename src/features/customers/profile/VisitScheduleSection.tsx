import { useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { clearOverride, saveOverride, useCustomerSchedule } from '../../../api/visitCadence';
import type { CustomerSchedule } from '../../../api/visitCadence';
import FormModal from '../../../components/shared/form/FormModal';
import { FormField, FormPicker, SegmentedToggle } from '../../../components/shared/form/FormControls';
import { DatePicker } from '../../../components/shared/calendar/Calendar';
import { todayISO } from '../../../components/shared/calendar/calendarDates';
import { CADENCE_WEEKS, MAX_REASON, MIN_REASON, weeksLabel } from '../../../utils/visitCadence';
import type { Weeks } from '../../../utils/visitCadence';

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

export default function VisitScheduleSection({ customerId }: { customerId: string }) {
    const { data, setData } = useCustomerSchedule(customerId);
    const [editing, setEditing] = useState(false);
    // No answer (no access, or the server could not be reached): the Details tab simply has no such card.
    if (!data || typeof data.level !== 'number') return null;
    const s = data;
    const why = s.override ? `Override: ${s.override.reason}${s.override.until ? ` (until ${dayText(s.override.until)})` : ''}`
        : s.source === 'level' ? `Level ${s.level} rule at ${s.location}`
        : s.branchStarted ? `No rule for Level ${s.level} at ${s.location}` : `${s.location} has no visit schedule yet`;
    return (
        <section className="cl-sec" aria-label="Visit schedule">
            <h4><CalendarClock size={15} aria-hidden="true" />Visit schedule</h4>
            <dl className="cl-kv">
                <dt>Visit every</dt>
                <dd>
                    <b>{s.tracked ? weeksLabel(s.weeks) : 'Not tracked'}</b>
                    {s.override && <span className="cl-dt-badge" style={{ marginLeft: 8 }}>Override</span>}
                    <div className="cl-muted" style={{ fontSize: 12.5 }}>{s.tracked ? why : 'Inactive and closed-out customers are not on a visit list'}</div>
                </dd>
                <dt>Last visit</dt><dd>{s.lastVisit ? dayText(s.lastVisit) : 'None on record'}<span className="cl-muted" style={{ fontSize: 12.5 }}> · in person only</span></dd>
                {s.nextDue && s.tracked && (<><dt>Next due</dt><dd>{dayText(s.nextDue)}</dd></>)}
            </dl>
            {s.canChange && s.tracked && (
                <div style={{ marginTop: 10 }}>
                    <button type="button" className="cl-btn sm" onClick={() => setEditing(true)}>{s.override ? 'Edit override' : 'Override'}</button>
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
