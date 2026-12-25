import React, { useRef, useState } from 'react';
import { X } from 'lucide-react';
import useIsPhone from '../../../components/shared/form/useIsPhone';
import { useDismiss } from '../../customers/list/uiHelpers';

export type HeaderMenuProps = {
    /** The icon in the header button. */
    icon: React.ReactNode;
    /** Spoken name of the button and the title of the panel / sheet. */
    label: string;
    /** A count shown on the button (filters on); 0 hides it. */
    badge?: number;
    /** Whether the button looks "on" (gold), like a set filter on Customers. */
    active?: boolean;
    /** 'menu' for a list of actions, 'dialog' for a panel of controls. */
    kind: 'menu' | 'dialog';
    /** Width of the desktop / tablet panel. */
    width?: number;
    /** A line beside the title (e.g. "7 of 25"). */
    meta?: React.ReactNode;
    /** Buttons pinned under the panel / sheet. */
    footer?: (close: () => void) => React.ReactNode;
    /** The contents; given close() so an item can shut the menu. */
    children: (close: () => void) => React.ReactNode;
};

/**
 * A header icon (filters, ⋯) that opens the same contents three ways:
 * desktop and tablet, a panel anchored under the icon (right-aligned, sized to the
 * screen, scrolling inside); phone (<640px), the Customers tab's own bottom sheet
 * (cl-sheet: full width, handle, title, safe-area footer) over a scrim.
 */
export default function HeaderMenu({ icon, label, badge = 0, active = false, kind, width = 320, meta, footer, children }: HeaderMenuProps) {
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);
    const isPhone = useIsPhone();
    useDismiss(open && !isPhone, setOpen, ref);
    const close = () => setOpen(false);
    return (
        <div className="cl-rowmenu" ref={ref}>
            <button type="button" className={`cl-ib box users-hm-btn${active ? ' set' : ''}`}
                aria-label={badge ? `${label}, ${badge} on` : label} aria-haspopup={kind} aria-expanded={open}
                onClick={() => setOpen((o) => !o)}>
                {icon}
                {badge > 0 && <span className="users-hm-n">{badge}</span>}
            </button>
            {open && !isPhone && (
                <div className={`cl-pop right users-hm-pop users-hm-${kind}`} role={kind} aria-label={label} style={{ width }}
                    onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
                    {kind === 'dialog' && (
                        <div className="users-hm-head">
                            <b>{label}</b>
                            {meta && <span className="cl-muted">{meta}</span>}
                            <button type="button" className="cl-ib" aria-label={`Close ${label.toLowerCase()}`} onClick={close}><X size={16} /></button>
                        </div>
                    )}
                    <div className="users-hm-body">{children(close)}</div>
                    {footer && <div className="users-hm-foot">{footer(close)}</div>}
                </div>
            )}
            {open && isPhone && (
                <>
                    <div className="cl-scrim" onClick={close} aria-hidden="true" />
                    <section className={`cl-sheet cl users-hm-sheet users-hm-${kind}`} role="dialog" aria-modal="true" aria-label={label}>
                        <div className="cl-sheet-handle" aria-hidden="true" />
                        <div className="cl-sheet-hd">
                            <h3>{label}</h3>
                            {meta && <span className="cl-muted users-hm-meta">{meta}</span>}
                            <button type="button" className="cl-ib" aria-label={`Close ${label.toLowerCase()}`} onClick={close}><X size={20} /></button>
                        </div>
                        <div className="cl-sheet-bd" role={kind === 'menu' ? 'menu' : undefined}>{children(close)}</div>
                        {footer ? <div className="cl-sheet-ft">{footer(close)}</div> : <div className="users-hm-safe" />}
                    </section>
                </>
            )}
        </div>
    );
}
