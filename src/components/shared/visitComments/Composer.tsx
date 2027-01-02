import { useEffect, useRef, useState } from 'react';
import { MAX_COMMENT_CHARS } from '../../../utils/visitComments';
import { newVisitId } from '../../../utils/visitForm';

/**
 * The add-a-comment box: a text box, "Commenting as …", Post (Ctrl / ⌘ + Enter) and, when `onCancel` is given, Cancel (Esc too).
 * Inline in a thread, or inside the phone's comment sheet (CommentSheet.tsx). A failed post keeps the text and shows the reason;
 * each post carries its own id so a retry can't double it.
 */
export type ComposerProps = {
  as: { name: string; role: string } | null;
  /** Resolves to null on success, else the message to show. */
  onPost: (text: string, id: string) => Promise<string | null>;
  label: string;
  onCancel?: () => void;
  /** Put the cursor in the box when it appears. */
  autoFocus?: boolean;
  /** Focus without scrolling anything (a sheet pinned to the screen: iOS would pan the page and draw the caret in the wrong place). */
  focusStill?: boolean;
  /** Told whether anything is typed, so a sheet knows if a tap outside may close it. */
  onDirtyChange?: (dirty: boolean) => void;
};

export default function Composer({ as, onPost, label, onCancel, autoFocus = false, focusStill = false, onDirtyChange }: ComposerProps) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const draftId = useRef(newVisitId());
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (autoFocus) box.current?.focus(focusStill ? { preventScroll: true } : undefined);
  }, [autoFocus, focusStill]);
  const dirty = text.trim().length > 0;
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  const submit = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true); setError('');
    const problem = await onPost(t, draftId.current);
    setBusy(false);
    if (problem) { setError(problem); return; }
    setText(''); draftId.current = newVisitId();
  };
  return (
    <div className="vc-composer">
      <textarea
        ref={box}
        className="vc-input no-capitalize"
        aria-label={label}
        placeholder="Add a comment…"
        rows={2}
        maxLength={MAX_COMMENT_CHARS}
        value={text}
        disabled={busy}
        onChange={(e) => { setText(e.target.value); if (error) setError(''); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit(); }
          if (e.key === 'Escape' && onCancel && !busy) { e.preventDefault(); e.stopPropagation(); onCancel(); }
        }}
      />
      {error && <p className="vc-error" role="alert">{error}</p>}
      <div className="vc-composer-foot">
        <span className="vc-as">{as ? <>Commenting as <b>{as.name}</b>{as.role ? ` · ${as.role}` : ''}</> : ''}</span>
        <span className="vc-actions">
          {onCancel && <button type="button" className="vc-ghost" disabled={busy} onClick={onCancel}>Cancel</button>}
          <button type="button" className="vc-post" disabled={!text.trim() || busy} onClick={() => void submit()}>{busy ? 'Posting…' : 'Post'}</button>
        </span>
      </div>
    </div>
  );
}
