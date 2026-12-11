// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import AddReceiptChoice from './AddReceiptChoice';

const phone = (on: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: on, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
};
const props = () => ({ onCamera: vi.fn(), onLost: vi.fn(), onSeveral: vi.fn(), onFiles: vi.fn(), onClose: vi.fn() });

afterEach(() => { cleanup(); });

describe('AddReceiptChoice on a phone (bottom drawer)', () => {
  it('shows the big camera card, the compact options and the two labelled groups', () => {
    phone(true);
    const p = props();
    render(<AddReceiptChoice {...p} />);
    for (const name of [/Take a photo/, /Upload/, /Lost receipt/, /Add several/]) expect(screen.getByRole('button', { name })).toBeTruthy();
    expect(screen.getByText('No receipt?')).toBeTruthy();
    expect(screen.getByText('For accounting')).toBeTruthy();
    expect(screen.queryByText(/drop or paste/i)).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Add receipt' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Take a photo/ }));
    fireEvent.click(screen.getByRole('button', { name: /Lost receipt/ }));
    fireEvent.click(screen.getByRole('button', { name: /Add several/ }));
    expect(p.onCamera).toHaveBeenCalled();
    expect(p.onLost).toHaveBeenCalled();
    expect(p.onSeveral).toHaveBeenCalled();
  });

  it('closes from the close button, the dimmed page and Esc', () => {
    phone(true);
    const p = props();
    render(<AddReceiptChoice {...p} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(document.querySelector('.ccr-drawer-scrim')!);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(p.onClose).toHaveBeenCalledTimes(3);
  });

  it('leaves out "For accounting" without the Add several switch', () => {
    phone(true);
    render(<AddReceiptChoice {...props()} onSeveral={undefined} />);
    expect(screen.queryByText('For accounting')).toBeNull();
  });

  it('keeps the desktop words and the drop box off a phone', () => {
    phone(false);
    render(<AddReceiptChoice {...props()} />);
    expect(screen.getByRole('button', { name: /Open Camera/ })).toBeTruthy();
    expect(screen.queryByText('No receipt?')).toBeNull();
  });
});

describe('picking several files (2026-11-30)', () => {
  const jpg = (name: string) => new File(['x'], `${name}.jpg`, { type: 'image/jpeg' });
  const pdf = (name: string) => new File(['%PDF-1.4'], `${name}.pdf`, { type: 'application/pdf' });
  const input = () => document.querySelector('input[type="file"]') as HTMLInputElement;

  it('lets the picker take more than one file, and hands them over in the order picked', () => {
    phone(false);
    const p = props();
    render(<AddReceiptChoice {...p} />);
    expect(input().multiple).toBe(true);
    const files = [jpg('invoice-a'), pdf('invoice-b'), jpg('slip')];
    fireEvent.change(input(), { target: { files } });
    expect(p.onFiles).toHaveBeenCalledTimes(1);
    expect(p.onFiles.mock.calls[0]![0]).toEqual(files);
  });

  it('takes several dropped files', () => {
    phone(false);
    const p = props();
    render(<AddReceiptChoice {...p} />);
    const files = [jpg('a'), jpg('b')];
    fireEvent.drop(screen.getByText(/drop or paste/i), { dataTransfer: { files } });
    expect(p.onFiles.mock.calls[0]![0]).toEqual(files);
  });

  it('goes on with one file as before', () => {
    phone(true);
    const p = props();
    render(<AddReceiptChoice {...p} />);
    fireEvent.change(input(), { target: { files: [pdf('only')] } });
    expect(p.onFiles.mock.calls[0]![0]).toHaveLength(1);
  });

  it('goes on with nothing when one is the wrong kind, and names it', () => {
    phone(false);
    const p = props();
    render(<AddReceiptChoice {...p} />);
    fireEvent.change(input(), { target: { files: [jpg('good'), new File(['x'], 'notes.docx', { type: 'application/msword' })] } });
    expect(p.onFiles).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('notes.docx');
  });

  it('refuses more than five files', () => {
    phone(false);
    const p = props();
    render(<AddReceiptChoice {...p} />);
    fireEvent.change(input(), { target: { files: Array.from({ length: 6 }, (_, i) => jpg(`p${i}`)) } });
    expect(p.onFiles).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('up to 5 files');
  });
});

describe('No receipt needed in the upload window (Accounting\'s switch)', () => {
  it('is offered only when the page passes the handler, on a computer and on a phone', () => {
    for (const on of [false, true]) {
      phone(on);
      const p = props();
      const { unmount } = render(<AddReceiptChoice {...p} />);
      expect(screen.queryByRole('button', { name: /No receipt needed/ })).toBeNull();
      unmount();
      const onNoReceipt = vi.fn();
      render(<AddReceiptChoice {...p} onNoReceipt={onNoReceipt} />);
      fireEvent.click(screen.getByRole('button', { name: /No receipt needed/ }));
      expect(onNoReceipt).toHaveBeenCalledTimes(1);
      cleanup();
    }
  });
});
