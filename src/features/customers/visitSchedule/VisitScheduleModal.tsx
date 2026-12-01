import { useState } from 'react';
import { clearOverride, saveBranchSetup, useBranchSetup } from '../../../api/visitCadence';
import type { BranchOverride, BranchSetupAnswer } from '../../../api/visitCadence';
import FormModal from '../../../components/shared/form/FormModal';
import { FormField, FormPicker } from '../../../components/shared/form/FormControls';
import LocationPicker from '../../../components/shared/form/LocationPicker';
import { CADENCE_WEEKS, LEVELS, weeksLabel } from '../../../utils/visitCadence';
import type { Weeks } from '../../../utils/visitCadence';
import './VisitScheduleModal.css';

/**
 * Customers ⋯ → Visit schedule (design: claude.ai artifact "Weekly Visit Targets"; needs Set visit schedule). One branch
 * at a time — only the branches the person may manage are offered: how often a customer of each Level is visited, which
 * weekdays reps are reminded (8 AM on the branch's clock), the day managers get last week's summary, and the customers
 * at the branch that have their own override. A branch that sets nothing keeps no visit targets. On FormModal.
 */
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const FULL_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const NOT_TRACKED = 'off';
const weeksOptions = [{ value: NOT_TRACKED, label: 'Not tracked' }, ...CADENCE_WEEKS.map((w) => ({ value: String(w), label: weeksLabel(w) }))];
const summaryOptions = [{ value: NOT_TRACKED, label: 'Off' }, ...FULL_DAYS.map((d, i) => ({ value: String(i), label: `Every ${d}` }))];
const textOf = (o: BranchOverride) => `${o.mode === 'none' ? 'Not tracked' : weeksLabel(o.weeks)}${o.until ? ` until ${o.until}` : ''}`;

type Initial = { rules: Record<string, string>; days: number[]; summary: string };
const initialOf = (data: BranchSetupAnswer): Initial => ({
    rules: Object.fromEntries(LEVELS.map((l) => [String(l), data.rules[String(l)] == null ? NOT_TRACKED : String(data.rules[String(l)])])),
    days: data.reminderDays, summary: data.summaryDay == null ? NOT_TRACKED : String(data.summaryDay)
});

/** The form for one branch's loaded settings. Keyed by the branch, so picking another starts it fresh from that branch. */
function BranchForm({ data, onPickBranch, reload, onClose, onChanged }: {
    data: BranchSetupAnswer; onPickBranch: (location: string) => void; reload: () => void; onClose: () => void; onChanged?: () => void;
}) {
    const [loaded] = useState(() => initialOf(data));
    const [rules, setRules] = useState(loaded.rules);
    const [days, setDays] = useState(loaded.days);
    const [summary, setSummary] = useState(loaded.summary);
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState('');
    const [removing, setRemoving] = useState('');

    const dirty = LEVELS.filter((l) => rules[String(l)] !== loaded.rules[String(l)]).length
        + (days.join() !== loaded.days.join() ? 1 : 0) + (summary !== loaded.summary ? 1 : 0);
    const toggleDay = (d: number) => setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d].sort((a, b) => a - b)));

    const submit = async () => {
        setSaving(true);
        setFormError('');
        const body = {
            rules: Object.fromEntries(LEVELS.map((l) => [String(l), rules[String(l)] === NOT_TRACKED ? null : Number(rules[String(l)]) as Weeks])),
            reminderDays: days, summaryDay: summary === NOT_TRACKED ? null : Number(summary)
        };
        const r = await saveBranchSetup(data.location, body);
        setSaving(false);
        if (!r.ok) { setFormError(r.message); return; }
        onChanged?.();
        onClose();
    };

    const remove = async (o: BranchOverride) => {
        setRemoving(o.customerId);
        const r = await clearOverride(o.customerId);
        setRemoving('');
        if (!r.ok) { setFormError(r.message); return; }
        reload();
        onChanged?.();
    };

    return (
        <FormModal
            title="Visit schedule"
            size="m"
            submitLabel="Save"
            saving={saving}
            submitDisabled={dirty === 0}
            dirtyCount={dirty}
            onClose={onClose}
            onSubmit={() => { void submit(); }}
        >
            {formError ? <p role="alert" className="vsm-error">{formError}</p> : null}
            <FormField id="vsm-branch" label="Branch">
                <LocationPicker id="vsm-branch" value={data.location} options={data.branches} onChange={onPickBranch} sheetTitle="Branch" />
            </FormField>
            <FormField id="vsm-level-1" label="How often each customer is visited">
                <div className="vsm-levels">
                    {LEVELS.map((l) => (
                        <div className="vsm-level" key={l}>
                            <span className="vsm-level-name">Level {l}</span>
                            <FormPicker id={`vsm-level-${l}`} value={rules[String(l)] ?? NOT_TRACKED} onChange={(v) => setRules((cur) => ({ ...cur, [String(l)]: String(v) }))}
                                options={weeksOptions} keepInForm sheetTitle={`Level ${l}`} />
                        </div>
                    ))}
                </div>
            </FormField>
            {!data.started && <p className="vsm-note">Nothing is tracked at {data.location} until you save. A customer with no visit on record gets its first due day spread over its first rhythm, so the first week is not one long list.</p>}

            <FormField id="vsm-days" label="Remind reps on these days">
                <div className="vsm-days" role="group" aria-label="Reminder days">
                    {DAYS.map((d, i) => (
                        <button key={d} type="button" className="vsm-day" aria-pressed={days.includes(i)} aria-label={FULL_DAYS[i]} onClick={() => toggleDay(i)}>{d}</button>
                    ))}
                </div>
                <span className="vsm-note">8:00 AM on the branch’s clock. The first day sends the week’s list, later days only what is left and not on the calendar. None picked means no reminders.</span>
            </FormField>

            <FormField id="vsm-summary" label="Send managers last week’s summary">
                <FormPicker id="vsm-summary" value={summary} onChange={(v) => setSummary(String(v))} options={summaryOptions} keepInForm sheetTitle="Summary day" />
            </FormField>

            <FormField id="vsm-overrides" label={`Customers with their own schedule (${data.overrides.length})`}>
                {data.overrides.length === 0 ? <span className="vsm-note">None. Set one from a customer’s profile, in Details.</span> : (
                    <ul className="vsm-overrides">
                        {data.overrides.map((o) => (
                            <li key={o.customerId}>
                                <span><b>{o.company || o.contactName}</b><small>{textOf(o)} · {o.reason}{o.setBy ? ` · ${o.setBy}` : ''}</small></span>
                                <button type="button" className="vsm-link" disabled={removing === o.customerId} onClick={() => { void remove(o); }}>{removing === o.customerId ? 'Removing…' : 'Remove'}</button>
                            </li>
                        ))}
                    </ul>
                )}
            </FormField>
        </FormModal>
    );
}

export default function VisitScheduleModal({ onClose, onChanged }: { onClose: () => void; onChanged?: () => void }) {
    const [location, setLocation] = useState('');
    const { data, loading, error, reload } = useBranchSetup(location);
    if (!data) {
        return (
            <FormModal title="Visit schedule" size="m" hideSubmit onClose={onClose}>
                {error ? <p role="alert" className="vsm-error">{error} <button type="button" className="vsm-link" onClick={reload}>Try again</button></p> : null}
                {loading ? <p className="vsm-note">Loading…</p> : null}
            </FormModal>
        );
    }
    return <BranchForm key={data.location} data={data} onPickBranch={setLocation} reload={reload} onClose={onClose} onChanged={onChanged} />;
}
