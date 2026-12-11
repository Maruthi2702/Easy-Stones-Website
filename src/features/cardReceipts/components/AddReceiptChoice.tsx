import { useEffect, useRef, useState } from 'react';
import { Camera, ChevronRight, FileX, Layers, ReceiptText, Upload } from 'lucide-react';
import FormModal from '../../../components/shared/form/FormModal';
import BottomDrawer from './BottomDrawer';
import useIsPhone from '../../../components/shared/form/useIsPhone';
import { receiptFileProblem } from '../../../utils/receiptFile';
import { MAX_RECEIPT_FILES } from '../../../utils/cardReceipts';

type Props = {
  onCamera: () => void;
  /** "I lost it" — opens the form on the lost-receipt reason. Also offered by Upload receipt on an existing expense (2026-12-10). */
  onLost?: () => void;
  /** The window's title; "Add receipt" unless it is attaching a photo to an expense that already exists. */
  title?: string;
  /** Add several receipts at once (Accounting and Admins); absent = no such option. */
  onSeveral?: () => void;
  /** "No receipt needed" (Accounting's decision, the `mark_no_receipt` switch, 2026-12-11); absent = nobody else sees the option. */
  onNoReceipt?: () => void;
  /**
   * One or more photos / files were chosen, dropped or pasted (2026-11-30: several are for the same payment — the first is
   * the receipt, the rest go with it). Each has been checked for type and size; at most `MAX_RECEIPT_FILES`.
   */
  onFiles: (files: File[]) => void;
  onClose: () => void;
};

/**
 * Add receipt, step one: how to add it (owner's design, 2026-11-21, claude.ai
 * artifact "Receipt capture flow"). The round camera opens this — Open Camera,
 * Upload (a photo or a PDF — one button since 2026-11-26), Lost Receipt — as a size-S form (✕, no footer). Each
 * then leads into the same Add receipt form: a camera shot, a picked photo or file
 * arrives as `initialFile`, Lost Receipt opens it on the lost-receipt reason.
 * On a phone (2026-11-25, claude.ai artifact "Add receipt on a phone", "A as a drawer") it is a bottom
 * drawer over the dimmed page: one gold Take a photo card, one Upload row, Lost receipt
 * under "No receipt?", Add several under "For accounting". Same handlers; desktop keeps its list.
 * Desktop also takes a dropped or pasted file. A wrong file type is refused here, in the
 * window, before anything uploads.
 */
export default function AddReceiptChoice({ onCamera, onLost, title = 'Add receipt', onSeveral, onNoReceipt, onFiles, onClose }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState('');
  const [over, setOver] = useState(false);
  const isPhone = useIsPhone();

  // Several files can be picked, dropped or pasted at once. Nothing goes on if any one is the wrong kind or too big,
  // or there are too many: the message says which, and the person picks again.
  const take = (list: ArrayLike<File> | null | undefined) => {
    const picked = Array.from(list ?? []);
    if (!picked.length) return;
    if (picked.length > MAX_RECEIPT_FILES) { setProblem(`A receipt can have up to ${MAX_RECEIPT_FILES} files. Pick fewer.`); return; }
    for (const file of picked) {
      const why = receiptFileProblem(file);
      if (why) { setProblem(picked.length > 1 ? `${file.name}: ${why}` : why); return; }
    }
    onFiles(picked);
  };

  // Ctrl/⌘+V: copied screenshots, photos or PDF files go the same way as dropped ones.
  const takeRef = useRef(take);
  takeRef.current = take;
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []);
      const usable = files.filter((f) => f.type === 'application/pdf' || f.type.startsWith('image/'));
      const chosen = usable.length ? usable : files.slice(0, 1);
      if (!chosen.length) return;
      e.preventDefault();
      takeRef.current(chosen);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, []);

  // One picker for a photo or a PDF (2026-11-26): the old Upload Photo took images only, so Upload File
  // already did everything it did — and on an iPhone this same picker offers Photo Library, Take Photo and Files.
  const inputs = (
    <input ref={fileRef} type="file" accept="application/pdf,image/*" multiple hidden onChange={(e) => { take(e.target.files); e.target.value = ''; }} />
  );

  if (isPhone) {
    return (
      <BottomDrawer title={title} onClose={onClose}>
        <div className="ccr-choice ccr-choice-phone">
          {problem ? <div className="ccr-form-error" role="alert">{problem}</div> : null}

          <button type="button" className="ccr-choice-hero" onClick={onCamera}>
            <span className="ccr-choice-hero-icon"><Camera size={30} aria-hidden="true" /></span>
            <span className="ccr-choice-hero-text"><b>Take a photo</b><small>Lay it flat in good light. We read the details for you.</small></span>
          </button>

          <button type="button" className="ccr-choice-row" onClick={() => fileRef.current?.click()}>
            <span className="ccr-choice-icon"><Upload size={22} aria-hidden="true" /></span>
            <span className="ccr-choice-text"><b>Upload</b><small>A photo or PDF · several is fine</small></span>
            <ChevronRight size={20} className="ccr-choice-chev" aria-hidden="true" />
          </button>

          {onLost ? (
            <>
              <div className="ccr-choice-label">No receipt?</div>
              <button type="button" className="ccr-choice-row" onClick={onLost}>
                <span className="ccr-choice-icon"><FileX size={22} aria-hidden="true" /></span>
                <span className="ccr-choice-text"><b>Lost receipt</b><small>Say why and enter the details</small></span>
                <ChevronRight size={20} className="ccr-choice-chev" aria-hidden="true" />
              </button>
            </>
          ) : null}

          {onNoReceipt ? (
            <>
              <div className="ccr-choice-label">For accounting</div>
              <button type="button" className="ccr-choice-row" onClick={onNoReceipt}>
                <span className="ccr-choice-icon"><ReceiptText size={22} aria-hidden="true" /></span>
                <span className="ccr-choice-text"><b>No receipt needed</b><small>A recurring or automatic charge</small></span>
                <ChevronRight size={20} className="ccr-choice-chev" aria-hidden="true" />
              </button>
            </>
          ) : null}

          {onSeveral ? (
            <>
              {onNoReceipt ? null : <div className="ccr-choice-label">For accounting</div>}
              <button type="button" className="ccr-choice-row" onClick={onSeveral}>
                <span className="ccr-choice-icon"><Layers size={22} aria-hidden="true" /></span>
                <span className="ccr-choice-text"><b>Add several</b><small>A pile of receipts for one cardholder</small></span>
                <ChevronRight size={20} className="ccr-choice-chev" aria-hidden="true" />
              </button>
            </>
          ) : null}
          {inputs}
        </div>
      </BottomDrawer>
    );
  }

  return (
    <FormModal title={title} size="s" onClose={onClose} hideSubmit hideFooter>
      <div className="ccr-choice">
        {problem ? <div className="ccr-form-error" role="alert">{problem}</div> : null}

        <button type="button" className="ccr-choice-opt is-main" onClick={onCamera}>
          <span className="ccr-choice-icon"><Camera size={22} aria-hidden="true" /></span>
          <span className="ccr-choice-text"><b>Open Camera</b><small>Take a photo of the receipt now</small></span>
        </button>
        <button type="button" className="ccr-choice-opt" onClick={() => fileRef.current?.click()}>
          <span className="ccr-choice-icon"><Upload size={22} aria-hidden="true" /></span>
          <span className="ccr-choice-text"><b>Upload</b><small>Photos or PDFs from your computer. Pick several if they are for the same payment</small></span>
        </button>
        {onLost ? (
          <button type="button" className="ccr-choice-opt" onClick={onLost}>
            <span className="ccr-choice-icon"><FileX size={22} aria-hidden="true" /></span>
            <span className="ccr-choice-text"><b>Lost Receipt</b><small>No receipt: say why and enter the details</small></span>
          </button>
        ) : null}

        {onNoReceipt ? (
          <button type="button" className="ccr-choice-opt" onClick={onNoReceipt}>
            <span className="ccr-choice-icon"><ReceiptText size={22} aria-hidden="true" /></span>
            <span className="ccr-choice-text"><b>No receipt needed</b><small>Accounting’s decision for a recurring or automatic charge: pick why, no file is asked</small></span>
          </button>
        ) : null}

        {onSeveral ? (
          <button type="button" className="ccr-choice-opt" onClick={onSeveral}>
            <span className="ccr-choice-icon"><Layers size={22} aria-hidden="true" /></span>
            <span className="ccr-choice-text"><b>Add several</b><small>A pile of receipts for one cardholder, each with its own category</small></span>
          </button>
        ) : null}

        {/* A mouse can drop a file; a phone has no use for the box. */}
        <div className={`ccr-choice-drop${over ? ' is-over' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files); }}>
          Or drop or paste (Ctrl/⌘+V) photos or PDFs here
        </div>

        {inputs}
      </div>
    </FormModal>
  );
}
