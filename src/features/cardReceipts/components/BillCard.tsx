import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Camera, Check, ChevronDown, FileText, Maximize2, Pencil } from 'lucide-react';
import { FormField } from '../../../components/shared/form/FormControls';
import { goToField } from '../../../components/shared/form/formFocus';
import { DatePicker } from '../../../components/shared/calendar/Calendar';
import { billMismatchLine, earliestDay, formatMoney, parseCents, typedBillMismatch, usDate } from '../../../utils/cardReceipts';
import { isPdfUrl } from '../cardReceiptsView';
import WarnLines from './WarnLines';

export type BillValues = { merchant: string; date: string; total: string; subtotal: string; fees: string; tax: string; tip: string };
export type BillField = keyof BillValues;

const money = (typed: string) => {
  const cents = parseCents(typed);
  return cents == null ? '' : Number.isNaN(cents) ? typed : formatMoney(cents);
};

const PARTS: { key: 'subtotal' | 'fees' | 'tax' | 'tip'; label: string }[] = [
  { key: 'subtotal', label: 'Subtotal' },
  { key: 'fees', label: 'Fees' },
  { key: 'tax', label: 'Tax' },
  { key: 'tip', label: 'Tip' }
];

type Props = BillValues & {
  receiptUrl: string;
  /** "I lost the receipt": no photo, a receipt icon instead. */
  lost: boolean;
  uploading: boolean;
  /** The AI is reading the photo: the fields pulse instead of showing values, and nothing can be typed over them. */
  reading?: boolean;
  /** What the reading filled in ("Check them"). Not shown while it is still reading. */
  note: string;
  /** 'check': what was read off the receipt, in the normal text colour (not red) so it gets looked at. */
  noteTone?: 'check';
  viewingLarge: boolean;
  /** Checks that don't stop a save: the same photo twice, files that look like different payments. */
  warnings?: readonly string[];
  /** The latest day a receipt can carry (the branch's today). */
  today: string;
  /** The day the saved receipt already carries, so a picker for an older one still shows it (the lower bound is a year back). */
  savedDate?: string;
  /** What is wrong with each field, shown once a save was tried. */
  errors?: Partial<Record<BillField, string>>;
  set: (patch: Partial<BillValues>) => void;
  /** A Missing receipt row: the bank's day and total stand, so they can't be changed here (review B10). */
  fromBank?: boolean;
  /** Ask the card to open the editor of one field and put the cursor in it (a failed save, a reading that left it blank). */
  focusRequest?: { field: BillField; n: number } | null;
  /** The photo slot: take / choose a photo when there is none, else show it large. */
  onPhoto: () => void;
  /** The receipt's actions row (Replace photo, Add another file, I lost it), drawn inside the card under the details. */
  children?: ReactNode;
};

/**
 * The "Bill details" card at the top of Add / Edit receipt — option D of the
 * claude.ai artifact "Bill details redesign" (owner's pick, 2026-12-09): a tall
 * photo on the left with "View receipt", and on the right the merchant (pencil
 * to change it), the date (the shared calendar), and a Total row that opens to
 * the total with the subtotal, fees, tax and tip. Everything is edited here, in
 * place — there is no separate Edit screen. The receipt's actions go under it.
 */
export default function BillCard({
  merchant, date, total, subtotal, fees, tax, tip, receiptUrl, lost, uploading, reading = false, note, noteTone, viewingLarge,
  warnings = [], today, savedDate = '', errors = {}, set, fromBank = false, focusRequest = null, onPhoto, children
}: Props) {
  const values: BillValues = { merchant, date, total, subtotal, fees, tax, tip };
  const busy = uploading || reading;
  const [editMerchant, setEditMerchant] = useState(false);
  const mismatch = typedBillMismatch(values);
  // The Total row starts closed (owner, 2026-12-10: the parts are rarely needed and made the card tall). It is open
  // only when there is something to type or fix: no total yet, parts that don't add up, or a field error.
  const [totalOpen, setTotalOpen] = useState(() => !money(total));
  const merchantRef = useRef<HTMLInputElement>(null);
  const latest = useRef({ total, mismatch });
  latest.current = { total, mismatch };

  // A reading or an upload puts the name back to read-only (or to the empty box when it found nothing).
  useEffect(() => { if (busy) setEditMerchant(false); }, [busy]);
  // When a reading or upload finishes, the row opens only if the total is still missing or doesn't add up.
  useEffect(() => { if (!busy) setTotalOpen(!money(latest.current.total) || Boolean(latest.current.mismatch)); }, [busy]);
  // Something to fix opens it (never closes it, so it can't shut while someone is typing in it).
  const partsError = Boolean(errors.total || errors.subtotal || errors.fees || errors.tax || errors.tip);
  const parts = Boolean(mismatch);
  useEffect(() => { if (partsError || parts) setTotalOpen(true); }, [partsError, parts]);

  useEffect(() => {
    if (!focusRequest) return;
    if (focusRequest.field === 'merchant') setEditMerchant(true);
    else if (focusRequest.field !== 'date') setTotalOpen(true);
    const t = setTimeout(() => goToField(focusRequest.field), 60);
    return () => clearTimeout(t);
  }, [focusRequest]);

  const totalText = money(total);
  const totalBad = Boolean(errors.total) || Boolean(mismatch);
  const totalNote = errors.total || (mismatch ? `Parts add up to ${formatMoney(mismatch.sum)}. Check the total.` : '');
  const merchantShown = merchant.trim();
  const showMerchantInput = editMerchant || !merchantShown || Boolean(errors.merchant);
  const hasPhoto = Boolean(receiptUrl) && !lost;

  const photoLabel = hasPhoto ? (isPdfUrl(receiptUrl) ? 'View the PDF receipt large' : 'View the receipt large') : 'Take a photo or choose a file';

  return (
    <div className="ccr-bill">
      <div className="ccr-bd">
        <div className="ccr-bd-photo">
          <button type="button" className="ccr-bd-thumb" onClick={onPhoto} disabled={uploading} aria-label={photoLabel} aria-expanded={hasPhoto ? viewingLarge : undefined}>
            {hasPhoto
              ? (isPdfUrl(receiptUrl) ? <span className="ccr-bill-pdf">PDF</span> : <img src={receiptUrl} alt="" />)
              : (lost ? <FileText size={24} aria-hidden="true" /> : <Camera size={24} aria-hidden="true" />)}
          </button>
          {hasPhoto ? (
            <button type="button" className="ccr-bd-view" onClick={onPhoto} disabled={uploading}>
              <Maximize2 size={13} aria-hidden="true" /><span className="ccr-bd-view-long">View receipt</span><span className="ccr-bd-view-short">View</span>
            </button>
          ) : null}
        </div>

        {busy ? (
          <div className="ccr-bd-col" role="status">
            <span className="ccr-sk" style={{ width: 150, height: 18 }} aria-hidden="true" />
            <div className="ccr-bill-sub is-reading"><span className="ccr-spin" aria-hidden="true" />{uploading ? 'Uploading…' : 'Reading your receipt…'}</div>
            <span className="ccr-sk ccr-sk-field" aria-hidden="true" />
            <span className="ccr-sk ccr-sk-field" aria-hidden="true" />
            <span className="ccr-sk ccr-sk-field is-short" aria-hidden="true" />
          </div>
        ) : (
          <div className="ccr-bd-col">
            {showMerchantInput ? (
              <FormField name="merchant" id="ccr-merchant" label="Merchant" required error={errors.merchant}>
                <input ref={merchantRef} id="ccr-merchant" className="fm-input" autoComplete="off" maxLength={80} placeholder="Where you paid" value={merchant}
                  onChange={(e) => { setEditMerchant(true); set({ merchant: e.target.value }); }}
                  onBlur={() => setEditMerchant(false)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); } }} />
              </FormField>
            ) : (
              <button type="button" className="ccr-bd-name" onClick={() => { setEditMerchant(true); setTimeout(() => merchantRef.current?.focus(), 0); }} aria-label={`Merchant ${merchantShown}. Change it`}>
                <span>{merchantShown}</span><Pencil size={15} aria-hidden="true" />
              </button>
            )}

            <FormField name="date" id="ccr-date" label="Date" required error={errors.date}>
              {fromBank ? <div className="ccr-ro" id="ccr-date">{usDate(date)}</div> : (
                <DatePicker id="ccr-date" value={date} min={earliestDay(today, savedDate)} max={today} today={today} onChange={(d) => set({ date: d })} error={errors.date} sheetTitle="Date" />)}
            </FormField>
            {fromBank ? <p className="ccr-sub" role="note">The date and total come from the bank’s statement, so they can’t be changed here.</p> : null}

            <button type="button" className={`ccr-bd-line${totalBad ? ' is-warn' : ''}`} onClick={() => setTotalOpen((o) => !o)} aria-expanded={totalOpen} aria-controls="ccr-bd-parts">
              <span className="ccr-bd-dot" aria-hidden="true">{totalBad ? <AlertTriangle size={11} /> : <Check size={12} strokeWidth={3} />}</span>
              <span className="ccr-bd-line-text">
                <span className="ccr-bd-line-label">Total</span>
                <span className="ccr-bd-line-value">{totalText || '—'}</span>
                {totalNote && !totalOpen ? <span className="ccr-bd-line-note">{totalNote}</span> : null}
              </span>
              <ChevronDown size={18} className={`ccr-bd-chev${totalOpen ? ' is-up' : ''}`} aria-hidden="true" />
            </button>

            {totalOpen ? (
              <div className="ccr-bd-parts" id="ccr-bd-parts">
                <FormField name="total" id="ccr-total" label="Total" required error={errors.total}>
                  {fromBank ? <div className="ccr-ro" id="ccr-total">${total}</div> : (
                    <div className="ccr-money"><span aria-hidden="true">$</span>
                      <input id="ccr-total" className="fm-input" inputMode="decimal" autoComplete="off" placeholder="0.00" value={total} onChange={(e) => set({ total: e.target.value })} />
                    </div>)}
                </FormField>
                <div className="ccr-bd-grid">
                  {PARTS.map(({ key, label }) => (
                    <FormField key={key} name={key} id={`ccr-${key}`} label={label} error={errors[key]}>
                      <div className="ccr-money"><span aria-hidden="true">$</span>
                        <input id={`ccr-${key}`} className="fm-input" inputMode="decimal" autoComplete="off" placeholder="0.00" value={values[key]} onChange={(e) => set({ [key]: e.target.value })} />
                      </div>
                    </FormField>
                  ))}
                </div>
                <WarnLines lines={[billMismatchLine(mismatch)]} />
              </div>
            ) : null}
          </div>
        )}
      </div>

      {note && !busy ? <p className={`ccr-bill-note${noteTone === 'check' ? ' is-check' : ''}`} aria-live="polite">{note}</p> : null}
      <WarnLines lines={warnings} />
      {children ? <div className="ccr-bd-actions">{children}</div> : null}
    </div>
  );
}
