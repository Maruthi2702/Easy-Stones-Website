import { useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Minus, Plus, X } from 'lucide-react';
import { isPdfUrl } from '../cardReceiptsView';
import PdfPages from '../../../components/shared/viewer/PdfPages';
import { useZoom, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP } from '../../../components/shared/viewer/useZoom';

const MIN = ZOOM_MIN;
const MAX = ZOOM_MAX;
const STEP = ZOOM_STEP;
const RECEIPT_PDF = { pages: 'ccr-pdf-pages', note: 'ccr-pdf-note' };
const RECEIPT_PDF_OPTIONS = { label: 'Receipt', className: 'ccr-pdf-page' };

/**
 * The receipt shown large at the top of Add / Edit receipt (owner, 2026-11-05):
 * it stays pinned while the fields below scroll, so the date, total and
 * merchant can be read off it and typed in. − / + and a double tap zoom; two
 * fingers pinch on a phone; one finger (or the scroll wheel) moves around a
 * zoomed receipt. Its own scrolling never moves the form behind it.
 *
 * `variant="viewer"` (an opened receipt's "View full size", 2026-11-24): the same
 * zoomable image, but filling the window in place of the details — tall, not
 * pinned, a Back button instead of ✕, and no link out to another tab.
 *
 * A payment with several files (2026-11-30) passes them all as `files` (the first first): ‹ 2 of 3 › steps through
 * them from `startAt`, each opening fitted to the width. With one file nothing changes.
 */
export default function ReceiptPreview({ url, files, startAt = 0, onClose, variant = 'pinned' }: {
  url: string; files?: readonly string[]; startAt?: number; onClose: () => void; variant?: 'pinned' | 'viewer';
}) {
  const viewer = variant === 'viewer';
  const { zoom, zoomTo, box, onDoubleClick } = useZoom();
  const several = files && files.length > 1 ? files : null;
  const [at, setAt] = useState(startAt);
  const index = several ? Math.min(Math.max(at, 0), several.length - 1) : 0;
  const shown = several ? several[index]! : url;
  const go = (to: number) => { setAt(to); zoomTo(MIN); box.current?.scrollTo?.({ top: 0, left: 0 }); };

  return (
    <div className={`ccr-preview${viewer ? ' is-viewer' : ''}`} role="region" aria-label="Receipt, large">
      <div className="ccr-preview-bar">
        {viewer ? (
          <button type="button" className="ccr-preview-back" onClick={onClose}><ArrowLeft size={16} aria-hidden="true" />Back to receipt</button>
        ) : <span className="ccr-preview-k">Receipt</span>}
        {viewer ? <span className="ccr-preview-k" /> : null}
        {several ? (
          <span className="ccr-preview-files">
            <button type="button" className="ccr-preview-btn" aria-label="Previous file" onClick={() => go(index - 1)} disabled={index === 0}><ChevronLeft size={16} /></button>
            <span aria-live="polite">{index + 1} of {several.length}</span>
            <button type="button" className="ccr-preview-btn" aria-label="Next file" onClick={() => go(index + 1)} disabled={index === several.length - 1}><ChevronRight size={16} /></button>
          </span>
        ) : null}
        <button type="button" className="ccr-preview-btn" aria-label="Zoom out" onClick={() => zoomTo(zoom - STEP)} disabled={zoom <= MIN}><Minus size={16} /></button>
        <button type="button" className="ccr-preview-pct" onClick={() => zoomTo(MIN)} title="Fit the width" aria-label={`Zoom ${zoom}%. Fit the width`}>{zoom}%</button>
        <button type="button" className="ccr-preview-btn" aria-label="Zoom in" onClick={() => zoomTo(zoom + STEP)} disabled={zoom >= MAX}><Plus size={16} /></button>
        {viewer || isPdfUrl(shown) ? null : <a className="ccr-preview-link" href={shown} target="_blank" rel="noreferrer">Full size</a>}
        {viewer ? null : <button type="button" className="ccr-preview-btn is-close" aria-label="Hide the receipt" onClick={onClose}><X size={16} /></button>}
      </div>
      <div ref={box} className="ccr-preview-scroll" tabIndex={0} role="group" aria-label="Receipt picture, scroll to move around" onDoubleClick={onDoubleClick}>
        {isPdfUrl(shown)
          ? <PdfPages key={shown} url={shown} zoom={zoom} options={RECEIPT_PDF_OPTIONS} classNames={RECEIPT_PDF} />
          : <img src={shown} alt={several ? `Receipt file ${index + 1} of ${several.length}` : 'The receipt'} style={{ width: `${zoom}%` }} draggable={false} />}
      </div>
      {viewer ? <p className="ccr-preview-hint">Double-tap or pinch to zoom · ✕, Back or Esc go back</p> : null}
    </div>
  );
}
