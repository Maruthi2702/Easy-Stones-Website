import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { NumberCheck, NumberTaken } from '../../../api/deliveryNumber';
import './DeliveryForm.css';

/**
 * "Already on the schedule: Seattle, Dec 22, scheduled" under a form's number box (shared by
 * Add / Edit delivery and Log arrival). There is no way to save anyway: the person opens the
 * ticket that has the number, moves it to the day on this form (when they may), or changes
 * the number. Related parts of the same order (48213 beside 48213-1) are only mentioned.
 */
export default function NumberNotice({ check, taken, day, dirty = false, onOpen, onMove }: {
  /** The as-you-type answer. */
  check: NumberCheck | null;
  /** What a refused save said, shown until the number is typed again. */
  taken?: NumberTaken | null;
  /** The day this form holds, which "Move it to this day" would give the ticket. */
  day: string;
  /** The form has typed-in changes that opening another ticket would drop. */
  dirty?: boolean;
  onOpen?: (id: string) => void | Promise<void>;
  onMove?: (taken: NumberTaken, day: string) => Promise<void>;
}) {
  const twin = taken || check?.twin || null;
  const related = twin ? [] : (check?.related || []);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [moveError, setMoveError] = useState('');

  if (!twin && !related.length) return null;

  if (!twin) {
    const first = related[0];
    const words = related.length === 1
      ? `${first.number} is on the schedule at ${first.location || 'another branch'}`
      : `${related.length} other parts of this order are on the schedule (${related.map((r) => r.number).join(', ')})`;
    return (
      <div className="df-note df-note-warn" role="status">
        <AlertTriangle size={15} aria-hidden="true" />
        <span>
          {words}. If this is another part of the same delivery, that’s fine.
          {related.length === 1 && first.canOpen && first.id && onOpen && (
            <> <button type="button" className="fm-btn fm-btn-small" onClick={() => onOpen(first.id!)}>Open it</button></>
          )}
        </span>
      </div>
    );
  }

  const open = async () => {
    if (!twin.existingId || !onOpen) return;
    if (dirty && !confirmOpen) { setConfirmOpen(true); return; }
    await onOpen(twin.existingId);
  };
  const move = async () => {
    if (!onMove) return;
    setBusy(true); setMoveError('');
    try { await onMove(twin, day); } catch (err) { setMoveError((err as Error).message || 'Couldn’t move it.'); } finally { setBusy(false); }
  };

  return (
    <div className="df-note df-note-err" role="alert">
      <div>{twin.error}</div>
      {twin.createdBy && twin.canOpen && <div>Put on the schedule by {twin.createdBy}.</div>}
      {moveError && <div>{moveError}</div>}
      {(twin.canOpen || twin.canMove) && (
        <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
          {twin.canOpen && onOpen && (
            <button type="button" className="fm-btn fm-btn-small" onClick={open} disabled={busy}>
              {confirmOpen ? 'Discard what I typed and open it' : 'Open it'}
            </button>
          )}
          {twin.canMove && onMove && (
            <button type="button" className="fm-btn fm-btn-small" onClick={move} disabled={busy || !day} title={day ? undefined : 'Pick a date first'}>
              {busy ? 'Moving…' : 'Move it to this day'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
