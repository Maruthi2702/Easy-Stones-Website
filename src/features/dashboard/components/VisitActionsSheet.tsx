import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import '../../../components/shared/form/FormModal.css';
import { lockPage, unlockPage } from '../../../components/shared/pageLock';
import { trapTab } from '../../../components/shared/form/formFocus';
import type { RowMenuItem } from '../../../components/shared/RowMenu';

/**
 * The opened visit's ⋯ on a phone: a bottom sheet with the same items the computer's menu shows (Add comment, Delete visit) —
 * option 1 of the claude.ai artifact "Dashboard Visits — where comments live" (JDHYtAaYdycP77k5SRQTmr). The form template's sheet
 * (.fm-sheet, 48px .fm-opt rows), like the Calendar's stop sheet (PlannerActionsSheet). A pick closes it first.
 */
export default function VisitActionsSheet({ title, subtitle, items, onClose }: {
  title: string; subtitle?: string; items: RowMenuItem[]; onClose: () => void;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    lockPage();
    dialogRef.current?.focus({ preventScroll: true });
    return () => {
      unlockPage();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div className="fm-tokens dfx-actions-overlay">
      <div className="fm-sheet-backdrop" onClick={onClose} aria-hidden="true" />
      <div
        ref={dialogRef} className="fm-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} data-fm-layer=""
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
          else if (e.key === 'Tab') trapTab(e, dialogRef.current?.parentElement);
        }}
      >
        <div className="fm-sheet-head dfx-actions-head">
          <div className="dfx-actions-title">
            {subtitle && <p>{subtitle}</p>}
            <h2 id={titleId} className="fm-sheet-title">{title}</h2>
          </div>
          <button type="button" className="fm-close" aria-label="Close" title="Close (Esc)" onClick={onClose}><X size={18} strokeWidth={2.4} aria-hidden="true" /></button>
        </div>
        <div className="fm-sheet-body dfx-actions-list">
          {items.map((it) => {
            const Icon = it.icon;
            return (
              <div key={it.key}>
                {it.divider && <div className="dfx-actions-sep" role="separator" />}
                <button type="button" className={`fm-opt${it.danger ? ' dfx-actions-danger' : ''}`} onClick={() => { onClose(); it.onClick(); }}>
                  {Icon && <Icon size={18} />} {it.label}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>,
    document.body,
  );
}
