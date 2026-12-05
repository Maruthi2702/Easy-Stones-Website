import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Sparkles, X } from 'lucide-react';
import { QUICK_CHIPS } from '../dueVisits';
import type { QuickChip } from '../dueVisits';
import './QuickChips.css';

/**
 * The one-tap questions along the top of the map: who is due this week, who is overdue, who has no
 * visit planned, who was never visited — each narrows the pins like a filter and says how many it leaves —
 * and "Plan my day", which picks a day's worth of due customers near you and hands them to Plan day.
 * The due chips only exist when the Visit schedule has something to say about these customers.
 *
 * On a phone (the planner's own 720px line, where the panels turn into bottom sheets) the row would cover the map,
 * so everything sits behind one round icon at the top right: its badge says how many are due, tapping it opens
 * a card with Plan my day and the chips as a list, and a chip that is on shows as a pill beside the icon that clears it.
 */
export type QuickChipsProps = {
    chip: QuickChip | null;
    onChip: (chip: QuickChip | null) => void;
    counts: Record<QuickChip, number>;
    /** The Visit schedule answered for these customers: without it only "Never visited" makes sense. */
    dueAvailable: boolean;
    onPlanMyDay: () => void;
    /** What the last "Plan my day" did (or why it did nothing); empty when there is nothing to say. */
    note: string;
    onDismissNote: () => void;
    /** A panel holds the right-hand column: stop short of it. */
    shifted: boolean;
};

const PHONE_QUERY = '(max-width: 720px)';
const subscribe = (onChange: () => void): (() => void) => {
    if (typeof window === 'undefined' || !window.matchMedia) return () => {};
    const mq = window.matchMedia(PHONE_QUERY);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
};
const snapshot = () => (typeof window !== 'undefined' && !!window.matchMedia?.(PHONE_QUERY).matches);
const usePlannerPhone = () => useSyncExternalStore(subscribe, snapshot, () => false);

const Note = ({ note, onDismissNote }: Pick<QuickChipsProps, 'note' | 'onDismissNote'>) => (
    note ? (
        <p className="rpv2-chips-note" role="status">
            <span>{note}</span>
            <button type="button" onClick={onDismissNote} aria-label="Dismiss"><X size={12} /></button>
        </p>
    ) : null
);

const QuickChips = ({ chip, onChip, counts, dueAvailable, onPlanMyDay, note, onDismissNote, shifted }: QuickChipsProps) => {
    const phone = usePlannerPhone();
    const [open, setOpen] = useState(false);
    const box = useRef<HTMLDivElement>(null);
    const chips = QUICK_CHIPS.filter(c => dueAvailable || c.key === 'never');

    // The card closes on a tap anywhere else, on Escape, and when the screen stops being a phone.
    useEffect(() => {
        if (!open) return undefined;
        const away = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
        const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
        document.addEventListener('pointerdown', away);
        document.addEventListener('keydown', esc);
        return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
    }, [open]);
    useEffect(() => { if (!phone) setOpen(false); }, [phone]);

    if (phone) {
        const active = chip ? QUICK_CHIPS.find(c => c.key === chip) : null;
        const due = dueAvailable ? counts.due : counts.never;
        return (
            <div className="rpv2-chips rpv2-chips--phone" ref={box} role="group" aria-label="Quick filters">
                <div className="rpv2-chips-icon-row">
                    {active && (
                        <button type="button" className="rpv2-chip is-pill" onClick={() => onChip(null)} aria-label={`${active.label}, ${counts[active.key]}. Clear`}>
                            {active.label}<span className="rpv2-chip-count">{counts[active.key]}</span><X size={12} aria-hidden="true" />
                        </button>
                    )}
                    <button
                        type="button"
                        className={`rpv2-chips-icon ${active ? 'has-chip' : ''}`}
                        onClick={() => setOpen(v => !v)}
                        aria-expanded={open}
                        aria-haspopup="true"
                        aria-label={`Due visits, ${due} ${dueAvailable ? 'due this week' : 'never visited'}`}
                    >
                        <Sparkles size={20} aria-hidden="true" />
                        {active ? <span className="rpv2-chips-dot" aria-hidden="true" /> : due > 0 && <span className="rpv2-chips-badge" aria-hidden="true">{due}</span>}
                    </button>
                </div>
                {open && (
                    <div className="rpv2-chips-card">
                        <button type="button" className="rpv2-chip rpv2-chip-plan rpv2-chips-card-plan" onClick={() => { setOpen(false); onPlanMyDay(); }}>
                            <Sparkles size={15} aria-hidden="true" /> Plan my day
                        </button>
                        {chips.map(c => (
                            <button
                                key={c.key}
                                type="button"
                                className={`rpv2-chips-item ${chip === c.key ? 'is-on' : ''}`}
                                aria-pressed={chip === c.key}
                                onClick={() => { onChip(chip === c.key ? null : c.key); setOpen(false); }}
                            >
                                <span>{c.label}</span><b>{counts[c.key]}</b>
                            </button>
                        ))}
                    </div>
                )}
                <Note note={note} onDismissNote={onDismissNote} />
            </div>
        );
    }

    return (
        <div className={`rpv2-chips ${shifted ? 'is-shifted' : ''}`} role="group" aria-label="Quick filters">
            <div className="rpv2-chips-row">
                <button type="button" className="rpv2-chip rpv2-chip-plan" onClick={onPlanMyDay} title="Pick a day's worth of due customers near you">
                    <Sparkles size={13} aria-hidden="true" /> Plan my day
                </button>
                {chips.map(c => (
                    <button
                        key={c.key}
                        type="button"
                        className={`rpv2-chip ${chip === c.key ? 'is-on' : ''}`}
                        aria-pressed={chip === c.key}
                        onClick={() => onChip(chip === c.key ? null : c.key)}
                    >
                        {c.label}<span className="rpv2-chip-count">{counts[c.key]}</span>
                    </button>
                ))}
            </div>
            <Note note={note} onDismissNote={onDismissNote} />
        </div>
    );
};

export default QuickChips;
