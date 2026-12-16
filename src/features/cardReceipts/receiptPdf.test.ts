// A PDF receipt opens inside the app: the receipt wrapper hands the shared pdf.js drawing its own label and page class.
import { describe, expect, it, vi } from 'vitest';

const render = vi.hoisted(() => vi.fn());
vi.mock('../../components/shared/viewer/renderPdfPages', () => ({ renderPdfPages: render }));
const { renderReceiptPdf } = await import('./receiptPdf');

describe('renderReceiptPdf', () => {
  it('draws the url with the receipt label and page class, and answers the canvases', async () => {
    const pages = [{ width: 1 }];
    render.mockResolvedValue(pages);
    const current = () => true;
    await expect(renderReceiptPdf('/api/card-receipts/files/a.pdf', current)).resolves.toBe(pages);
    expect(render).toHaveBeenCalledWith('/api/card-receipts/files/a.pdf', current, { label: 'Receipt', className: 'ccr-pdf-page' });
  });
  it('a file that can\'t be read rejects, so the screen can offer "Open it in a new tab"', async () => {
    render.mockRejectedValue(new Error('403'));
    await expect(renderReceiptPdf('/x.pdf', () => true)).rejects.toThrow('403');
  });
});
