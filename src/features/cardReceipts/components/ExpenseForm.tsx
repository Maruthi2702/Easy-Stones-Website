import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Camera, FileText, FileX, Plus, X } from 'lucide-react';
import BillCard, { type BillField, type BillValues } from './BillCard';
import ReceiptPreview from './ReceiptPreview';
import FormModal from '../../../components/shared/form/FormModal';
import { FormSection, FormField, FormPicker, FormSearchPicker } from '../../../components/shared/form/FormControls';
import type { FormOption } from '../../../components/shared/form/FormControls';
import { categoryText, isPdfUrl } from '../cardReceiptsView';
import { goToField } from '../../../components/shared/form/formFocus';
import { useCustomerOptions } from '../../../api/customerOptions';
import { compressImage, fileToBase64 } from '../../../utils/attachmentFiles';
import { duplicatePhotoLine, receiptFileProblem } from '../../../utils/receiptFile';
import { MAX_RECEIPT_FILES, billMismatchLine, centsText, cleanExpense, defaultSubOf, fieldsOf, mayStayIncomplete, typedBillMismatch, type ExpenseInput, type ExpenseProblems, type RepeatInfo } from '../../../utils/cardReceipts';
import { suggestCategory, type UsualCategory } from '../../../utils/merchantCategory';
import { NOT_ONE_PAYMENT_LINE, fillFromScan, scanIsEmpty, scanLine, type ReceiptScan, type ScanField } from '../../../utils/receiptScan';
import { SLOW_AFTER_MS, UPLOAD_TIMEOUT_MS, uploadFailLine } from '../uploadGuard';
import type { ExpenseBody, ScanWhat, UploadOptions, UploadResult } from '../cardReceiptsApi';
import { readingOf, startEarlyRead, type ScanAnswer } from '../readWhileUploading';
import { fingerprintOf } from '../receiptFingerprint';
import CardToggle from './CardToggle';
import RepeatLine from './RepeatLine';
import { lastCardFor, rememberCard } from '../cardChoice';
import type { AddableHolder, Card, Category, Expense } from '../types';

type Values = Required<Omit<ExpenseInput, 'recurring'>> & { recurring: boolean };

const blank = (today: string): Values => ({
  date: today, merchant: '', total: '', subtotal: '', fees: '', tax: '', tip: '', category: '', subcategory: '', customerId: '', customerName: '',
  attendees: [], purpose: '', note: '', recurring: false, receiptUrl: '', moreReceipts: [], lostReason: ''
});
const fromExpense = (e: Expense): Values => ({
  date: e.date, merchant: e.merchant, total: centsText(e.cents), subtotal: centsText(e.subtotalCents), fees: centsText(e.feesCents), tax: centsText(e.taxCents),
  tip: centsText(e.tipCents), category: e.category, subcategory: e.subcategory, customerId: e.customerId, customerName: e.customerName, attendees: e.attendees,
  purpose: e.purpose, note: e.note, recurring: e.recurring, receiptUrl: e.receiptUrl, moreReceipts: e.moreReceipts || [], lostReason: e.lostReason
});

const LABELS = { receipt: 'Receipt', lostReason: 'Why there’s no receipt', date: 'Date', merchant: 'Merchant', total: 'Total', subtotal: 'Subtotal', fees: 'Fees', tax: 'Tax', tip: 'Tip', category: 'Category', subcategory: 'Sub-category', customer: 'Customer', note: 'Note' };
/** The fields on the Bill details card; the rest are on the form itself. */
const BILL_FIELDS: readonly BillField[] = ['merchant', 'date', 'total', 'subtotal', 'fees', 'tax', 'tip'];
const isBillField = (k: string): k is BillField => (BILL_FIELDS as readonly string[]).includes(k);
const billOf = (v: Values): BillValues => ({ merchant: v.merchant, date: v.date, total: v.total, subtotal: v.subtotal, fees: v.fees, tax: v.tax, tip: v.tip });
const billErrorsOf = (p: ExpenseProblems): Partial<Record<BillField, string>> =>
  Object.fromEntries(Object.entries(p).filter(([k, v]) => isBillField(k) && v)) as Partial<Record<BillField, string>>;

export type ExpenseFormProps = {
  /** Editing this expense; absent to add one. */
  expense?: Expense | null;
  /** Start in "Lost receipt" (the phone's Lost receipt button). */
  startLost?: boolean;
  /** A photo or file already chosen in Add receipt's first step: uploaded and read as the form opens. */
  initialFile?: File | null;
  /** More files chosen with it in that step (2026-11-30): all for the same payment. They go up after the first and every file is read together. */
  initialMore?: File[];
  cardLabel: string;
  /** Every active card of the person; the Card choice shows with two or more. */
  cards?: Card[];
  /** With "Add receipts for others": the people a new receipt can be added for (their cards come with them). */
  holders?: AddableHolder[];
  /** Whose "last used card" is remembered on this device. */
  meId?: string;
  holderName: string;
  categories: Category[];
  today: string;
  /** Stores the file; `duplicate` in the answer is a receipt that already has this photo. */
  upload: (data: string, opts?: UploadOptions) => Promise<UploadResult>;
  /**
   * Reads an uploaded receipt, or several files of one payment together, or a photo from its bytes while it uploads
   * (src/routes/cardReceiptScan.ts); absent = no reading.
   */
  scan?: (what: ScanWhat) => Promise<{ scan: ReceiptScan }>;
  /** The person's usual category per merchant (src/utils/merchantCategory.ts); absent or failing = no suggestion. A new receipt only. */
  usualCategories?: () => Promise<{ usual: UsualCategory[] }>;
  onSave: (values: ExpenseBody) => Promise<unknown>;
  /** "Update the saved one" on a repeat: the receipt already saved (by id) takes this one's photo, total and category. Absent = not offered. */
  onMerge?: (savedId: string, values: ExpenseBody) => Promise<unknown>;
  onClose: () => void;
};

/**
 * Add / Edit receipt, on the form template (FORM_TEMPLATE.md), laid out like
 * Splitwise's bill screen (owner, 2026-11-20): the Bill details card (photo,
 * merchant, date, total, subtotal, fees, tax, tip — BillCard, edited in place since
 * 2026-12-09, option D of the "Bill details redesign" artifact), then the category (and
 * what that category asks for) and a note. There is no separate Edit bill details screen.
 *
 * The photo or PDF uploads the moment it's picked; Save sends its address.
 * There are no drafts (owner, 2026-11-26): the receipt (or a lost-receipt reason),
 * date, merchant, total, category and the category's own fields are all needed, and
 * a save that lacks any shows what's missing and goes nowhere. The same day
 * and total already saved asks "Save anyway?" first. After an upload, `scan`
 * reads the receipt and fills the fields that are still empty
 * (src/utils/receiptScan.ts); the card says which, so they get checked, and
 * when merchant or total are still blank the edit screen opens for them.
 */
export default function ExpenseForm({ expense, startLost = false, initialFile = null, initialMore = [], cardLabel, cards: ownCards = [], holders = [], meId = '', categories, today, upload, scan, usualCategories, onSave, onMerge, onClose }: ExpenseFormProps) {
  const editing = Boolean(expense);
  const start = useMemo(() => (expense ? fromExpense(expense) : blank(today)), [expense, today]);
  const [values, setValues] = useState<Values>(start);
  const [lost, setLost] = useState(Boolean(expense?.lostReason) || startLost);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  // A slow upload says so, can be cancelled and is stopped after UPLOAD_TIMEOUT_MS; a failed one keeps its file for Try again (audit R-03 / R-04).
  const [slow, setSlow] = useState(false);
  const [retry, setRetry] = useState<{ file: File; skipRead: boolean } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const stopReason = useRef<'' | 'timeout' | 'cancel'>('');
  const [serverError, setServerError] = useState('');
  // Whose receipt a new one is: the person's own when they have a card, else someone they pick.
  const forOthers = !expense && holders.length > 0;
  const [holderId, setHolderId] = useState(() => (ownCards.length || !forOthers ? meId : ''));
  const behalf = forOthers && holderId !== meId;
  const cards = behalf ? holders.find((h) => h.id === holderId)?.cards ?? [] : ownCards;
  const choosing = cards.length > 1;
  const [cardId, setCardId] = useState(() => expense?.cardId || lastCardFor(meId, cards));
  const pickHolder = (id: string) => {
    setHolderId(id);
    const list = id === meId ? ownCards : holders.find((h) => h.id === id)?.cards ?? [];
    setCardId(lastCardFor(id, list));
  };
  const chosenCard = cards.find((c) => c._id === cardId);
  const [serverProblems, setServerProblems] = useState<ExpenseProblems>({});
  const [repeat, setRepeat] = useState<RepeatInfo | null>(null);
  // Asks the Bill details card to open one field and put the cursor in it (a failed save, a reading that left it blank).
  const [focusBill, setFocusBill] = useState<{ field: BillField; n: number } | null>(null);
  // The receipt shown large at the top of the window while the details are checked or typed.
  const [viewing, setViewing] = useState(false);
  // Which of the payment's files the large view opens on (0 = the first).
  const [viewAt, setViewAt] = useState(0);
  // Uploading the other files of the same payment (a second invoice, the back of a receipt).
  const [addingMore, setAddingMore] = useState(false);
  // Reading the receipt after an upload, and what it filled in.
  const [reading, setReading] = useState(false);
  const [readLine, setReadLine] = useState('');
  // The photo just picked is already on a receipt (a warning; Save still works).
  const [dupLine, setDupLine] = useState('');
  // Several files read together and they look like different payments (a warning; Save still works).
  const [splitLine, setSplitLine] = useState('');
  // The person picked the category themselves: a later reading of all the files must not replace it.
  const [categoryConfirmed, setCategoryConfirmed] = useState(false);
  const confirmedRef = useRef(false);
  confirmedRef.current = categoryConfirmed;
  // The fields that still hold a value the reader filled in (never one the person typed or changed): a later reading of
  // all the files together may replace those, so the total read from page 1 alone gives way to the one from every page.
  const readerFilled = useRef<Set<ScanField>>(new Set());
  const readSeq = useRef(0);
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const fileRef = useRef<HTMLInputElement>(null);
  const moreRef = useRef<HTMLInputElement>(null);
  const customers = useCustomerOptions();
  // A known merchant starts on the category the person's earlier receipts from it went under (a new receipt only, and only for their
  // own: someone else's habits aren't theirs). It fills only an empty category, never one the person or the reader chose, and the
  // person can change it; nothing is saved by it.
  const [usual, setUsual] = useState<UsualCategory[]>([]);
  const [suggestedFor, setSuggestedFor] = useState<{ category: string; merchant: string } | null>(null);
  useEffect(() => {
    if (editing || !usualCategories) return;
    let live = true;
    usualCategories().then((r) => { if (live) setUsual(Array.isArray(r?.usual) ? r.usual : []); }).catch(() => { /* no suggestion; the form works as before */ });
    return () => { live = false; };
  }, [editing, usualCategories]);

  // A hidden category stays offered on the expense that already has it.
  const offered = categories.filter((c) => c.active || c.name === start.category);
  const category = offered.find((c) => c.name === values.category);
  const fields = fieldsOf(category, values.subcategory);
  const body: ExpenseBody = { ...values, ...(choosing ? { cardId } : {}), ...(behalf ? { onBehalfOf: holderId } : {}), receiptUrl: lost ? '' : values.receiptUrl, moreReceipts: lost ? [] : values.moreReceipts, lostReason: lost ? values.lostReason : '' };
  const check = cleanExpense(body, { today, categories: offered, currentSubcategory: start.subcategory, currentLostReason: expense?.lostReason || '', currentDate: expense?.date || '', refund: (expense?.cents ?? 0) < 0 });
  // No drafts (owner, 2026-11-26): what's missing blocks the save like any other problem, except on a statement row or
  // an Admin's charge that needs no receipt (`mayStayIncomplete`, the server's rule too).
  const lacking = expense && mayStayIncomplete(expense) ? {} : check.missing;
  const problems: ExpenseProblems = { ...lacking, ...check.problems, ...serverProblems };


  const set = (patch: Partial<Values>) => {
    for (const k of Object.keys(patch)) readerFilled.current.delete(k as ScanField); // a person's change is theirs, not the reader's
    setValues((v) => ({ ...v, ...patch }));
    setServerProblems({});
    setRepeat(null);
  };
  // Once the merchant has settled (typed, or read off the photo), start it on its usual category while that is still empty or still
  // the suggestion for the merchant typed before. A merchant with no history clears an earlier suggestion, never a chosen category.
  useEffect(() => {
    if (editing || behalf || categoryConfirmed || !usual.length) return;
    const timer = setTimeout(() => {
      const cur = valuesRef.current.category;
      if (cur && cur !== suggestedFor?.category) return; // the reader or the person chose it
      const hit = suggestCategory(usual, values.merchant, offered);
      if (!hit) {
        if (cur) { setValues((v) => ({ ...v, category: '', subcategory: '' })); setSuggestedFor(null); }
        return;
      }
      if (cur === hit.category) { setSuggestedFor({ category: hit.category, merchant: values.merchant.trim() }); return; }
      setValues((v) => ({ ...v, category: hit.category, subcategory: hit.subcategory || defaultSubOf(offered.find((o) => o.name === hit.category))?.name || '' }));
      setSuggestedFor({ category: hit.category, merchant: values.merchant.trim() });
    }, 400);
    return () => clearTimeout(timer);
  }, [values.merchant, usual, editing, behalf, categoryConfirmed]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = (Object.keys(start) as (keyof Values)[]).filter((k) => JSON.stringify(values[k]) !== JSON.stringify(start[k])).length
    + (lost !== (Boolean(expense?.lostReason) || startLost) ? 1 : 0);

  const openBill = (field: BillField) => setFocusBill((f) => ({ field, n: (f?.n ?? 0) + 1 }));

  /** Uploads the first file and reads it. Answers its address ('' when it didn't go up). `skipRead`: the caller reads every file together afterwards. */
  const pickFile = async (file: File | undefined, { skipRead = false }: { skipRead?: boolean } = {}): Promise<string> => {
    if (!file) return '';
    const wrong = receiptFileProblem(file);
    if (wrong) { setServerError(wrong); if (fileRef.current) fileRef.current.value = ''; return ''; }
    setUploading(true);
    setServerError('');
    setReadLine('');
    setDupLine('');
    setRetry(null);
    setSlow(false);
    stopReason.current = '';
    const ctl = new AbortController();
    abortRef.current = ctl;
    const slowTimer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    const stopTimer = setTimeout(() => { stopReason.current = 'timeout'; ctl.abort(); }, UPLOAD_TIMEOUT_MS);
    let url = '';
    let early: Promise<ScanAnswer> | null = null;
    try {
      // The fingerprint is of the file as picked, so the same photo chosen again matches (receiptFingerprint.ts).
      const [data, hash] = await Promise.all([
        file.type === 'application/pdf' ? fileToBase64(file) : compressImage(file, 2000, 0.8),
        fingerprintOf(file)
      ]);
      // Read while it uploads (readWhileUploading.ts): a lone file is read from its bytes as it is stored. With other files
      // already on the payment they are read together afterwards, so nothing starts early.
      if (!skipRead && !valuesRef.current.moreReceipts.length) early = startEarlyRead(scan, data);
      const res = await upload(data, { hash, except: expense?.id, signal: ctl.signal });
      url = res.url;
      setDupLine(duplicatePhotoLine(res.duplicate));
      set({ receiptUrl: url });
      setLost(false);
    } catch (err) {
      // Cancel is the person's own choice: no error, nothing kept. A timeout or a failure keeps the file for Try again.
      const why = stopReason.current as '' | 'timeout' | 'cancel';
      if (why !== 'cancel') {
        setServerError(uploadFailLine(err, why === 'timeout'));
        setRetry({ file, skipRead });
      }
    } finally {
      clearTimeout(slowTimer);
      clearTimeout(stopTimer);
      abortRef.current = null;
      setSlow(false);
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
    if (!url || skipRead) return url;
    if (scan) readReceipt([url, ...valuesRef.current.moreReceipts], file.type !== 'application/pdf', { early });
    else askForDetails(valuesRef.current, file.type !== 'application/pdf');
    return url;
  };

  const cancelUpload = () => { stopReason.current = 'cancel'; abortRef.current?.abort(); };
  const retryUpload = () => { if (retry) pickFile(retry.file, { skipRead: retry.skipRead }); };
  // Closing the form stops an upload still going.
  useEffect(() => () => { stopReason.current = 'cancel'; abortRef.current?.abort(); }, []);

  /**
   * More files for the same payment: each goes up the moment it is picked, like the first, and is warned about if another
   * receipt already has it. They are not read (the first file fills the details) and nothing here changes the total.
   */
  const addMore = async (list: ArrayLike<File> | null, { first }: { first?: string } = {}) => {
    const picked = Array.from(list || []);
    if (moreRef.current) moreRef.current.value = '';
    if (!picked.length) return;
    const room = MAX_RECEIPT_FILES - 1 - valuesRef.current.moreReceipts.length;
    if (room <= 0) { setServerError(`A receipt can have up to ${MAX_RECEIPT_FILES} files.`); return; }
    setAddingMore(true);
    setServerError('');
    const warnings: string[] = [];
    // Every file of the payment once the new ones are in, the first first: read together afterwards.
    // `first`: the first file was only just uploaded (the form may not have re-rendered with it yet).
    const together = [first ?? valuesRef.current.receiptUrl, ...valuesRef.current.moreReceipts];
    const before = together.length;
    let skipped = Math.max(0, picked.length - room);
    for (const file of picked.slice(0, room)) {
      const wrong = receiptFileProblem(file);
      if (wrong) { setServerError(wrong); skipped = 0; continue; }
      try {
        const [data, hash] = await Promise.all([
          file.type === 'application/pdf' ? fileToBase64(file) : compressImage(file, 2000, 0.8),
          fingerprintOf(file)
        ]);
        const res = await upload(data, { hash, except: expense?.id });
        const line = duplicatePhotoLine(res.duplicate);
        if (line) warnings.push(line);
        setValues((v) => (v.moreReceipts.includes(res.url) || v.receiptUrl === res.url ? v : { ...v, moreReceipts: [...v.moreReceipts, res.url] }));
        if (!together.includes(res.url)) together.push(res.url);
        setServerProblems({});
      } catch (err) {
        setServerError((err as Error).message || 'Could not upload the file. Try again.');
      }
    }
    if (warnings.length) setDupLine(warnings[0]!);
    if (skipped) setServerError(`A receipt can have up to ${MAX_RECEIPT_FILES} files, so ${skipped} ${skipped === 1 ? 'was' : 'were'} left out.`);
    setAddingMore(false);
    // Read all the files together so the total is for the whole payment, not just the first page.
    // Opened with several files: the first was not read on its own, so read them all now, even if only one made it up.
    if (scan && (together.length > before || first)) readReceipt(together, false, { replace: true });
    else if (!scan && first) askForDetails(valuesRef.current, false);
  };
  const removeMore = (url: string) => { set({ moreReceipts: valuesRef.current.moreReceipts.filter((u) => u !== url) }); setSplitLine(''); setViewing(false); };
  /** The payment's files, the first first. */
  const allFiles = lost ? [] : [values.receiptUrl, ...values.moreReceipts].filter(Boolean);

  // The file chosen in the first step goes up as soon as the form is on screen (once, even if React re-runs the effect).
  const startedWith = useRef<File | null>(null);
  useEffect(() => {
    if (!initialFile || startedWith.current === initialFile) return;
    startedWith.current = initialFile;
    if (!initialMore.length) { pickFile(initialFile); return; }
    // Several files: the first goes up, then the rest, then all of them are read together once.
    (async () => {
      const url = await pickFile(initialFile, { skipRead: true });
      if (url) await addMore(initialMore, { first: url });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFile]);

  // Nothing read (or reading is off): open the merchant / total on the card, with the photo large to type from.
  const askForDetails = (now: Values, image: boolean) => {
    if (now.merchant.trim() && now.total.trim()) return;
    if (image) setViewing(true);
    openBill(now.merchant.trim() ? 'total' : 'merchant');
  };

  // Fills only the fields still empty when the answer comes back, so nothing typed meanwhile is lost.
  // A newer photo's reading wins over an older one still on its way.
  // `urls` is every file of the payment, the first first: with more than one they are read together, once, for the whole
  // payment. `replace` lets that reading overwrite what an earlier reading filled in (never what a person typed).
  // `early`: the reading started while the file uploaded (one file only); the stored file is read if it fails.
  const readReceipt = async (urls: string[], image: boolean, { replace = false, early = null }: { replace?: boolean; early?: Promise<ScanAnswer> | null } = {}) => {
    const seq = ++readSeq.current;
    setReading(true);
    let after = valuesRef.current;
    try {
      const { scan: read } = urls.length > 1 ? await scan!(urls) : await readingOf(early, () => scan!(urls[0]!));
      if (seq !== readSeq.current) return;
      if (!read.isReceipt) { setReadLine('This doesn’t look like a receipt. Check the photo.'); return; }
      setSplitLine(urls.length > 1 && read.onePayment === false ? NOT_ONE_PAYMENT_LINE : '');
      const replaceable = replace ? [...readerFilled.current].filter((f) => f !== 'category' || !confirmedRef.current) : [];
      const { values: next, filled } = fillFromScan(valuesRef.current, read, { startDate: editing ? '' : today, replaceable, defaultSub: (c) => defaultSubOf(offered.find((o) => o.name === c))?.name || '' });
      if (filled.length) {
        // Only the fields the reading filled are written, never the whole snapshot: a file added since would be wiped by it.
        const patch = Object.fromEntries(filled.map((f) => [f, next[f]])) as Partial<Values>;
        if (filled.includes('category')) patch.subcategory = next.subcategory;
        setValues((v) => ({ ...v, ...patch })); setServerProblems({}); setRepeat(null);
        filled.forEach((f) => readerFilled.current.add(f));
        after = { ...valuesRef.current, ...patch };
      }
      setReadLine(scanIsEmpty(read) ? 'Couldn’t read the details. Type them in.' : scanLine(filled, urls.length) || 'Couldn’t read the details. Type them in.');
    } catch (err) {
      // 503 = reading isn't set up on this server: say nothing, the form works as before.
      if (seq === readSeq.current && (err as { status?: number }).status !== 503) setReadLine('Couldn’t read the details. Type them in.');
    } finally {
      if (seq === readSeq.current) {
        setReading(false);
        askForDetails(after, image);
      }
    }
  };

  const submit = async (confirmRepeat = false) => {
    setSubmitted(true);
    if (forOthers && !holderId) { setServerError('Choose whose receipt this is.'); return; }
    // What was typed wrong comes first (the bill details), then what is still missing.
    const keys = Object.keys(LABELS) as (keyof typeof LABELS)[];
    const first = keys.find((k) => check.problems[k as keyof ExpenseProblems] || serverProblems[k as keyof ExpenseProblems])
      ?? keys.find((k) => problems[k as keyof ExpenseProblems]);
    // A problem in the bill details is fixed on the Bill details card.
    if (first && isBillField(first)) { openBill(first); return; }
    if (first) { goToField(first); return; }
    setSaving(true);
    setServerError('');
    try {
      await onSave({ ...body, ...(confirmRepeat ? { confirmRepeat: true } : {}) });
      if (choosing && !editing) rememberCard(behalf ? holderId : meId, cardId);
    } catch (err) {
      const e = err as Error & { problems?: ExpenseProblems; repeat?: RepeatInfo | null };
      const fromServer = e.problems && typeof e.problems === 'object' ? e.problems : {};
      setServerProblems(fromServer);
      setRepeat(e.repeat || null);
      setServerError(e.message);
      setSaving(false);
      const billProblem = BILL_FIELDS.find((k) => fromServer[k]);
      if (billProblem) openBill(billProblem);
    }
  };

  /** "Update the saved one": the same checks as a save, then the saved receipt takes this one's photo, total and category. */
  const updateSaved = async (savedId: string) => {
    if (!onMerge) return;
    setSaving(true);
    setServerError('');
    try {
      await onMerge(savedId, body);
    } catch (err) {
      const e = err as Error & { status?: number };
      // Refused (approved since, or changed): the line stays, without the Update button.
      setRepeat((r) => (r && e.status === 409 ? { ...r, canMerge: false } : r));
      setServerError(e.message);
      setSaving(false);
    }
  };

  const categoryOptions = offered.map((c) => ({ value: c.name, label: c.active ? c.label : `${c.label} (hidden)`, keywords: c.label }));
  // The category's types: the shown ones, plus the one this expense already has if it was hidden since.
  const subOptions: FormOption[] = (category?.subcategories || [])
    .filter((s) => s.active || s.name === start.subcategory)
    .map((s) => ({ value: s.name, label: s.active ? s.label : `${s.label} (hidden)`, keywords: s.label }));
  const customerOptions = useMemo(() => customers.options.map((o) => ({ value: o.value, label: o.label, description: o.description, keywords: o.keywords })), [customers.options]);
  const cardNote = reading ? 'Reading the receipt…' : readLine;

  // The photo slot: take one when there is none, else see it large (a PDF too, drawn here).
  const onPhoto = () => {
    if (!values.receiptUrl || lost) { fileRef.current?.click(); return; }
    setViewAt(0);
    setViewing((v) => !v);
  };
  const openFile = (index: number) => { setViewAt(index); setViewing(true); };

  return (
    <FormModal
      title={editing ? <>Edit receipt <span className="fm-title-sub">· {expense?.merchant}</span></> : <>Add receipt <span className="fm-title-sub">· {chosenCard?.label || cardLabel}</span></>}
      size="m"
      onClose={onClose}
      onSubmit={() => submit(false)}
      submitLabel="Send for approval"
      saving={saving}
      submitDisabled={uploading || reading || (editing && !dirty)}
      dirtyCount={dirty}
      discardTitle={editing ? 'Discard your changes?' : 'Discard this receipt?'}
      errors={submitted ? problems : {}}
      showErrors={submitted}
      fieldLabels={LABELS}
    >
      {serverError ? (
        <div className="ccr-form-error" role="alert">
          {repeat
            ? <><RepeatLine repeat={repeat} />
              {onMerge && repeat.canMerge ? <button type="button" className="fm-btn fm-btn-small fm-btn-primary" onClick={() => { updateSaved(repeat.id); }} disabled={saving}>Update the saved one</button> : null}
              <button type="button" className="fm-btn fm-btn-small" onClick={() => { submit(true); }} disabled={saving}>Save anyway</button></>
            : serverError}
        </div>
      ) : null}

      {viewing && !lost && values.receiptUrl
        ? <ReceiptPreview key={viewAt} url={values.receiptUrl} files={allFiles} startAt={viewAt} onClose={() => setViewing(false)} />
        : null}

      {/* One file picker for both screens, and one for the payment's other files. */}
      <input ref={fileRef} type="file" accept="image/*,application/pdf" hidden onChange={(e) => pickFile(e.target.files?.[0])} />
      <input ref={moreRef} type="file" accept="image/*,application/pdf" multiple hidden onChange={(e) => addMore(e.target.files)} />

      <>
          {forOthers ? (
            <FormSection>
              <FormField name="holder" id="ccr-holder" label="Receipt for" required error={submitted && !holderId ? 'Choose whose receipt this is' : ''}>
                <FormSearchPicker id="ccr-holder" value={holderId} onChange={pickHolder} keepInForm
                  options={[
                    ...(ownCards.length ? [{ value: meId, label: 'Me', description: ownCards[0]?.label }] : []),
                    ...holders.filter((h) => h.id !== meId).map((h) => ({ value: h.id, label: h.name, description: h.cards.map((c) => c.label).join(' · ') }))
                  ]}
                  placeholder="Choose a cardholder" searchPlaceholder="Type a name" sheetTitle="Receipt for" selectedLabel={holderId === meId ? 'Me' : holders.find((h) => h.id === holderId)?.name || ''} />
              </FormField>
              {behalf ? <p className="ccr-remind-note">Saved to {holders.find((h) => h.id === holderId)?.name}’s card and theirs to edit; the history says you added it.</p> : null}
            </FormSection>
          ) : null}
          <FormSection>
            <FormField name="receipt" id="ccr-file-btn" label="Bill details" error={submitted ? problems.receipt : ''}>
              <BillCard {...billOf(values)} savedDate={expense?.date || ''} receiptUrl={lost ? '' : values.receiptUrl} lost={lost} uploading={uploading} reading={reading} note={reading ? '' : cardNote} noteTone={!reading && readLine ? 'check' : undefined}
                viewingLarge={viewing} onPhoto={onPhoto} today={today} errors={submitted ? billErrorsOf(problems) : {}} set={set} fromBank={expense?.status === 'missing'} focusRequest={focusBill}
                warnings={[lost ? '' : dupLine, lost ? '' : splitLine]}>
                {uploading ? (
                  <div className="ccr-up-line" role="status">
                    <span>{slow ? 'Slow connection: still sending…' : 'Sending your photo…'}</span>
                    <button type="button" className="ccr-btn" onClick={cancelUpload}>Cancel</button>
                  </div>
                ) : null}
                {!uploading && retry && !lost ? (
                  <div className="ccr-up-line is-fail">
                    <span>Your photo is kept.</span>
                    <button type="button" className="ccr-btn gold" onClick={retryUpload}>Try again</button>
                  </div>
                ) : null}
                <div className="ccr-bill-links">
                  {!lost ? (
                    <>
                      <button id="ccr-file-btn" type="button" className="ccr-textbtn" onClick={() => fileRef.current?.click()} disabled={uploading}>
                        {values.receiptUrl ? <ArrowLeftRight size={15} aria-hidden="true" /> : <Camera size={15} aria-hidden="true" />}{values.receiptUrl ? 'Replace photo' : 'Take photo or choose file'}
                      </button>
                      {values.receiptUrl && values.moreReceipts.length + 1 < MAX_RECEIPT_FILES ? (
                        <button type="button" className="ccr-textbtn" onClick={() => moreRef.current?.click()} disabled={uploading || addingMore}>
                          <Plus size={15} aria-hidden="true" />{addingMore ? 'Uploading…' : 'Add another file'}
                        </button>
                      ) : null}
                      <button type="button" className="ccr-textbtn is-quiet" onClick={() => setLost(true)} disabled={uploading}><FileX size={15} aria-hidden="true" />I lost it</button>
                    </>
                  ) : (
                    <button type="button" className="ccr-textbtn" onClick={() => setLost(false)}>Found it? Upload the receipt instead</button>
                  )}
                </div>
                {/* The payment's other files: a chip each (open / remove). */}
                {!lost && values.receiptUrl && values.moreReceipts.length ? (
                  <div className="ccr-files">
                    <ul className="ccr-files-list" aria-label="Other files for this payment">
                      {values.moreReceipts.map((url, i) => (
                        <li key={url}>
                          <button type="button" className="ccr-file-chip" onClick={() => openFile(i + 1)}>
                            <FileText size={14} aria-hidden="true" />File {i + 2}{isPdfUrl(url) ? ' · PDF' : ''}
                          </button>
                          <button type="button" className="ccr-file-x" aria-label={`Remove file ${i + 2}`} onClick={() => removeMore(url)} disabled={addingMore}><X size={14} aria-hidden="true" /></button>
                        </li>
                      ))}
                    </ul>
                    {values.moreReceipts.length + 1 >= MAX_RECEIPT_FILES ? <span className="ccr-sub">{MAX_RECEIPT_FILES} files is the most for one payment.</span> : null}
                  </div>
                ) : null}
              </BillCard>
            </FormField>
            {lost ? (
              <FormField name="lostReason" id="ccr-lost" label="Why there’s no receipt" required error={submitted ? (problems.lostReason || problems.receipt) : ''}>
                <textarea id="ccr-lost" className="fm-input fm-textarea" rows={3} maxLength={500} autoCapitalize="sentences"
                  value={values.lostReason} onChange={(e) => set({ lostReason: e.target.value })} />
              </FormField>
            ) : null}
          </FormSection>

          {choosing ? (
            <FormSection>
              <CardToggle cards={cards} value={cardId} onChange={setCardId} lastId={lastCardFor(meId, cards)} error={submitted ? problems.card : ''} />
            </FormSection>
          ) : null}

          <FormSection>
            <FormField name="category" id="ccr-category" label="Category" required error={(submitted ? problems.category : '') || (submitted ? check.missing.category : '')}>
              <FormSearchPicker id="ccr-category" value={values.category}
                onChange={(c) => { setCategoryConfirmed(true); set({ category: c, subcategory: defaultSubOf(offered.find((o) => o.name === c))?.name || '' }); }} options={categoryOptions}
                placeholder="Choose a category" searchPlaceholder="Search categories" sheetTitle="Category" maxResults={200} error={submitted ? problems.category : ''} keepInForm />
            </FormField>
            {suggestedFor && !categoryConfirmed && values.category === suggestedFor.category ? <span className="ccr-sub">Filled in from your earlier {suggestedFor.merchant} receipts.</span> : null}
            {subOptions.length ? (
              <FormField name="subcategory" id="ccr-subcategory" label="Sub-category" required error={(submitted ? problems.subcategory : '') || (submitted ? check.missing.subcategory : '')}>
                <FormPicker id="ccr-subcategory" value={values.subcategory} onChange={(s) => set({ subcategory: s })} options={subOptions}
                  placeholder="Choose the type" sheetTitle="Sub-category" error={submitted ? problems.subcategory : ''} keepInForm />
              </FormField>
            ) : null}
            {fields.customer ? (
              <FormField name="customer" id="ccr-customer" label="Customer" required error={submitted ? check.missing.customer : ''}>
                <FormSearchPicker id="ccr-customer" value={values.customerId} selectedLabel={values.customerName}
                  onChange={(id) => set({ customerId: id, customerName: customers.options.find((c) => c.value === id)?.label || '' })}
                  options={customerOptions} loading={customers.loading} placeholder="Choose the customer"
                  searchPlaceholder="Search name, city or contact" sheetTitle="Customer" keepInForm />
              </FormField>
            ) : null}
            {fields.recurring ? (
              <label className="ccr-check"><input type="checkbox" checked={values.recurring} onChange={(e) => set({ recurring: e.target.checked })} /> Recurring every month</label>
            ) : null}
            <FormField name="note" id="ccr-note" label="Note" required={fields.note} error={submitted ? check.missing.note : ''}>
              <textarea id="ccr-note" className="fm-input fm-textarea" rows={2} maxLength={500} autoCapitalize="sentences" placeholder="Anything the approver should know" value={values.note} onChange={(e) => set({ note: e.target.value })} />
            </FormField>
          </FormSection>
      </>
    </FormModal>
  );
}
