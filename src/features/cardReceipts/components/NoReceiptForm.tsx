import { useEffect, useMemo, useState } from 'react';
import FormModal from '../../../components/shared/form/FormModal';
import { FormSection, FormField, FormPicker, FormSearchPicker } from '../../../components/shared/form/FormControls';
import type { FormOption } from '../../../components/shared/form/FormControls';
import { useCustomerOptions } from '../../../api/customerOptions';
import { defaultSubOf, fieldsOf, formatMoney, usDate } from '../../../utils/cardReceipts';
import { NO_RECEIPT_DETAIL_MAX, NO_RECEIPT_DETAIL_MIN } from '../../../utils/noReceipt';
import type { NoReceiptBody } from '../cardReceiptsApi';
import type { Category, Expense, NoReceiptReasonItem } from '../types';

/**
 * "No receipt needed" (2026-12-11, owner's ask): Accounting's decision that a charge needs no file — a recurring subscription,
 * an auto-pay. One reason from the editable list (with what was said when the reason asks), and the category the receipt would
 * have asked for. It goes to Waiting and is approved like any receipt, by the person who marked it too. One receipt or several
 * ticked ones share the same answers; a category that asks for a customer is for one receipt at a time, since each has its own.
 */
export default function NoReceiptForm({ expenses, categories, loadReasons, onMark, onClose }: {
  expenses: Expense[];
  categories: Category[];
  loadReasons: () => Promise<NoReceiptReasonItem[]>;
  /** Marks one receipt; throws with the server's words when it can't. */
  onMark: (expense: Expense, body: NoReceiptBody) => Promise<unknown>;
  /** How many were marked (the list refreshes and the ticks clear). */
  onClose: (marked: number) => void;
}) {
  const many = expenses.length > 1;
  const first = expenses[0]!;
  const [reasons, setReasons] = useState<NoReceiptReasonItem[] | null>(null);
  const [v, setV] = useState({ reason: '', detail: '', category: first.category, subcategory: first.subcategory, customerId: first.customerId, customerName: first.customerName, note: first.note });
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [failed, setFailed] = useState<string[]>([]);
  const [marked, setMarked] = useState(0);
  const customers = useCustomerOptions();
  useEffect(() => { let live = true; loadReasons().then((r) => { if (live) setReasons(r); }).catch((e) => { if (live) { setReasons([]); setError((e as Error).message || 'Could not load the reasons'); } }); return () => { live = false; }; }, [loadReasons]);

  const shown = (reasons || []).filter((r) => r.active);
  const reason = shown.find((r) => r.name === v.reason);
  const offered = categories.filter((c) => c.active || c.name === first.category);
  const category = offered.find((c) => c.name === v.category);
  const fields = fieldsOf(category, v.subcategory);
  const subOptions: FormOption[] = (category?.subcategories || []).filter((s) => s.active).map((s) => ({ value: s.name, label: s.label, keywords: s.label }));
  const customerOptions = useMemo(() => customers.options.map((o) => ({ value: o.value, label: o.label, description: o.description, keywords: o.keywords })), [customers.options]);
  const detailLen = v.detail.trim().length;
  const problems: Record<string, string> = {
    reason: reason ? '' : 'Choose a reason',
    detail: reason?.needsDetail && detailLen < NO_RECEIPT_DETAIL_MIN ? `Say a little more (at least ${NO_RECEIPT_DETAIL_MIN} characters)` : '',
    category: v.category ? '' : 'Choose a category',
    subcategory: subOptions.length && !v.subcategory ? 'Choose the type' : '',
    customer: fields.customer ? (many ? 'This category asks for a customer. Mark these one at a time' : !v.customerId ? 'Choose the customer' : '') : '',
    note: fields.note && !v.note.trim() ? 'This category needs a note' : ''
  };
  const bad = Object.values(problems).some(Boolean);
  const total = expenses.reduce((s, e) => s + e.cents, 0);

  const submit = async () => {
    setSubmitted(true);
    if (bad || saving) return;
    setSaving(true);
    setError('');
    const left: string[] = [];
    let done = 0;
    for (const e of expenses) {
      try {
        await onMark(e, { reason: v.reason, detail: v.detail.trim(), category: v.category, subcategory: v.subcategory, customerId: fields.customer ? v.customerId : '', note: v.note.trim() });
        done += 1;
      } catch (err) {
        left.push(many ? `${e.merchant} ${formatMoney(e.cents)}: ${(err as Error).message}` : (err as Error).message);
      }
    }
    setSaving(false);
    setMarked((m) => m + done);
    if (!left.length) { onClose(marked + done); return; }
    if (many) setFailed(left); else setError(left[0]!);
  };

  const pickedErrors = submitted ? Object.fromEntries(Object.entries(problems).filter(([, m]) => m)) : {};
  return (
    <FormModal
      title={many ? `No receipt needed · ${expenses.length} charges` : 'No receipt needed'}
      size="m"
      onClose={() => onClose(marked)}
      onSubmit={submit}
      submitLabel={many ? `Mark ${expenses.length}` : 'Mark no receipt needed'}
      savingLabel="Saving…"
      saving={saving}
      dirtyCount={v.reason || v.detail ? 1 : 0}
      errors={pickedErrors}
      showErrors={submitted}
      fieldLabels={{ reason: 'Reason', detail: 'Details', category: 'Category', subcategory: 'Sub-category', customer: 'Customer', note: 'Note' }}
    >
      {error ? <div className="ccr-form-error" role="alert">{error}</div> : null}
      {failed.length ? (
        <div className="ccr-form-error" role="alert">
          {failed.length} couldn’t be marked; the rest were:
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{failed.map((f) => <li key={f}>{f}</li>)}</ul>
        </div>
      ) : null}
      <FormSection>
        <p className="ccr-dialog-lead">
          {many
            ? `${expenses.length} charges, ${formatMoney(total)} in all. They go to Waiting for approval with no file asked.`
            : `${first.merchant}, ${formatMoney(first.cents)} on ${usDate(first.date)}. It goes to Waiting for approval with no file asked, and the cardholder is no longer reminded.`}
        </p>
        <FormField name="reason" id="ccr-nr-reason" label="Reason" required error={submitted ? problems.reason : ''}>
          <FormPicker id="ccr-nr-reason" value={v.reason} onChange={(r) => setV((x) => ({ ...x, reason: r }))}
            options={shown.map((r) => ({ value: r.name, label: r.label, keywords: r.label }))}
            placeholder={reasons ? 'Choose a reason' : 'Loading…'} sheetTitle="Reason" keepInForm />
        </FormField>
        <FormField name="detail" id="ccr-nr-detail" label="Details" required={Boolean(reason?.needsDetail)} error={submitted ? problems.detail : ''}>
          <textarea id="ccr-nr-detail" className="fm-input fm-textarea" rows={2} maxLength={NO_RECEIPT_DETAIL_MAX} autoCapitalize="sentences"
            value={v.detail} onChange={(ev) => setV((x) => ({ ...x, detail: ev.target.value }))} placeholder={reason?.needsDetail ? 'Say why no receipt is needed' : 'Optional'} />
        </FormField>
      </FormSection>
      <FormSection title="Category">
        <FormField name="category" id="ccr-nr-category" label="Category" required error={submitted ? problems.category : ''}>
          <FormSearchPicker id="ccr-nr-category" value={v.category}
            onChange={(c) => setV((x) => ({ ...x, category: c, subcategory: defaultSubOf(offered.find((o) => o.name === c))?.name || '' }))}
            options={offered.map((c) => ({ value: c.name, label: c.active ? c.label : `${c.label} (hidden)`, keywords: c.label }))}
            placeholder="Choose a category" searchPlaceholder="Search categories" sheetTitle="Category" maxResults={200} keepInForm />
        </FormField>
        {subOptions.length ? (
          <FormField name="subcategory" id="ccr-nr-subcategory" label="Sub-category" required error={submitted ? problems.subcategory : ''}>
            <FormPicker id="ccr-nr-subcategory" value={v.subcategory} onChange={(s) => setV((x) => ({ ...x, subcategory: s }))} options={subOptions}
              placeholder="Choose the type" sheetTitle="Sub-category" keepInForm />
          </FormField>
        ) : null}
        {fields.customer && !many ? (
          <FormField name="customer" id="ccr-nr-customer" label="Customer" required error={submitted ? problems.customer : ''}>
            <FormSearchPicker id="ccr-nr-customer" value={v.customerId} selectedLabel={v.customerName}
              onChange={(id) => setV((x) => ({ ...x, customerId: id, customerName: customers.options.find((c) => c.value === id)?.label || '' }))}
              options={customerOptions} loading={customers.loading} placeholder="Choose the customer"
              searchPlaceholder="Search name, city or contact" sheetTitle="Customer" keepInForm />
          </FormField>
        ) : null}
        {fields.customer && many && submitted ? <div className="ccr-form-error" role="alert">{problems.customer}</div> : null}
        <FormField name="note" id="ccr-nr-note" label="Note" required={fields.note} error={submitted ? problems.note : ''}>
          <textarea id="ccr-nr-note" className="fm-input fm-textarea" rows={2} maxLength={500} autoCapitalize="sentences"
            value={v.note} onChange={(ev) => setV((x) => ({ ...x, note: ev.target.value }))} />
        </FormField>
      </FormSection>
    </FormModal>
  );
}
