import { useEffect, useRef, useState } from 'react';
import { MoreHorizontal, Target, Upload } from 'lucide-react';

/**
 * The ⋯ on the Goals card (owner, 2026-12-04): Import sales and Set goals live here instead of two buttons in the
 * way, because they're used now and then and only by people with the Set goals switch (the caller doesn't draw it
 * for anyone else). The same round ⋯ as the Dashboard header's.
 */
export default function GoalsMenu({ onImport, onSet }: { onImport: () => void; onSet: () => void }) {
    const [open, setOpen] = useState(false);
    const box = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        if (!open) return;
        const away = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
        const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
        document.addEventListener('pointerdown', away);
        document.addEventListener('keydown', esc);
        return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
    }, [open]);

    const pick = (run: () => void) => () => { setOpen(false); run(); };
    return (
        <div className="gl-menu" ref={box}>
            <button type="button" className="gl-menu-btn" aria-label="More" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
                <MoreHorizontal size={18} aria-hidden="true" />
            </button>
            {open && (
                <div className="gl-menu-list" role="menu">
                    <button type="button" role="menuitem" onClick={pick(onImport)}><Upload size={16} aria-hidden="true" /> Import sales</button>
                    <button type="button" role="menuitem" onClick={pick(onSet)}><Target size={16} aria-hidden="true" /> Set goals</button>
                </div>
            )}
        </div>
    );
}
