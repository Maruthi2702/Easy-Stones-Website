import { useEffect, useMemo, useState } from 'react';
import { FormSheet } from '../../../components/shared/form/FormControls';
import { remindPeople } from '../cardReceiptsApi';
import { Avatar, Ico } from './RemindParts';
import type { RemindPerson } from '../types';

/** "sales_rep" → "Sales rep". */
const roleWords = (role: string) => { const t = role.replace(/[_-]+/g, ' ').trim().toLowerCase(); return t ? `${t[0]!.toUpperCase()}${t.slice(1)}` : ''; };
const reachable = (p: RemindPerson) => p.email || p.phone;

/**
 * Send reminder's "Add someone" (design: claude.ai artifact "Send reminder form — redesign", 2026-12-04): a search of the
 * people the sender may add (GET /expenses/remind/people — their team, or everyone for Accounting and Admins), tick one
 * or more, Add. Inline under the groups on a computer, a bottom sheet on a phone. `taken` = already in a ticked group or added.
 */
export default function RemindPicker({ taken, phone, onAdd, onClose }: {
  taken: ReadonlySet<string>; phone: boolean; onAdd: (people: RemindPerson[]) => void; onClose: () => void;
}) {
  const [people, setPeople] = useState<RemindPerson[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let live = true;
    remindPeople().then((r) => { if (live) setPeople(r.people); }).catch((e) => { if (live) setError((e as Error).message || 'Could not load the people.'); });
    return () => { live = false; };
  }, []);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (people ?? []).filter((p) => !needle || `${p.name} ${p.branch} ${roleWords(p.role)}`.toLowerCase().includes(needle)).slice(0, 60);
  }, [people, q]);
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const add = () => onAdd((people ?? []).filter((p) => picked.has(p.id)));
  const label = `Add ${picked.size || ''} ${picked.size === 1 ? 'person' : 'people'}`.replace('  ', ' ');

  const body = (
    <>
      <div className="ccr-rmp-search">
        <Ico name="search" size={16} />
        <input type="search" className="ccr-rmp-input" placeholder="Search by name, branch or role" value={q} autoFocus={!phone}
          onChange={(e) => setQ(e.target.value)} aria-label="Search people" autoComplete="off" autoCapitalize="off" />
      </div>
      <div className="ccr-rmp-list" role="listbox" aria-multiselectable="true" aria-label="People">
        {error ? <p className="ccr-rmp-empty" role="alert">{error}</p>
          : !people ? <p className="ccr-rmp-empty">Loading…</p>
          : !shown.length ? <p className="ccr-rmp-empty">{q ? 'Nobody matches.' : 'There is nobody else you can add.'}</p>
          : shown.map((p) => {
            const already = taken.has(p.id);
            const off = already || !reachable(p);
            const note = already ? 'Already getting it' : !reachable(p) ? 'No email and no phone with the app' : '';
            return (
              <label key={p.id} className={`ccr-rmp-item${picked.has(p.id) ? ' is-on' : ''}${off ? ' is-off' : ''}`} role="option" aria-selected={picked.has(p.id)}>
                <input type="checkbox" checked={picked.has(p.id)} disabled={off} onChange={() => toggle(p.id)} aria-label={p.name} />
                <Avatar name={p.name} size={32} />
                <span className="ccr-rmp-who">
                  <strong>{p.name}</strong>
                  <span className={note ? 'warn' : ''}>{note || [p.branch, roleWords(p.role)].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="ccr-rmp-ways">{p.email ? <Ico name="mail" size={14} /> : null}{p.phone ? <Ico name="phone" size={14} /> : null}</span>
              </label>
            );
          })}
      </div>
    </>
  );
  const addBtn = <button type="button" className="ccr-rmp-add" disabled={!picked.size} onClick={add}>{label}</button>;

  if (phone) {
    return (
      <FormSheet open title="Add people" onClose={onClose} footer={addBtn}>
        {body}
        <p className="ccr-rmp-hint">Only people you can remind are listed. Anyone with no email and no phone app is greyed out.</p>
      </FormSheet>
    );
  }
  return (
    <div className="ccr-rmp">
      {body}
      <div className="ccr-rmp-foot">
        <button type="button" className="ccr-rmp-cancel" onClick={onClose}>Cancel</button>
        <span className="ccr-rmp-count">{picked.size ? `${picked.size} picked` : ''}</span>
        {addBtn}
      </div>
    </div>
  );
}
