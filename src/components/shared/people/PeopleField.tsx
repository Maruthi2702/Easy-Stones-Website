import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import useIsPhone from '../form/useIsPhone';
import { FormSheet } from '../form/FormControls';
import { clipParentOf, useMenuPlacement } from '../form/formFocus';
import { groupRepOptions } from '../../../utils/salesReps';
import { branchesOf, isJustMe, peopleSummary } from '../../../utils/peopleSelection';
import type { PersonOption } from '../../../api/myTeam';
import '../form/FormModal.css';
import './PeopleField.css';

/**
 * The People field in the Sales dashboard's Filters panel (dashboardPeople.ts):
 * a dropdown in the Customer List's Sales rep filter format (owner's call,
 * 2026-11-01) — the field says who is in view ("Me", "My team", a name,
 * "3 people"); its list has a search box, "Me" and "My team", then the reps
 * as checkboxes under a heading for their branch with the viewer marked
 * "(you)" (groupRepOptions). The list stays open while you tick. Same trigger
 * and placement as the panel's Location field (LocationPicker): floating under
 * the field, inside the panel (never portaled), a bottom sheet on phones.
 */
export type PeopleFieldProps = {
    options: PersonOption[];
    value: string[];
    me: string;
    onChange: (people: string[]) => void;
    onToggle: (id: string) => void;
    /** A branch heading's All / None: tick or untick everyone under it. */
    onBranch: (ids: string[], on: boolean) => void;
    /** Other screens (Credit Card Receipts): the field's name, what [] is called, and no "Me" row. */
    label?: string;
    teamLabel?: string;
    hideMe?: boolean;
};

/** Everything a panel needs to show the People field (built once by DashboardPage). */
export type PeopleFilter = PeopleFieldProps & {
    /** Not the default (Me): lights the Filters button's dot. */
    active: boolean;
    /** Clear Filter: back to Me. */
    onReset: () => void;
    /** Who is in view, in words ("Me", "My team", a name…). */
    summary: string;
};

export default function PeopleField({ options, value, me, onChange, onToggle, onBranch, label = 'People', teamLabel = 'My team', hideMe = false }: PeopleFieldProps) {
    const id = useId();
    const isPhone = useIsPhone();
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const wrapRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const searchRef = useRef<HTMLInputElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const pos = useMenuPlacement(open, isPhone, triggerRef, menuRef, clipParentOf);
    const sheet = isPhone || pos.placement === 'sheet';

    // The viewer's own branch first. Headings are only the branches their
    // Visits permission covers (usePeopleOptions), so All / None can only
    // reach people they may see.
    const myBranch = options.find((o) => o.value === me)?.location || '';
    const groups = useMemo(() => groupRepOptions(options, { you: me, query, first: myBranch }), [options, me, query, myBranch]);
    const branchCount = useMemo(() => groupRepOptions(options).length, [options]);
    const team = value.length === 0;
    const justMe = isJustMe(value, me);
    const typed = query.trim();
    const summary0 = peopleSummary(value, me, (pid) => options.find((o) => o.value === pid)?.label, branchesOf(options));
    const summary = summary0 === 'My team' ? teamLabel : summary0;

    const close = (refocus = true) => {
        setOpen(false);
        setQuery('');
        if (refocus) triggerRef.current?.focus({ preventScroll: true });
    };

    useEffect(() => {
        if (!open || sheet) return undefined;
        searchRef.current?.focus({ preventScroll: true });
        const onDown = (e: MouseEvent) => { if (!wrapRef.current?.contains(e.target as Node)) close(false); };
        document.addEventListener('mousedown', onDown);
        return () => document.removeEventListener('mousedown', onDown);
    }, [open, sheet]);

    // `only` adds an "Only" button beside the row: pick just this one, in one
    // tap, instead of unticking everyone else (it sits next to the checkbox,
    // never inside it — a button can't hold a button).
    const row = (key: string, on: boolean, label: ReactNode, onClick: () => void, only?: { name: string; pick: () => void }) => (
        <div key={key} className="dp-row">
            <button type="button" role="checkbox" aria-checked={on} className="fm-opt dp-opt" onClick={onClick}>
                <span className="fm-check"><Check size={12} strokeWidth={3.2} aria-hidden="true" /></span>
                <span className="fm-opt-label">{label}</span>
            </button>
            {only && (
                <button type="button" className="dp-link dp-only" aria-label={`Only ${only.name}`} onClick={only.pick}>Only</button>
            )}
        </div>
    );

    const body = (
        <>
            <div className="fm-search">
                <Search size={16} aria-hidden="true" />
                <input
                    ref={searchRef}
                    className="fm-search-input no-capitalize"
                    type="text"
                    value={query}
                    placeholder="Search people"
                    aria-label="Search people"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    onChange={(e) => setQuery(e.target.value)}
                />
                {query && (
                    <button
                        type="button"
                        className="fm-search-clear"
                        aria-label="Clear search"
                        onClick={() => { setQuery(''); searchRef.current?.focus({ preventScroll: true }); }}
                    >
                        <X size={14} strokeWidth={2.6} aria-hidden="true" />
                    </button>
                )}
            </div>
            <div className="fm-loc-list" role="group" aria-label="People">
                {!typed && !hideMe && row('me', justMe, 'Me', () => onChange([me]))}
                {!typed && row('team', team, teamLabel, () => onChange([]))}
                {groups.map((g) => (
                    <div key={g.group} className="fm-loc-list" role="group" aria-label={g.group}>
                        {(() => {
                            const ids: string[] = g.options.map((o: PersonOption) => o.value);
                            const ticked = ids.filter((pid) => team || value.includes(pid)).length;
                            return (
                                <div className="dp-group-head">
                                    <div className="fm-opt-group" aria-hidden="true">
                                        {g.group}{!typed && <span className="dp-group-count"> · {ticked} of {ids.length}</span>}
                                    </div>
                                    {!typed && branchCount > 1 && (
                                        <div className="dp-group-actions">
                                            <button type="button" className="dp-link" aria-label={`Tick everyone in ${g.group}`} onClick={() => onBranch(ids, true)}>All</button>
                                            <button type="button" className="dp-link" aria-label={`Untick everyone in ${g.group}`} onClick={() => onBranch(ids, false)}>None</button>
                                            <button type="button" className="dp-link" aria-label={`Only ${g.group}`} onClick={() => onChange(ids)}>Only</button>
                                        </div>
                                    )}
                                </div>
                            );
                        })()}
                        {g.options.map((o: PersonOption & { you?: boolean }) => row(
                            o.value,
                            team || value.includes(o.value),
                            <>{o.label}{o.inactive && <span className="fm-opt-branch"> · inactive</span>}</>,
                            () => onToggle(o.value),
                            options.length > 1 ? { name: o.label, pick: () => onChange([o.value]) } : undefined
                        ))}
                    </div>
                ))}
                {typed && groups.length === 0 && <div className="fm-menu-note">No one matches “{typed}”</div>}
            </div>
        </>
    );

    return (
        <div className="lf-group">
            <label className="lf-group-label" htmlFor={id}>{label}</label>
            <div
                ref={wrapRef}
                className="fm-pop fm-tokens fm-loc dp-people"
                onKeyDown={(e) => {
                    // Handled here: the Filters panel around it stays open.
                    if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); close(); }
                }}
            >
                <button
                    ref={triggerRef}
                    id={id}
                    type="button"
                    className="fm-picker-trigger"
                    aria-haspopup="dialog"
                    aria-expanded={open}
                    onClick={() => (open ? close() : setOpen(true))}
                >
                    <span className="fm-opt-text"><span className="fm-opt-label">{summary}</span></span>
                    <ChevronDown size={18} aria-hidden="true" />
                </button>
                {open && !sheet && (
                    <div ref={menuRef} className="fm-menu" data-placement={pos.placement} style={{ maxHeight: pos.maxHeight }}>{body}</div>
                )}
                {sheet && (
                    <FormSheet open={open} title={label} onClose={() => close()}>
                        {body}
                    </FormSheet>
                )}
            </div>
        </div>
    );
}
