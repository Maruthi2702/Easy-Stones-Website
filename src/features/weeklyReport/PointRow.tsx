import { useEffect, useRef, useState } from 'react';
import { Info, Trash2 } from 'lucide-react';
import type { Facts, Point } from '../../utils/weeklyReport';
import { basedOn, originBadge, sourcesOf } from './weeklyReportView';

/** One bullet: words the rep can change in place, a badge for where they came from, "Why is this here?", and a bin. */
export default function PointRow({ point, facts, customerName, readOnly, placeholder, onChange, onRemove, idea, onKeep }: {
  point: Point; facts: Facts | null; customerName: string; readOnly: boolean; placeholder: string;
  onChange: (text: string) => void; onRemove: () => void; idea?: boolean; onKeep?: (kept: boolean) => void;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  const [why, setWhy] = useState(false);
  const badge = originBadge(point);
  const sources = why ? sourcesOf(facts, point.refs) : [];

  // The box grows with its words (a phone shows the whole point, no inner scrollbar).
  useEffect(() => { const el = area.current; if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; } }, [point.text]);

  return (
    <li className={`wr-point${idea ? ' is-idea' : ''}${idea && !point.kept ? ' is-off' : ''}`}>
      {idea && onKeep && !readOnly && (
        <label className="wr-keep" title={point.kept ? 'Sent with the report' : 'Not sent'}>
          <input type="checkbox" role="switch" aria-label="Keep" checked={Boolean(point.kept)} onChange={(e) => onKeep(e.target.checked)} />
          <span className="wr-sw" aria-hidden="true" />
        </label>
      )}
      <div className="wr-point-body">
        {customerName && <span className="wr-chip">{customerName}</span>}
        {readOnly
          ? <p className="wr-text">{point.text}</p>
          : <textarea ref={area} className="wr-edit" rows={1} value={point.text} placeholder={placeholder} aria-label="Point" onChange={(e) => onChange(e.target.value)} />}
        <div className="wr-point-foot">
          {badge && <span className={`wr-badge is-${badge.tone}`}>{badge.label}</span>}
          {point.refs.length > 0 && (
            <button type="button" className="wr-why" onClick={() => setWhy((v) => !v)} aria-expanded={why} aria-label={`Why is this here? ${basedOn(point.refs)}`.trim()}><Info size={13} aria-hidden="true" /> {basedOn(point.refs) || 'Why is this here?'}</button>
          )}
          {idea && <span className="wr-sent">{point.kept ? 'Sent' : 'Not sent'}</span>}
        </div>
        {why && (
          <ul className="wr-sources" aria-label="Where this comes from">
            {sources.length === 0 && <li className="wr-muted">Those log lines have changed since this was written.</li>}
            {sources.map((s) => (
              <li key={s.ref}><b>{s.kind}</b> · {s.day}{s.customer ? ` · ${s.customer}` : ''} — {s.title}{s.detail ? ` (${s.detail})` : ''}</li>
            ))}
          </ul>
        )}
      </div>
      {!readOnly && <button type="button" className="wr-bin" onClick={onRemove} aria-label="Delete this point" title="Delete"><Trash2 size={15} aria-hidden="true" /></button>}
    </li>
  );
}
