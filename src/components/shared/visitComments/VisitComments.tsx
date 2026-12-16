import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, MoreHorizontal } from 'lucide-react';
import { useVisitComments } from '../../../api/visitComments';
import {
  MAX_COMMENT_CHARS, commentTimeLabel, commentsHeading, earlierLabel, foldComments, initialsOf,
  type VisitComment,
} from '../../../utils/visitComments';
import { newVisitId } from '../../../utils/visitForm';
import './VisitComments.css';

/*
 * The Comments thread on a visit — one component for every screen (Edit visit, View visit, the Dashboard's opened row, the customer
 * profile's Visits tab). The server says who may do what; rules and words are src/utils/visitComments.ts. Design: claude.ai artifact
 * "Visit comments" (https://claude.ai/artifact/Wxz43p6rjqfYhPZJd6eiMV).
 *  - 'form'  plain rows inside a form,
 *  - 'card'  blue bubbles in a card (View visit, the profile),
 *  - 'story' the same, as one step of the Dashboard's timeline (renders its own <li>).
 * Open with the latest two comments and the add box; the earlier ones sit behind "Show N earlier comments".
 */
type Variant = 'form' | 'card' | 'story';
type Props = { customerId: string; visitId: string; variant?: Variant; /** Start collapsed to one line (card / story). */ startFolded?: boolean };

const HUES = [210, 160, 280, 20, 340, 45, 190, 100];
const hueOf = (key: string) => { let n = 0; for (let i = 0; i < key.length; i += 1) n = (n * 31 + key.charCodeAt(i)) >>> 0; return HUES[n % HUES.length]; };

function Avatar({ c, mine }: { c: VisitComment; mine: boolean }) {
  const style = c.legacy || mine ? undefined : { background: `hsl(${hueOf(c.authorId || c.authorName)} 45% 32%)`, color: '#fff' };
  return <span className={`vc-av${mine ? ' vc-av--me' : ''}${c.legacy ? ' vc-av--old' : ''}`} style={style} aria-hidden="true">{c.legacy ? '·' : initialsOf(c.authorName)}</span>;
}

function Composer({ as, onPost, label }: { as: { name: string; role: string } | null; onPost: (text: string, id: string) => Promise<string | null>; label: string }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const draftId = useRef(newVisitId());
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
        className="vc-input no-capitalize"
        aria-label={label}
        placeholder="Add a comment…"
        rows={2}
        maxLength={MAX_COMMENT_CHARS}
        value={text}
        disabled={busy}
        onChange={(e) => { setText(e.target.value); if (error) setError(''); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit(); } }}
      />
      {error && <p className="vc-error" role="alert">{error}</p>}
      <div className="vc-composer-foot">
        <span className="vc-as">{as ? <>Commenting as <b>{as.name}</b>{as.role ? ` · ${as.role}` : ''}</> : ''}</span>
        <button type="button" className="vc-post" disabled={!text.trim() || busy} onClick={() => void submit()}>{busy ? 'Posting…' : 'Post'}</button>
      </div>
    </div>
  );
}

function Row({ c, mine, onEdit, onRemove }: { c: VisitComment; mine: boolean; onEdit: (id: string, text: string) => Promise<string | null>; onRemove: (id: string) => Promise<string | null> }) {
  const [menu, setMenu] = useState(false);
  const [mode, setMode] = useState<'view' | 'edit' | 'delete'>('view');
  const [draft, setDraft] = useState(c.text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return undefined;
    const away = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setMenu(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [menu]);
  const time = commentTimeLabel(c);
  const hasMenu = c.canEdit || c.canDelete;
  const run = async (fn: () => Promise<string | null>, done: () => void) => {
    setBusy(true); setError('');
    const problem = await fn();
    setBusy(false);
    if (problem) setError(problem); else done();
  };
  return (
    <li className={`vc-row${mine ? ' vc-row--me' : ''}`}>
      <Avatar c={c} mine={mine} />
      <div className={`vc-bubble${hasMenu && mode === 'view' ? ' vc-bubble--menu' : ''}`}>
        <div className="vc-meta">
          <b className="vc-name">{c.authorName}</b>
          {c.authorRole && <span className={`vc-chip${c.legacy ? ' vc-chip--old' : ''}`}>{c.authorRole}</span>}
          {time && <span className="vc-time">{time}</span>}
          {hasMenu && mode === 'view' && (
            <div className="vc-menu-wrap" ref={wrap}>
              <button type="button" className="vc-more" aria-label="Comment actions" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)}><MoreHorizontal size={16} /></button>
              {menu && (
                <div className="vc-menu" role="menu">
                  {c.canEdit && <button type="button" role="menuitem" onClick={() => { setMenu(false); setDraft(c.text); setMode('edit'); }}>Edit comment</button>}
                  {c.canDelete && <button type="button" role="menuitem" className="vc-danger" onClick={() => { setMenu(false); setMode('delete'); }}>Delete comment</button>}
                </div>
              )}
            </div>
          )}
        </div>
        {mode === 'edit' ? (
          <>
            <textarea className="vc-input no-capitalize" aria-label="Edit comment" rows={2} maxLength={MAX_COMMENT_CHARS} value={draft} disabled={busy} onChange={(e) => setDraft(e.target.value)} />
            {error && <p className="vc-error" role="alert">{error}</p>}
            <div className="vc-actions">
              <button type="button" className="vc-ghost" disabled={busy} onClick={() => { setMode('view'); setError(''); }}>Cancel</button>
              <button type="button" className="vc-post" disabled={busy || !draft.trim() || draft.trim() === c.text} onClick={() => void run(() => onEdit(c.id, draft.trim()), () => setMode('view'))}>{busy ? 'Saving…' : 'Save'}</button>
            </div>
          </>
        ) : (
          <p className="vc-text">{c.text}</p>
        )}
        {mode === 'delete' && (
          <div className="vc-confirm" role="alertdialog" aria-label="Delete comment">
            <span>{mine ? 'Delete your comment?' : `Delete ${c.authorName}'s comment?`}</span>
            {error && <span className="vc-error" role="alert">{error}</span>}
            <span className="vc-actions">
              <button type="button" className="vc-ghost" disabled={busy} autoFocus onClick={() => { setMode('view'); setError(''); }}>Keep</button>
              <button type="button" className="vc-delete" disabled={busy} onClick={() => void run(() => onRemove(c.id), () => setMode('view'))}>{busy ? 'Deleting…' : 'Delete'}</button>
            </span>
          </div>
        )}
      </div>
    </li>
  );
}

export default function VisitComments({ customerId, visitId, variant = 'card', startFolded = false }: Props) {
  const thread = useVisitComments(customerId, visitId, Boolean(customerId && visitId));
  const [expanded, setExpanded] = useState(false);
  const [folded, setFolded] = useState(startFolded);
  const { hidden, shown } = useMemo(() => foldComments(thread.comments, expanded), [thread.comments, expanded]);

  const onPost = async (text: string, id: string) => { const r = await thread.post(text, id); return r.ok ? null : r.message; };
  const onEdit = async (id: string, text: string) => { const r = await thread.edit(id, text); return r.ok ? null : r.message; };
  const onRemove = async (id: string) => { const r = await thread.remove(id); return r.ok ? null : r.message; };

  const nothing = thread.status === 'ready' && thread.comments.length === 0 && !thread.canComment;
  if (thread.status === 'idle' || nothing) return null;

  const mineId = (c: VisitComment) => c.canEdit; // only the author may edit, so an editable comment is mine
  const last = thread.comments[thread.comments.length - 1];

  const body = (
    <>
      {thread.status === 'loading' && <p className="vc-quiet">Loading comments…</p>}
      {thread.status === 'error' && <p className="vc-quiet">Couldn’t load the comments. <button type="button" className="vc-link" onClick={() => void thread.reload()}>Try again</button></p>}
      {thread.status === 'ready' && (
        <>
          {hidden.length > 0 && <button type="button" className="vc-link vc-earlier" onClick={() => setExpanded(true)}>{earlierLabel(hidden.length)}</button>}
          {expanded && thread.comments.length > 2 && <button type="button" className="vc-link vc-earlier" onClick={() => setExpanded(false)}>Show fewer</button>}
          {shown.length > 0 && <ul className="vc-list">{shown.map((c) => <Row key={c.id} c={c} mine={mineId(c)} onEdit={onEdit} onRemove={onRemove} />)}</ul>}
          {thread.canComment && <Composer as={thread.as} onPost={onPost} label="Add a comment" />}
        </>
      )}
    </>
  );

  const heading = commentsHeading(thread.comments.length);
  if (variant === 'form') {
    return <section className="vc vc--form" aria-label="Comments"><h4 className="vc-title">{heading}</h4>{body}</section>;
  }
  const collapsible = (
    <div className={`vc vc--card${folded ? ' is-folded' : ''}`}>
      <button type="button" className="vc-head" aria-expanded={!folded} onClick={() => setFolded((v) => !v)}>
        <span className="vc-title">{heading}</span>
        {folded && last && <span className="vc-preview"><b>{last.authorName}</b> {last.text}</span>}
        <ChevronDown size={16} className="vc-chev" aria-hidden="true" />
      </button>
      {!folded && <div className="vc-body">{body}</div>}
    </div>
  );
  if (variant === 'story') return <li className="dfx-step dfx-step--comments">{collapsible}</li>;
  return collapsible;
}
