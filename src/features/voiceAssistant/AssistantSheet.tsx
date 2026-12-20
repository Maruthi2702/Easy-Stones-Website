import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Volume2, VolumeX, X } from 'lucide-react';
import useIsPhone, { prefersReducedMotion } from '../../components/shared/form/useIsPhone';
import { FormLayerContext } from '../../components/shared/form/formLayer';
import { lockPage, unlockPage } from '../../components/shared/pageLock';
import '../../components/shared/form/FormModal.css';
import { isSpinning, questionText } from './assistantMachine';
import type { Assistant } from './useAssistant';
import ConversationView from './views/ConversationView';
import type { EditTarget } from './views/ConversationView';
import Logo from './views/Logo';
import { ErrorView, PermissionView } from './views/ProblemViews';
import SavedBar from './views/SavedBar';
import { KeptView } from './views/EasyViews';
import { AddPhotosSheet } from './views/PhotoParts';
import { SearchView, TextEditView, TypedView } from './views/TypeSearchViews';
import './VoiceAssistant.css';

/** How far the handle must be dragged down before letting go closes the sheet (phones). */
const DRAG_CLOSE_PX = 90;

const CAPTION: Record<string, string> = {
  permission: 'Microphone', listening: 'Listening', thinking: 'Thinking', pick: 'Which one?', confirm: 'Check and save', saving: 'Saving',
  search: 'Find a customer', typing: 'Type it', error: 'Easy', saved: 'Saved',
  greeting: 'Hello', menu: 'How can I help?', customers: 'Which customer?', kept: 'No signal'
};
/** The phases the one conversation screen shows (two-way voice); the others (permission, typing, search, problems) keep their own view. */
const CONVERSATION = new Set(['listening', 'ask', 'thinking', 'pick', 'confirm', 'saving', 'greeting', 'menu', 'customers']);

/**
 * The assistant's pop-up: a centred card on a tablet or computer, and on a phone a bottom sheet pinned to the screen
 * (CLAUDE.md, "Phones: pop-ups, sheets and the iPhone keyboard": never sized from visualViewport, the whole screen covered,
 * a drag outside the list moves nothing, the page locked, focus without scrolling, 16px text boxes). Boxes that take the keyboard
 * (typing, search, editing a note) are in a TALL sheet with the box at the top, so the keyboard covers only the bottom.
 *
 * Animations are `transform` / `opacity` only and stop under prefers-reduced-motion (VoiceAssistant.css). After Save the sheet
 * becomes a small bar that leaves the page usable (the visit is already in the list behind it).
 */
export default function AssistantSheet({ a }: { a: Assistant }) {
  const s = a.state;
  const phone = useIsPhone();
  const [edit, setEditState] = useState<EditTarget>(null);
  // Fixing a line by hand rests the mic, so what is typed isn't heard as a spoken correction.
  const setEdit = useCallback((t: EditTarget) => { if (t) a.restMic(); setEditState(t); }, [a]);
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const dragFrom = useRef<number | null>(null);
  const setWrap = useCallback((el: HTMLDivElement | null) => { wrapRef.current = el; setLayer(el); }, []);

  const open = s.phase !== 'idle';
  const bar = s.phase === 'saved';
  const modal = open && !bar;
  const textEdit = s.phase === 'confirm' && (edit === 'notes' || edit === 'outcome' || edit === 'followUp') ? edit : null;
  const convo = CONVERSATION.has(s.phase) && textEdit === null;
  const tall = phone && (s.phase === 'typing' || s.phase === 'search' || textEdit !== null || convo);

  useEffect(() => { if (s.phase !== 'confirm') setEditState(null); }, [s.phase]);

  // Lock the page behind (so the keyboard can't scroll it), focus the sheet, give focus back on close.
  useEffect(() => {
    if (!modal) return undefined;
    const previous = document.activeElement as HTMLElement | null;
    lockPage();
    sheetRef.current?.focus({ preventScroll: true });
    return () => { unlockPage(); previous?.focus?.({ preventScroll: true }); };
  }, [modal]);

  // Esc closes (or steps back), before anything under the sheet hears it — but not when it is meant for an open calendar.
  useEffect(() => {
    if (!modal) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if ((e.target as Element | null)?.closest?.('[data-fm-layer], .cal-pop')) return;
      e.stopPropagation();
      if (s.picking) a.closePhotos();
      else if (edit) setEdit(null);
      else if (s.phase === 'typing' || s.phase === 'search') a.back();
      else a.close();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [modal, edit, s.phase, a]);

  // A drag anywhere but a scrolling list moves nothing: not the page behind, and not the whole screen when the keyboard is up.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || !modal) return undefined;
    let lastY = 0;
    const onStart = (e: TouchEvent) => { lastY = e.touches[0]?.clientY ?? 0; };
    const onMove = (e: TouchEvent) => {
      const y = e.touches[0]?.clientY ?? lastY;
      const dy = y - lastY;
      lastY = y;
      const list = (e.target as Element | null)?.closest?.('.va-scroll, .fm-sheet-body') as HTMLElement | null;
      if (list && list.scrollHeight > list.clientHeight + 1) {
        const atTop = list.scrollTop <= 0;
        const atEnd = list.scrollTop + list.clientHeight >= list.scrollHeight - 1;
        if (!((dy > 0 && atTop) || (dy < 0 && atEnd))) return;
      }
      if (e.cancelable) e.preventDefault();
    };
    wrap.addEventListener('touchstart', onStart, { passive: true });
    wrap.addEventListener('touchmove', onMove, { passive: false });
    return () => { wrap.removeEventListener('touchstart', onStart); wrap.removeEventListener('touchmove', onMove); };
  }, [modal, layer]);

  // The voice level drives --lvl on the sheet (bars, logo pulse) a frame at a time, with no React renders.
  const hearing = CONVERSATION.has(s.phase) && s.mic === 'on';
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!hearing || !wrap || prefersReducedMotion()) return undefined;
    let frame = 0;
    let level = 0;
    const tick = () => {
      level = level * 0.6 + a.levelRef.current * 0.4;
      wrap.style.setProperty('--lvl', level.toFixed(3));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(frame); wrap.style.setProperty('--lvl', '0'); };
  }, [hearing, a.levelRef, layer]);

  // The phone sheet's handle: drag down past DRAG_CLOSE_PX and it closes; otherwise it springs back.
  const dragBy = (e: ReactPointerEvent) => Math.max(0, e.clientY - (dragFrom.current ?? e.clientY));
  const onGrabDown = (e: ReactPointerEvent<HTMLDivElement>) => { dragFrom.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); sheetRef.current?.classList.add('is-dragging'); };
  const onGrabMove = (e: ReactPointerEvent<HTMLDivElement>) => { if (dragFrom.current !== null && sheetRef.current) sheetRef.current.style.transform = `translateY(${dragBy(e)}px)`; };
  const onGrabUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragFrom.current === null) return;
    const moved = dragBy(e);
    dragFrom.current = null;
    sheetRef.current?.classList.remove('is-dragging');
    if (moved > DRAG_CLOSE_PX) { a.close(); return; }
    if (sheetRef.current) sheetRef.current.style.transform = '';
  };

  if (!open) return null;

  if (bar) {
    return <>{createPortal(<div ref={setWrap} className="va-wrap fm-tokens is-bar"><SavedBar a={a} /></div>, document.body)}<AddPhotosSheet a={a} /></>;
  }

  // A screen reader hears the assistant's newest line (the phone's voice says it aloud too, unless muted).
  const lastAi = [...s.log].reverse().find((l) => l.who === 'ai');
  const announcement = convo ? [lastAi?.text, lastAi?.q].filter(Boolean).join(' ') || questionText(s) : (CAPTION[s.phase] || '');
  let body;
  if (textEdit) body = <TextEditView key={textEdit} a={a} field={textEdit} onClose={() => setEdit(null)} />;
  else if (s.phase === 'permission') body = <PermissionView a={a} />;
  else if (convo) body = <ConversationView a={a} edit={edit} setEdit={setEdit} />;
  else if (s.phase === 'search') body = <SearchView a={a} />;
  else if (s.phase === 'typing') body = <TypedView a={a} />;
  else if (s.phase === 'kept') body = <KeptView a={a} />;
  else body = <ErrorView a={a} />;

  const caption = s.phase === 'ask' ? (s.customer ? [s.customer.label, s.customer.city].filter(Boolean).join(' · ') : 'Log a visit') : (CAPTION[s.phase] || '');

  return createPortal(
    <FormLayerContext.Provider value={layer}>
      <div ref={setWrap} className="va-wrap fm-tokens" data-phase={s.phase}>
        <button type="button" className="va-scrim" aria-label="Close Easy" tabIndex={-1} onClick={a.close} />
        <div ref={sheetRef} className={`va-sheet${tall ? ' is-tall' : ''}${convo ? ' is-convo' : ''}`} role="dialog" aria-modal="true" aria-labelledby="va-caption" tabIndex={-1}>
          <div className="va-grab" aria-hidden="true" onPointerDown={onGrabDown} onPointerMove={onGrabMove} onPointerUp={onGrabUp} onPointerCancel={onGrabUp}><span /></div>
          <div className="va-head">
            <div className="va-caption" id="va-caption"><Logo spinning={isSpinning(s)} size={22} /><span className="va-name">Easy</span>{caption && <span className="va-caption-sep" aria-hidden="true">·</span>}{caption && <span className="va-caption-text" title={caption}>{caption}</span>}</div>
            <div className="va-head-btns">
              {a.canSpeak && (
                // The icon alone, on or off (Krish, 2026-12-20): the speaker, crossed out while Easy is muted. Its name says which.
                <button type="button" className={`va-mute${a.muted ? ' is-muted' : ''}`} aria-pressed={a.muted} aria-label={a.muted ? 'Turn Easy’s voice on' : 'Mute Easy'} title={a.muted ? 'Easy is muted' : 'Easy speaks'} onClick={a.toggleMute}>
                  {a.muted ? <VolumeX size={18} aria-hidden="true" /> : <Volume2 size={18} aria-hidden="true" />}
                </button>
              )}
              <button type="button" className="fm-close" aria-label="Close" title="Close (Esc)" onClick={a.close}><X size={18} strokeWidth={2.4} aria-hidden="true" /></button>
            </div>
          </div>
          <div className={`va-body${convo ? ' is-convo' : ' va-scroll'}`} key={convo ? 'convo' : `${s.phase}:${s.asking ?? ''}:${textEdit ?? ''}`}>{body}</div>
          <div className="va-sr" role="status" aria-live="polite">{announcement}</div>
        </div>
      </div>
      <AddPhotosSheet a={a} />
    </FormLayerContext.Provider>,
    document.body
  );
}
