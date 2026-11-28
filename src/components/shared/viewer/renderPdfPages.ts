/*
 * A PDF shown inside the app: pdf.js, loaded the first time one is opened, draws each page as a canvas. The browser's own
 * PDF viewer can't be used in a frame (a file route may answer with `sandbox`, and iOS shows only page 1 of a framed PDF).
 * Used by the receipt viewer (2026-11-24) and the Team Files viewer and preview panel (2026-11-28). The Hold letter's
 * preview has its own older copy (features/holds/print/letterPdf.ts).
 */

type Pdfjs = typeof import('pdfjs-dist/legacy/build/pdf.min.mjs');
let pdfjsPromise: Promise<Pdfjs> | null = null;
function loadPdfjs(): Promise<Pdfjs> {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.all([
      import('pdfjs-dist/legacy/build/pdf.min.mjs'),
      import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
    ]).then(([pdfjs, worker]) => {
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      return pdfjs;
    }).catch((err) => { pdfjsPromise = null; throw err; });
  }
  return pdfjsPromise;
}

export type PdfPagesOptions = {
  /** How many pages to draw (the first ones). A small preview asks for 1. */
  maxPages?: number;
  /** Widest a drawn page gets, in canvas pixels: sharp at 400 % zoom without a huge bitmap. */
  maxWidthPx?: number;
  /** Never drawn larger than this many times the PDF's own size. */
  maxScale?: number;
  /** The canvas's accessible name: "<label>, page 2 of 5". */
  label?: string;
  className?: string;
};

export const FULL_PDF = { maxPages: 20, maxWidthPx: 2200, maxScale: 2.5 } as const;
/** One small page for a preview panel. */
export const PDF_THUMBNAIL = { maxPages: 1, maxWidthPx: 720, maxScale: 1.5 } as const;

/**
 * Fetches the PDF at `url` and returns one canvas per page. Throws when the file can't be read (a cross-origin address
 * without CORS headers, say) so the caller can offer "Open in a new tab" instead. `isCurrent` lets a caller that has moved
 * on stop the work early (it then answers []).
 */
export async function renderPdfPages(url: string, isCurrent: () => boolean, options: PdfPagesOptions = {}): Promise<HTMLCanvasElement[]> {
  const { maxPages, maxWidthPx, maxScale } = { ...FULL_PDF, ...options };
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`The file answered ${res.status}.`);
  const data = new Uint8Array(await res.arrayBuffer());
  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
  try {
    const canvases: HTMLCanvasElement[] = [];
    for (let n = 1; n <= Math.min(doc.numPages, maxPages); n += 1) {
      if (!isCurrent()) return [];
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(maxScale, maxWidthPx / base.width) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      if (options.className) canvas.className = options.className;
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', `${options.label ?? 'Document'}, page ${n} of ${doc.numPages}`);
      await page.render({ canvasContext: canvas.getContext('2d') as CanvasRenderingContext2D, viewport, canvas }).promise;
      canvases.push(canvas);
    }
    return canvases;
  } finally {
    doc.destroy();
  }
}
