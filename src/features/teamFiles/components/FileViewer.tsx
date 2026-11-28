import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Download, Minus, Plus, X } from 'lucide-react';
import PdfPages from '../../../components/shared/viewer/PdfPages';
import { useZoom, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP } from '../../../components/shared/viewer/useZoom';
import { lockPage, unlockPage } from '../../../components/shared/pageLock';
import { formatDate } from '../../../utils/dateUtils';
import { fileKind, formatSize, modifiedOf } from '../../../utils/teamFiles';
import { hrefOf, type TeamEntry } from '../teamFilesApi';
import FileIcon from './FileIcon';

export type FileViewerProps = {
    /** The file to show, with its content (an address or path to the stored file). */
    entry: TeamEntry;
    /** Where it sits, as a trail ("All files › Price lists"). */
    where: string;
    /** The files in the open list that can be shown, in order, for Previous / Next. */
    siblings: TeamEntry[];
    onStep: (entry: TeamEntry) => void;
    onDownload: (entry: TeamEntry) => void;
    onClose: () => void;
};

const TEAM_PDF = { pages: 'tf-pdf-pages', note: 'tf-pdf-note' };
const TEAM_PDF_OPTIONS = { label: 'Document', className: 'tf-pdf-page' };

/**
 * A team file shown large, inside the app (2026-11-28): a picture is an <img>, a PDF is drawn page by page here (pdf.js, so
 * all pages show on an iPhone too), anything else offers Download. − / + and a double tap zoom and two fingers pinch;
 * ‹ › (or the arrow keys) go to the next file in the open folder; Esc or ✕ close. A new tab is offered only if a PDF
 * can't be drawn. The page behind is locked while it is open.
 */
export default function FileViewer({ entry, where, siblings, onStep, onDownload, onClose }: FileViewerProps) {
    const { zoom, zoomTo, box, onDoubleClick } = useZoom();
    const dialog = useRef<HTMLDivElement>(null);
    const kind = fileKind(entry);
    const viewable = kind === 'image' || kind === 'pdf';
    const src = hrefOf(entry.content);
    const at = siblings.findIndex((s) => s._id === entry._id);
    const prev = at > 0 ? siblings[at - 1] : null;
    const next = at >= 0 && at < siblings.length - 1 ? siblings[at + 1] : null;

    useEffect(() => {
        lockPage();
        const before = document.activeElement as HTMLElement | null;
        dialog.current?.focus({ preventScroll: true });
        return () => { unlockPage(); if (before && document.contains(before)) before.focus({ preventScroll: true }); };
    }, []);

    // A new file opens fitted to the window.
    useEffect(() => { zoomTo(ZOOM_MIN); }, [entry._id, zoomTo]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
            else if (e.key === 'ArrowLeft' && prev) onStep(prev);
            else if (e.key === 'ArrowRight' && next) onStep(next);
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose, onStep, prev, next]);

    const details = [where, formatSize(entry.size) !== '—' ? formatSize(entry.size) : '', formatDate(modifiedOf(entry))].filter(Boolean).join(' · ');

    return createPortal(
        <div className="tf-viewer-wrap">
            <div className="tf-viewer" role="dialog" aria-modal="true" aria-label={`Viewing ${entry.name}`} tabIndex={-1} ref={dialog}>
                <header className="tf-viewer-bar">
                    <FileIcon item={entry} size="sm" />
                    <div className="tf-viewer-title">
                        <b title={entry.name}>{entry.name}</b>
                        <small>{details}</small>
                    </div>
                    {siblings.length > 1 && at >= 0 && (
                        <div className="tf-viewer-step" role="group" aria-label="Files in this folder">
                            <button type="button" className="tf-viewer-btn" aria-label="Previous file" disabled={!prev} onClick={() => prev && onStep(prev)}><ChevronLeft size={16} /></button>
                            <span className="tf-dim">{at + 1} of {siblings.length}</span>
                            <button type="button" className="tf-viewer-btn" aria-label="Next file" disabled={!next} onClick={() => next && onStep(next)}><ChevronRight size={16} /></button>
                        </div>
                    )}
                    {viewable && (
                        <div className="tf-viewer-zoom" role="group" aria-label="Zoom">
                            <button type="button" className="tf-viewer-btn" aria-label="Zoom out" disabled={zoom <= ZOOM_MIN} onClick={() => zoomTo(zoom - ZOOM_STEP)}><Minus size={16} /></button>
                            <button type="button" className="tf-viewer-pct" aria-label={`Zoom ${zoom}%. Fit the width`} title="Fit the width" onClick={() => zoomTo(ZOOM_MIN)}>{zoom}%</button>
                            <button type="button" className="tf-viewer-btn" aria-label="Zoom in" disabled={zoom >= ZOOM_MAX} onClick={() => zoomTo(zoom + ZOOM_STEP)}><Plus size={16} /></button>
                        </div>
                    )}
                    <button type="button" className="tf-viewer-btn tf-viewer-text" onClick={() => onDownload(entry)}><Download size={16} /><span>Download</span></button>
                    <button type="button" className="tf-viewer-btn" aria-label="Close" onClick={onClose}><X size={18} /></button>
                </header>

                <div ref={box} className="tf-viewer-scroll" onDoubleClick={viewable ? onDoubleClick : undefined}>
                    {kind === 'image' && <img src={src} alt={entry.name} style={{ width: `${zoom}%` }} draggable={false} />}
                    {kind === 'pdf' && <PdfPages url={src} zoom={zoom} options={TEAM_PDF_OPTIONS} classNames={TEAM_PDF} />}
                    {!viewable && (
                        <div className="tf-viewer-none">
                            <FileIcon item={entry} size="lg" />
                            <p>This kind of file can’t be shown here.</p>
                            <button type="button" className="tf-btn tf-btn-primary" onClick={() => onDownload(entry)}><Download size={15} /> Download to open it</button>
                        </div>
                    )}
                </div>
                {viewable && <p className="tf-viewer-hint">Double-tap or pinch to zoom · ‹ › or the arrow keys for the next file · Esc to close</p>}
            </div>
        </div>,
        document.body
    );
}
