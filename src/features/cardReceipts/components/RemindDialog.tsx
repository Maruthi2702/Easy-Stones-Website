import { useEffect, useMemo, useState } from 'react';
import { remindPreview } from '../cardReceiptsApi';
import FormModal from '../../../components/shared/form/FormModal';
import { FormSection, FormField } from '../../../components/shared/form/FormControls';
import { remindDefaults } from '../cardReceiptsView';
import useIsPhone from '../../../components/shared/form/useIsPhone';
import { ExtraRow, GroupRow, HowCard, Ico, Outcome, ReceiptCard } from './RemindParts';
import RemindPicker from './RemindPicker';
import type { Expense, RemindBody, RemindGroups, RemindPerson, RemindPreview, RemindResult } from '../types';

const MAX = 300;

export type RemindDialogProps = {
  /** The receipts ticked (or the one open). */
  expenses: readonly Expense[];
  onSend: (body: RemindBody) => Promise<RemindResult>;
  onClose: () => void;
};

/**
 * Send reminder… about one receipt or several (POST /expenses/remind,
 * src/routes/cardReceiptReminders.ts; design: claude.ai artifact "Send reminder
 * form — redesign", 2026-12-04). The receipt(s) on top, then Who gets it: every
 * group the receipts call for starts ticked, and one person can be taken out of
 * a group (sent as `exclude`). How: email, phone notification, or both. The
 * server skips a receipt reminded today, approved, or not the sender's to
 * remind, and says so; its answer (who got it and how) replaces the form.
 */
export default function RemindDialog({ expenses, onSend, onClose }: RemindDialogProps) {
  const [to, setTo] = useState<RemindGroups>(() => remindDefaults(expenses));
  const [email, setEmail] = useState(true);
  const [push, setPush] = useState(true);
  const [message, setMessage] = useState('');
  const [out, setOut] = useState<ReadonlySet<string>>(new Set());
  const [extra, setExtra] = useState<RemindPerson[]>([]);
  const [adding, setAdding] = useState(false);
  const phoneScreen = useIsPhone();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<RemindResult | null>(null);
  const [preview, setPreview] = useState<RemindPreview | null>(null);
  const idsKey = expenses.map((e) => e.id).join(',');
  useEffect(() => {
    let live = true;
    remindPreview(idsKey.split(',')).then((p) => { if (live) setPreview(p); }).catch(() => { /* the form still works without names */ });
    return () => { live = false; };
  }, [idsKey]);

  const meta = preview?.meta;
  const rows = useMemo(() => {
    // The cardholder first, then Accounting, then everyone else (owner, 2026-12-04).
    const list: { key: keyof RemindGroups; label: string }[] = [
      { key: 'holder', label: 'The cardholder' },
      { key: 'accounting', label: 'Accounting' },
      { key: 'approvers', label: 'Whoever still has to approve' }
    ];
    // An Admin's own receipt has no branch manager to ask.
    if (!meta?.adminHolder) list.push({ key: 'managers', label: meta?.branch ? `${meta.branch} managers` : 'Branch managers' });
    list.push({ key: 'admins', label: 'Admins' });
    return list;
  }, [meta]);

  const n = expenses.length;
  const anyone = rows.some((g) => to[g.key]) || extra.length > 0;
  const anyWay = email || push;
  // Everyone who would be asked: in a ticked group and not taken out.
  const groupPeople = useMemo(() => {
    if (!preview?.groups) return [] as string[];
    return [...new Set(rows.filter((g) => to[g.key]).flatMap((g) => preview.groups[g.key]?.ids ?? []))].filter((id) => !out.has(id));
  }, [preview, rows, to, out]);
  // People added by hand join them (unless they are already in a ticked group).
  const people = useMemo(() => [...new Set([...groupPeople, ...extra.map((p) => p.id)])], [groupPeople, extra]);
  const contact = useMemo(() => ({ ...(preview?.contact ?? {}), ...Object.fromEntries(extra.map((p) => [p.id, { email: p.email, phone: p.phone }])) }), [preview, extra]);
  const canEmail = people.filter((id) => !contact[id] || contact[id]!.email).length;
  const canPhone = people.filter((id) => !contact[id] || contact[id]!.phone).length;
  // Who would really get it: reachable the way(s) chosen.
  const reach = people.filter((id) => { const c = contact[id]; return !c || (email && c.email) || (push && c.phone); }).length;
  const known = !!preview?.groups;

  const toggleOut = (id: string, on: boolean) => setOut((s) => { const next = new Set(s); if (on) next.add(id); else next.delete(id); return next; });

  return (
    <FormModal
      title={!result ? 'Send reminder' : result.sent.people ? 'Reminder sent' : 'Nobody was reminded'}
      size="s"
      onClose={onClose}
      onSubmit={async () => {
        if (result) { onClose(); return; }
        if (!anyone || !anyWay || message.length > MAX) return;
        setSaving(true);
        setError('');
        try {
          const r = await onSend({
            ids: expenses.map((e) => e.id),
            to: { ...to, ...(meta?.adminHolder ? { managers: false } : {}) },
            email, push, exclude: [...out], ...(extra.length ? { extra: extra.map((p) => p.id) } : {}),
            ...(message.trim() ? { message: message.trim() } : {})
          });
          setResult(r);
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setSaving(false);
        }
      }}
      submitLabel={result ? 'Close' : known && reach ? `Send to ${reach} ${reach === 1 ? 'person' : 'people'}` : 'Send'}
      savingLabel="Sending…"
      saving={saving}
      submitDisabled={!result && (!anyone || !anyWay || !n || (known && reach === 0))}
      dirtyCount={result ? 0 : message || out.size || extra.length ? 1 : 0}
      footerNote={!result && email ? <span className="ccr-rm-copy"><Ico name="mail" size={14} />You’ll get a copy of the email</span> : null}
    >
      {error ? <div className="ccr-form-error" role="alert">{error}</div> : null}
      {result ? (
        <FormSection>
          <Outcome result={result} email={email} push={push} onAgain={() => setResult(null)} />
        </FormSection>
      ) : (
        <>
          <FormSection>
            <ReceiptCard expenses={expenses} />
            {preview?.skipped?.length ? (
              <p className="ccr-rm-skipnote" role="note">
                <Ico name="alert" size={15} />
                <span>
                  {preview.skipped.length === n ? 'None of these can be reminded' : `${preview.skipped.length} of these will be skipped`}: {preview.skipped.map((x) => `${x.merchant || 'A receipt'} (${x.reason.replace(/\.$/, '').toLowerCase()})`).join(', ')}.
                </span>
              </p>
            ) : null}
          </FormSection>
          <FormSection title="Who gets it">
            <div className="ccr-rm-rows">
              {rows.map((g) => (
                <GroupRow key={g.key} title={g.label} checked={to[g.key]} group={preview?.groups?.[g.key]} contact={preview?.contact} out={out}
                  onToggle={(on) => setTo((t) => ({ ...t, [g.key]: on }))} onOut={(id) => toggleOut(id, true)} onBack={(id) => toggleOut(id, false)} />
              ))}
              <ExtraRow people={extra} addOpen={adding && !phoneScreen} onRemove={(id) => setExtra((l) => l.filter((p) => p.id !== id))} onAdd={() => setAdding(true)} />
              {adding ? (
                <RemindPicker phone={phoneScreen} taken={new Set([...groupPeople, ...extra.map((p) => p.id)])} onClose={() => setAdding(false)}
                  onAdd={(list) => { setExtra((l) => [...l, ...list.filter((p) => !l.some((x) => x.id === p.id))]); setAdding(false); }} />
              ) : null}
            </div>
          </FormSection>
          <FormSection title="How">
            <div className="ccr-rm-hows">
              <HowCard icon="mail" title="Email" sub={known && people.length ? `${canEmail} of ${people.length} can get it` : ''} checked={email} onChange={setEmail} />
              <HowCard icon="phone" title="Phone notification" sub={known && people.length ? `${canPhone} of ${people.length} have the app` : ''} checked={push} onChange={setPush} />
            </div>
          </FormSection>
          <FormSection>
            <FormField name="message" id="ccr-remind-message" label="Message">
              <textarea id="ccr-remind-message" className="fm-input fm-textarea" rows={2} maxLength={MAX} autoCapitalize="sentences"
                value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Optional" />
            </FormField>
            <span className="ccr-counter">{message.length} / {MAX}</span>
          </FormSection>
        </>
      )}
    </FormModal>
  );
}
