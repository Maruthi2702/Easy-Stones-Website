import { useEffect, useRef, useState } from 'react';
import { SNAP_HEIGHT, SNAP_ORDER, liveHeight, snapAfterDrag } from '../sheetSnap';
import type { SheetSnap } from '../sheetSnap';
import './SheetHandle.css';

/**
 * The grip at the top of a panel on a phone, where the panel is a bottom sheet
 * (the CSS only draws it under 720px; above that it renders nothing visible).
 * Drag it to move the sheet between peek / half / full, drag it off the bottom to
 * close; tap it, or press Enter, to step up through the heights.
 *
 * It sizes its parent panel directly while a finger is on it (no re-render per
 * move) and records the resting height in `data-snap`. The height is a share of
 * the screen's own height, never taken from `visualViewport`: iOS reports that
 * late while the keyboard slides, and a sheet that follows it jumps.
 *
 * `collapse` drops the sheet to peek while it is true — the Plan day panel does
 * this while a Radius or Lasso is armed, so the map is there to draw on.
 */
export type SheetHandleProps = { onClose: () => void; collapse?: boolean; startAt?: SheetSnap };

const TAP_SLOP_PX = 6;

const SheetHandle = ({ onClose, collapse = false, startAt = 'half' }: SheetHandleProps) => {
    const ref = useRef<HTMLDivElement>(null);
    const [snap, setSnap] = useState<SheetSnap>(startAt);
    const shown: SheetSnap = collapse ? 'peek' : snap;
    const drag = useRef<{ y: number; t: number; lastY: number; lastT: number; speed: number } | null>(null);

    const panel = () => ref.current?.closest<HTMLElement>('.rpv2-panel') || null;

    // The panel's height follows `shown` whenever a finger is not on it.
    useEffect(() => {
        const el = panel();
        if (!el) return;
        el.style.setProperty('--sheet-h', `${SNAP_HEIGHT[shown] * 100}vh`);
        el.dataset.snap = shown;
    }, [shown]);

    const onPointerDown = (e: React.PointerEvent) => {
        const el = panel();
        if (!el) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        drag.current = { y: e.clientY, t: e.timeStamp, lastY: e.clientY, lastT: e.timeStamp, speed: 0 };
        el.dataset.dragging = 'true';
    };

    const onPointerMove = (e: React.PointerEvent) => {
        const d = drag.current;
        const el = panel();
        if (!d || !el) return;
        const dt = e.timeStamp - d.lastT;
        if (dt > 0) d.speed = (e.clientY - d.lastY) / dt;
        d.lastY = e.clientY;
        d.lastT = e.timeStamp;
        el.style.setProperty('--sheet-h', `${liveHeight(shown, e.clientY - d.y, window.innerHeight) * 100}vh`);
    };

    const onPointerUp = (e: React.PointerEvent) => {
        const d = drag.current;
        const el = panel();
        drag.current = null;
        if (el) delete el.dataset.dragging;
        if (!d || !el) return;
        const moved = e.clientY - d.y;
        if (Math.abs(moved) < TAP_SLOP_PX) { stepUp(); return; }
        const next = snapAfterDrag(shown, moved, d.speed, window.innerHeight);
        if (next === 'close') { onClose(); return; }
        el.style.setProperty('--sheet-h', `${SNAP_HEIGHT[next] * 100}vh`);
        setSnap(next);
    };

    // A tap steps peek → half → full, and from full back to half.
    const stepUp = () => {
        const at = SNAP_ORDER.indexOf(shown);
        setSnap(at >= SNAP_ORDER.length - 1 ? 'half' : SNAP_ORDER[at + 1]);
    };

    return (
        <div
            ref={ref}
            className="rpv2-sheet-handle"
            role="button"
            tabIndex={0}
            aria-label="Drag to resize this panel, or press Enter to make it taller"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); stepUp(); } }}
        >
            <span className="rpv2-sheet-grip" />
        </div>
    );
};

export default SheetHandle;
