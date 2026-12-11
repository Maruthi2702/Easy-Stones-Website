import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, Pencil, Plus } from 'lucide-react';
import FormModal from '../../../components/shared/form/FormModal';
import { FormSection, FormField } from '../../../components/shared/form/FormControls';
import RowMenu from '../../../components/shared/RowMenu';
import type { RowMenuItem } from '../../../components/shared/RowMenu';
import { CARD_RECEIPTS, can } from '../../../utils/cardReceipts';
import * as api from '../cardReceiptsApi';
import type { NoReceiptReasonItem, ReceiptsUser } from '../types';

/**
 * Admin → Receipt Categories → "No-receipt reasons" (2026-12-11, owner: an editable list): the reasons Accounting picks when
 * they mark a charge "No receipt needed". Add, rename, ask for details, hide / show and reorder, by the same four switches
 * as the categories (add, edit, reorder; there is no delete — a hidden reason stays on the receipts that have it).
 */
export default function NoReceiptReasonsSection({ currentUser }: { currentUser: ReceiptsUser | null }) {
  const [list, setList] = useState<NoReceiptReasonItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<{ kind: 'add' } | { kind: 'edit'; reason: NoReceiptReasonItem } | null>(null);
  const allow = { add: can(currentUser, CARD_RECEIPTS.CATEGORY_ADD), edit: can(currentUser, CARD_RECEIPTS.CATEGORY_EDIT), reorder: can(currentUser, CARD_RECEIPTS.CATEGORY_REORDER) };

  useEffect(() => { api.noReceiptReasons().then((r) => setList(r.reasons ?? [])).catch((e: Error) => setError(e.message)).finally(() => setLoading(false)); }, []);
  const replace = (r: NoReceiptReasonItem) => setList((l) => l.map((x) => (x.id === r.id ? r : x)));
  const move = async (from: number, to: number) => {
    if (to < 0 || to >= list.length) return;
    const before = list;
    const next = [...list];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item!);
    setList(next);
    try { setList((await api.reorderNoReceiptReasons(next.map((r) => r.id))).reasons); } catch (e) { setList(before); setError((e as Error).message); }
  };
  const toggle = async (r: NoReceiptReasonItem) => {
    try { replace((await api.changeNoReceiptReason(r.id, { active: !r.active })).reason); } catch (e) { setError((e as Error).message); }
  };

  return (
    <section className="ccr-page" style={{ paddingTop: 0 }} aria-label="No-receipt reasons">
      <div className="ccr-head ccr-head--stack">
        <div className="ccr-ttl"><h2 style={{ margin: 0, fontSize: 18 }}>No-receipt reasons</h2><span className="ccr-ttl-sub">What Accounting picks when a charge needs no receipt</span></div>
        {allow.add ? <button type="button" className="ccr-btn gold" style={{ marginLeft: 'auto' }} onClick={() => setOpen({ kind: 'add' })}><Plus size={16} aria-hidden="true" /> Add reason</button> : null}
      </div>
      {error ? <div className="ccr-note is-error" role="alert">{error}</div> : null}
      <div className={`ccr-box${loading ? ' is-loading' : ''}`}>
        {list.map((r, i) => {
          const items: RowMenuItem[] = [];
          if (allow.edit) items.push({ key: 'edit', label: 'Edit', icon: Pencil, onClick: () => setOpen({ kind: 'edit', reason: r }) });
          if (allow.edit) items.push({ key: 'toggle', label: r.active ? 'Hide' : 'Show', icon: r.active ? EyeOff : Eye, onClick: () => toggle(r) });
          if (allow.reorder && i > 0) items.push({ key: 'up', label: 'Move up', icon: ArrowUp, onClick: () => move(i, i - 1) });
          if (allow.reorder && i < list.length - 1) items.push({ key: 'down', label: 'Move down', icon: ArrowDown, onClick: () => move(i, i + 1) });
          return (
            <div key={r.id} className={`ccr-cat-row${r.active ? '' : ' is-hidden'}`}>
              <span />
              <span><b>{r.label}</b>{r.active ? null : <> <span className="ccr-ask">Hidden</span></>}</span>
              <span className="ccr-asks ccr-col-wide">{r.needsDetail ? <span className="ccr-ask">Asks for details</span> : <span className="ccr-muted">Nothing extra</span>}</span>
              <span className="ccr-cat-shown">{r.active ? 'Shown' : 'Hidden'}</span>
              <span>{items.length ? <RowMenu items={items} label={`Actions for ${r.label}`} /> : null}</span>
            </div>
          );
        })}
        {!list.length && !loading ? <div className="ccr-empty"><h3>No reasons yet</h3></div> : null}
      </div>
      <p className="ccr-sub" style={{ margin: 0 }}>A hidden reason can’t be picked for new marks but stays on the receipts that have it.</p>

      {open ? (
        <ReasonForm reason={open.kind === 'edit' ? open.reason : null} onClose={() => setOpen(null)}
          onSave={async (v) => {
            if (open.kind === 'edit') replace((await api.changeNoReceiptReason(open.reason.id, v)).reason);
            else { const { reason } = await api.addNoReceiptReason(v); setList((l) => [...l, reason]); }
            setOpen(null);
          }} />
      ) : null}
    </section>
  );
}

function ReasonForm({ reason, onSave, onClose }: {
  reason: NoReceiptReasonItem | null; onSave: (v: { label: string; needsDetail: boolean }) => Promise<unknown>; onClose: () => void;
}) {
  const [label, setLabel] = useState(reason?.label || '');
  const [needsDetail, setNeedsDetail] = useState(reason?.needsDetail || false);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const problem = label.trim() ? '' : 'Enter a name';
  const dirty = (reason ? label !== reason.label || needsDetail !== reason.needsDetail : Boolean(label)) ? 1 : 0;
  return (
    <FormModal title={reason ? 'Edit reason' : 'Add reason'} size="s" onClose={onClose} saving={saving} dirtyCount={dirty}
      submitLabel={reason ? 'Save' : 'Add reason'} savingLabel="Saving…" errors={submitted && problem ? { label: problem } : {}} showErrors={submitted} fieldLabels={{ label: 'Name' }}
      onSubmit={async () => {
        setSubmitted(true);
        if (problem) return;
        setSaving(true);
        try { await onSave({ label: label.trim(), needsDetail }); } catch (e) { setError((e as Error).message); setSaving(false); }
      }}>
      {error ? <div className="ccr-form-error" role="alert">{error}</div> : null}
      <FormSection>
        <FormField name="label" id="ccr-reason-label" label="Name" required error={submitted ? problem : ''}>
          <input id="ccr-reason-label" className="fm-input" value={label} maxLength={60} autoComplete="off" onChange={(e) => setLabel(e.target.value)} placeholder="Recurring subscription" />
        </FormField>
        <label className="ccr-check"><input type="checkbox" checked={needsDetail} onChange={(e) => setNeedsDetail(e.target.checked)} /> Ask Accounting to say more when they pick it</label>
      </FormSection>
    </FormModal>
  );
}
