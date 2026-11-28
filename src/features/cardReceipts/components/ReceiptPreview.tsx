import { ArrowLeft, Minus, Plus, X } from 'lucide-react';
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
 */
export default function ReceiptPreview({ url, onClose, variant = 'pinned' }: { url: string; onClose: () => void; variant?: 'pinned' | 'viewer' }) {
  const viewer = variant === 'viewer';
  const { zoom, zoomTo, box, onDoubleClick } = useZoom();

  return (
    <div className={`ccr-preview${viewer ? ' is-viewer' : ''}`} role="region" aria-label="Receipt, large">
      <div className="ccr-preview-bar">
        {viewer ? (
          <button type="button" className="ccr-preview-back" onClick={onClose}><ArrowLeft size={16} aria-hidden="true" />Back to receipt</button>
        ) : <span className="ccr-preview-k">Receipt</span>}
        {viewer ? <span className="ccr-preview-k" /> : null}
        <button type="button" className="ccr-preview-btn" aria-label="Zoom out" onClick={() => zoomTo(zoom - STEP)} disabled={zoom <= MIN}><Minus size={16} /></button>
        <button type="button" className="ccr-preview-pct" onClick={() => zoomTo(MIN)} title="Fit the width" aria-label={`Zoom ${zoom}%. Fit the width`}>{zoom}%</button>
        <button type="button" className="ccr-preview-btn" aria-label="Zoom in" onClick={() => zoomTo(zoom + STEP)} disabled={zoom >= MAX}><Plus size={16} /></button>
        {viewer || isPdfUrl(url) ? null : <a className="ccr-preview-link" href={url} target="_blank" rel="noreferrer">Full size</a>}
        {viewer ? null : <button type="button" className="ccr-preview-btn is-close" aria-label="Hide the receipt" onClick={onClose}><X size={16} /></button>}
      </div>
      <div ref={box} className="ccr-preview-scroll" onDoubleClick={onDoubleClick}>
        {isPdfUrl(url)
          ? <PdfPages url={url} zoom={zoom} options={RECEIPT_PDF_OPTIONS} classNames={RECEIPT_PDF} />
          : <img src={url} alt="The receipt" style={{ width: `${zoom}%` }} draggable={false} />}
      </div>
      {viewer ? <p className="ccr-preview-hint">Double-tap or pinch to zoom · ✕, Back or Esc go back</p> : null}
    </div>
  );
}
