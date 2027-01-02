import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import '../form/FormModal.css';
import { lockPage, unlockPage } from '../pageLock';
import { trapTab } from '../form/formFocus';
import Composer, { type ComposerProps } from './Composer';

/**
 * Writing a comment on a phone: a bottom sheet "Comment on <customer>" holding the add box (option 1 of the claude.ai artifact
 * "Dashboard Visits — where comments live", https://claude.ai/artifact/JDHYtAaYdycP77k5SRQTmr, owner 2026-12-29).
 *
 * Built to CLAUDE.md's phone rules: pinned to the screen and never placed from visualViewport — it is tall, with the box at its
 * top, so the keyboard covers only its empty lower part, as iOS's own compose sheets do; a scrim covers everything behind; a drag
 * anywhere but a text box that can scroll moves nothing; the page is locked; the box is focused without scrolling and the sheet
 * doesn't slide in (iOS would draw the caret where the box was when it got focus). The form template's sheet look (.fm-sheet).
 * A tap outside closes it only while nothing is typed; Cancel and Esc always do.
 */
type Props = Omit<ComposerProps, 'autoFocus' | 'focusStill' | 'onDirtyChange' | 'onCancel'> & {
  title: string;
  onClose: () => void;
};

export default function CommentSheet({ title, onClose, ...composer }: Props) {
  const titleId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [dirty, setDirty] = useState(false);
  // Where focus was when the sheet was asked for (read at render: by the time effects run the box already has it).
  const [previous] = useState(() => (typeof document === 'undefined' ? null : document.activeElement as HTMLElement | null));

  useEffect(() => {
    lockPage();
    return () => {
      unlockPage();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [previous]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return undefined;
    let lastY = 0;
    const onStart = (e: TouchEvent) => { lastY = e.touches[0]?.clientY ?? 0; };
    const onMove = (e: TouchEvent) => {
      const y = e.touches[0]?.clientY ?? lastY;
      const dy = y - lastY;
      lastY = y;
      const box = (e.target as Element | null)?.closest?.('textarea') as HTMLElement | null;
      if (box && box.scrollHeight > box.clientHeight + 1) {
        const atTop = box.scrollTop <= 0;
        const atEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 1;
        if (!((dy > 0 && atTop) || (dy < 0 && atEnd))) return;
      }
      if (e.cancelable) e.preventDefault();
    };
    wrap.addEventListener('touchstart', onStart, { passive: true });
    wrap.addEventListener('touchmove', onMove, { passive: false });
    return () => {
      wrap.removeEventListener('touchstart', onStart);
      wrap.removeEventListener('touchmove', onMove);
    };
  }, []);

  return createPortal(
    <div ref={wrapRef} className="fm-tokens vc-sheet-overlay">
      <div className="fm-sheet-backdrop vc-sheet-backdrop" aria-hidden="true" onClick={() => { if (!dirty) onClose(); }} />
      <div
        ref={dialogRef} className="fm-sheet vc-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} data-fm-layer=""
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
          else if (e.key === 'Tab') trapTab(e, dialogRef.current?.parentElement);
        }}
      >
        <div className="fm-sheet-head">
          <h2 id={titleId} className="fm-sheet-title vc-sheet-title">Comment on {title}</h2>
        </div>
        <div className="vc vc-sheet-body">
          <Composer {...composer} onCancel={onClose} autoFocus focusStill onDirtyChange={setDirty} />
        </div>
      </div>
    </div>,
    document.body,
  );
}
