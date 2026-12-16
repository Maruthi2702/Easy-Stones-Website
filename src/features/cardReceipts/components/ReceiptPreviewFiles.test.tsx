// @vitest-environment jsdom
// ReceiptPreview with several files and with zoom: ‹ 1 of 3 › stepping with its ends disabled, − / + / fit, and the pinned bar's
// Full size link and Hide button.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ReceiptPreview from './ReceiptPreview';

afterEach(cleanup);
const files = ['/f/a.jpg', '/f/b.jpg', '/f/c.jpg'];

describe('ReceiptPreview with several files', () => {
  it('steps through them, disabling each end', () => {
    render(<ReceiptPreview url={files[0]!} files={files} onClose={() => undefined} variant="viewer" />);
    expect(screen.getByText('1 of 3')).toBeTruthy();
    expect((screen.getByLabelText('Previous file') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Next file'));
    expect(screen.getByText('2 of 3')).toBeTruthy();
    expect(screen.getByAltText('Receipt file 2 of 3').getAttribute('src')).toBe('/f/b.jpg');
    fireEvent.click(screen.getByLabelText('Next file'));
    expect((screen.getByLabelText('Next file') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Previous file'));
    expect(screen.getByText('2 of 3')).toBeTruthy();
  });

  it('opens at the file asked for, clamped to the list', () => {
    const { unmount } = render(<ReceiptPreview url={files[0]!} files={files} startAt={2} onClose={() => undefined} variant="viewer" />);
    expect(screen.getByText('3 of 3')).toBeTruthy();
    unmount();
    render(<ReceiptPreview url={files[0]!} files={files} startAt={9} onClose={() => undefined} variant="viewer" />);
    expect(screen.getByText('3 of 3')).toBeTruthy();
  });

  it('one file in the list is shown as the plain receipt', () => {
    render(<ReceiptPreview url="/f/a.jpg" files={['/f/a.jpg']} onClose={() => undefined} />);
    expect(screen.queryByLabelText('Next file')).toBeNull();
    expect(screen.getByAltText('The receipt')).toBeTruthy();
  });
});

describe('ReceiptPreview zoom and the pinned bar', () => {
  it('zooms in and out in steps, stops at the ends and fits the width', () => {
    render(<ReceiptPreview url="/f/a.jpg" onClose={() => undefined} />);
    const out = screen.getByLabelText('Zoom out') as HTMLButtonElement;
    const inn = screen.getByLabelText('Zoom in') as HTMLButtonElement;
    const pct = () => screen.getByTitle('Fit the width').textContent;
    expect(out.disabled).toBe(true);
    const start = pct();
    fireEvent.click(inn);
    expect(pct()).not.toBe(start);
    expect(out.disabled).toBe(false);
    for (let i = 0; i < 40 && !inn.disabled; i++) fireEvent.click(inn);
    expect(inn.disabled).toBe(true);
    fireEvent.click(out);
    expect(inn.disabled).toBe(false);
    fireEvent.click(screen.getByTitle('Fit the width'));
    expect(pct()).toBe(start);
  });

  it('the pinned bar links to the full-size photo and hides with ✕, but a PDF has no such link', () => {
    const onClose = vi.fn();
    const { rerender } = render(<ReceiptPreview url="/f/a.jpg" onClose={onClose} />);
    expect(screen.getByRole('link', { name: 'Full size' }).getAttribute('href')).toBe('/f/a.jpg');
    fireEvent.click(screen.getByLabelText('Hide the receipt'));
    expect(onClose).toHaveBeenCalled();
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    rerender(<ReceiptPreview url="/f/a.pdf" onClose={onClose} />);
    expect(screen.queryByRole('link', { name: 'Full size' })).toBeNull();
    vi.unstubAllGlobals();
  });

  it('the full-size viewer has the hint and no ✕ or link', () => {
    render(<ReceiptPreview url="/f/a.jpg" onClose={() => undefined} variant="viewer" />);
    expect(screen.getByText(/Double-tap or pinch to zoom/)).toBeTruthy();
    expect(screen.queryByLabelText('Hide the receipt')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Full size' })).toBeNull();
  });
});
