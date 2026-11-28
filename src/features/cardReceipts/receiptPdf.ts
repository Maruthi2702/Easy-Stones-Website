import { renderPdfPages } from '../../components/shared/viewer/renderPdfPages';

/*
 * A PDF receipt shown inside the app (2026-11-24): the shared pdf.js drawing
 * (components/shared/viewer/renderPdfPages.ts), with the receipt's own page class and label.
 */

/** Fetches the PDF at `url` and returns one canvas per page (first 20). Throws when the file can't be read, so the caller can offer "Open it in a new tab". */
export const renderReceiptPdf = (url: string, isCurrent: () => boolean): Promise<HTMLCanvasElement[]> =>
  renderPdfPages(url, isCurrent, { label: 'Receipt', className: 'ccr-pdf-page' });
