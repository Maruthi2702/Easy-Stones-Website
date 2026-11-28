import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';
import type { RowMenuItem } from '../../../components/shared/RowMenu';
import { lockPage, unlockPage } from '../../../components/shared/pageLock';

/**
 * A phone's bottom sheet of actions: a header (what it's about), then one 48px row per action, Cancel under them. The page
 * is locked behind it; a tap on the dimmed page, Esc or Cancel closes it. Rows with `divider` get a line above.
 */
export default function ActionSheet({ title, header, items, onClose }: { title: string; header?: ReactNode; items: RowMenuItem[]; onClose: () => void }) {
    useEffect(() => {
        lockPage();
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        document.addEventListener('keydown', onKey);
        return () => { document.removeEventListener('keydown', onKey); unlockPage(); };
    }, [onClose]);

    return createPortal(
        <div className="tf-sheet-wrap">
            <div className="tf-sheet-scrim" onClick={onClose} aria-hidden="true" />
            <div className="tf-sheet" role="dialog" aria-modal="true" aria-label={title}>
                <span className="tf-sheet-grab" aria-hidden="true" />
                {header && <div className="tf-sheet-head">{header}</div>}
                {items.map((item) => (
                    <button
                        key={item.key}
                        type="button"
                        className={`tf-sheet-row${item.danger ? ' is-danger' : ''}${item.divider ? ' has-line' : ''}`}
                        onClick={() => { onClose(); item.onClick(); }}
                    >
                        {item.icon && <item.icon size={18} />}
                        {item.label}
                    </button>
                ))}
                <button type="button" className="tf-sheet-cancel" onClick={onClose}>Cancel</button>
            </div>
        </div>,
        document.body
    );
}
