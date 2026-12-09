import React, { useEffect, useId, useRef, useState } from 'react';
import { Filter, X } from 'lucide-react';
import { ALL_LOCATIONS, locationNames, homeLocationOf, orderLocations } from '../../utils/locationFilter';
import LocationPicker from './form/LocationPicker';
import useIsPhone from './form/useIsPhone';
import { lockPage, unlockPage } from './pageLock';
import './form/FormModal.css';
import './LocationFilter.css';

/**
 * The one location filter every screen uses: the round filter-icon button the
 * Check-In Log introduced, opening a Filters panel with the Location choice
 * inside — "All locations" first, then each branch, the viewer's home location
 * marked. Pair it with useLocationFilter / useLocationsFilter
 * (useLocationFilter.js), which open it on the home location and remember a
 * different pick for the session.
 *
 * `options` is only what to offer — each screen decides that from its own
 * access rules, and the server enforces them. Hidden when there are fewer
 * than two options, since there is nothing to choose between.
 *
 * Single-choice (value: '' = All) by default; `multiple` takes an array
 * (value: [] = All) and shows checkboxes.
 *
 * A screen whose Filters panel already exists (the Check-In Log) puts
 * <LocationField> inside its own panel instead of adding a second button.
 *
 * A screen with more to filter by than location (the Delivery Schedule's
 * order search) passes it as `children` — a node, or a function given
 * `{ close }` so a pick can shut the panel. It renders above the Location
 * field, the button shows even when there's only one location to offer (the
 * extra field still needs a home), `active` lights the button's dot for it,
 * `onClear` runs alongside the location reset, and `wide` gives the panel
 * room for them. `after` (same shape as `children`) renders below the
 * Location field instead — for something that acts on the location picked
 * (the Delivery Schedule's Arrange Driver Columns). Without these props the
 * filter is exactly as before.
 * The single-choice field is the shared LocationPicker (home first, then
 * A–Z, search from 8). Not CustomSelect: CustomSelect portals its menu to
 * <body>, so picking from it inside a panel reads as a click outside and
 * closes the panel mid-choice; LocationPicker's list stays inside the panel.
 * The checkboxes (`multiple`) follow the same order.
 */

const PANEL_WIDTH = 300;
// A panel with extra fields in it (`wide`, sized by .lf-pop--wide).
const WIDE_PANEL_WIDTH = 380;
const EDGE = 16; // the page gutter the panel keeps clear of

/** '' = All (single choice) or [] = All (multiple). */
type FilterValue = string | string[];
/** A node, or a function given `{ close }` so a pick can shut the panel. */
type PanelContent = React.ReactNode | ((api: { close: () => void }) => React.ReactNode);

export type LocationFieldProps = {
  options?: unknown[];
  value?: FilterValue;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- single or multiple, decided by `multiple`
  onChange?: (value: any) => void;
  user?: Parameters<typeof homeLocationOf>[0];
  multiple?: boolean;
  allLabel?: string;
};

export const LocationField = ({
  options = [],
  value,
  onChange,
  user = null,
  multiple = false,
  allLabel = 'All locations'
}: LocationFieldProps) => {
  const id = useId();
  const home: string = homeLocationOf(user);
  const names: string[] = orderLocations(options, home);
  const labelOf = (n: string) => (n === home ? `${n} · Home` : n);

  if (multiple) {
    const picked = Array.isArray(value) ? value : [];
    const toggle = (n: string) => onChange?.(picked.includes(n) ? picked.filter(v => v !== n) : [...picked, n]);
    return (
      <div className="lf-group" role="group" aria-labelledby={`${id}-label`}>
        <span className="lf-group-label" id={`${id}-label`}>Locations</span>
        <div className="lf-checks">
          <label className="lf-check">
            <input type="checkbox" checked={picked.length === 0} onChange={() => onChange?.([])} />
            <span>{allLabel}</span>
          </label>
          {names.map(n => (
            <label key={n} className="lf-check">
              <input type="checkbox" checked={picked.includes(n)} onChange={() => toggle(n)} />
              <span>{labelOf(n)}</span>
            </label>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="lf-group">
      <label className="lf-group-label" htmlFor={id}>Location</label>
      <LocationPicker
        id={id}
        value={typeof value === 'string' ? value : ALL_LOCATIONS}
        onChange={(v) => onChange?.(v)}
        options={names}
        home={home}
        allLabel={allLabel}
        sheetTitle="Location"
      />
    </div>
  );
};

export type LocationFilterProps = LocationFieldProps & {
  className?: string;
  children?: PanelContent;
  after?: PanelContent;
  active?: boolean;
  onClear?: () => void;
  wide?: boolean;
  label?: string;
  /** The footer's main button: "Close" by default, or what you'll get ("Show 76 resources"). */
  doneLabel?: string;
  /** How many filters are on, shown as a badge by the title; none / 0 hides it. */
  activeCount?: number;
  /** On a phone (<640px) open as a bottom sheet over a dimmed page instead of a floating panel. Off by default; only Credit Card Receipts asks for it so far. */
  phoneSheet?: boolean;
};

const LocationFilter = ({
  options = [],
  value,
  onChange,
  user = null,
  multiple = false,
  allLabel = 'All locations',
  className = '',
  children = null,
  after = null,
  active = false,
  onClear,
  wide = false,
  label = 'Filters',
  doneLabel = 'Close',
  activeCount = 0,
  phoneSheet = false
}: LocationFilterProps) => {
  const [open, setOpen] = useState(false);
  const isPhone = useIsPhone();
  const sheet = phoneSheet && isPhone;
  // Where the panel sits, in px from the button's left edge: lined up with
  // the button's right edge, then nudged to stay 16px inside the screen —
  // on a phone the button is often too near one side for either edge to fit.
  const [panelLeft, setPanelLeft] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: Event) => { if (!rootRef.current?.contains(e.target as Node)) setOpen(false); };
    // A field inside the panel that used Escape itself (closing its own
    // results list) marks it handled; only an unhandled Escape shuts the panel.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // A sheet locks the page behind it (pageLock.ts), so a drag or the keyboard can't scroll the screen under it.
  useEffect(() => {
    if (!open || !sheet) return undefined;
    lockPage();
    return unlockPage;
  }, [open, sheet]);

  const names: string[] = locationNames(options);
  const hasExtra = children != null;
  const hasAfter = after != null;
  const showLocation = names.length >= 2;
  if (!showLocation && !hasExtra && !hasAfter) return null;

  const picked: FilterValue = multiple ? (Array.isArray(value) ? value : []) : (typeof value === 'string' ? value : ALL_LOCATIONS);
  const isAll = multiple ? picked.length === 0 : !picked;
  const summary = isAll ? allLabel : (Array.isArray(picked) ? picked.join(', ') : picked);
  const lit = (showLocation && !isAll) || active;
  const buttonLabel = showLocation ? `${label}, location: ${summary}` : label;
  const close = () => setOpen(false);

  const toggleOpen = () => {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!open && rect) {
      const width = Math.min(wide ? WIDE_PANEL_WIDTH : PANEL_WIDTH, window.innerWidth - 2 * EDGE);
      const left = Math.max(EDGE, Math.min(rect.right - width, window.innerWidth - width - EDGE));
      setPanelLeft(left - rect.left);
    }
    setOpen(o => !o);
  };

  const body = (
    <>
      {hasExtra && (
        <div className="lf-extra">
          {typeof children === 'function' ? children({ close }) : children}
        </div>
      )}
      {showLocation && (
        <LocationField
          options={names}
          value={picked}
          onChange={onChange}
          user={user}
          multiple={multiple}
          allLabel={allLabel}
        />
      )}
      {hasAfter && (
        <div className="lf-after">
          {typeof after === 'function' ? after({ close }) : after}
        </div>
      )}
    </>
  );

  return (
    <div className={`lf ${className}`} ref={rootRef}>
      <button
        type="button"
        className={`lf-btn${lit ? ' is-active' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={showLocation ? `${label} — location: ${summary}` : label}
        aria-label={buttonLabel}
        onClick={toggleOpen}
      >
        <Filter size={14} aria-hidden="true" />
        {lit && <span className="lf-dot" aria-hidden="true" />}
      </button>

      {open && sheet && <div className="lf-scrim" onClick={close} aria-hidden="true" />}
      {open && (
        <div className={`lf-pop fm-tokens${wide ? ' lf-pop--wide' : ''}${sheet ? ' lf-pop--sheet' : ''}`} style={sheet ? undefined : { left: panelLeft }} role="dialog" aria-label={label}>
          {sheet && <span className="lf-handle" aria-hidden="true" />}
          <div className="lf-pop-head">
            <span className="lf-pop-title">{label}</span>
            {activeCount > 0 && <span className="lf-badge" aria-label={`${activeCount} on`}>{activeCount}</span>}
            <button type="button" className="lf-pop-close" onClick={close} aria-label={`Close ${label.toLowerCase()}`}>
              <X size={16} strokeWidth={2.4} />
            </button>
          </div>
          {sheet ? <div className="lf-pop-body">{body}</div> : body}
          <div className="lf-pop-foot">
            <button
              type="button"
              className="lf-clear"
              onClick={() => {
                if (showLocation) onChange?.(multiple ? [] : ALL_LOCATIONS);
                onClear?.();
              }}
            >
              Clear all
            </button>
            <button type="button" className="lf-done" onClick={close}>
              {doneLabel}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default LocationFilter;
