// @vitest-environment jsdom
// Add receipt, step one: pasting a copied screenshot or PDF, the drop box's hover state, the Upload buttons on a computer and a phone,
// and the Lost receipt / Add several buttons on a computer.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import AddReceiptChoice from './AddReceiptChoice';

const phone = (on: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: on, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
};
const props = () => ({ onCamera: vi.fn(), onLost: vi.fn(), onSeveral: vi.fn(), onFiles: vi.fn(), onClose: vi.fn() });
const png = (name = 's.png') => new File(['x'], name, { type: 'image/png' });
const paste = (files: File[]) => {
  const e = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData?: unknown };
  e.clipboardData = { files };
  act(() => { document.dispatchEvent(e); });
  return e;
};
afterEach(() => { cleanup(); });

describe('pasting', () => {
  it('a pasted screenshot goes the way a picked one does, and the paste is consumed', () => {
    phone(false);
    const p = props();
    render(<AddReceiptChoice {...p} />);
    const shot = png();
    const e = paste([shot]);
    expect(p.onFiles).toHaveBeenCalledWith([shot]);
    expect(e.defaultPrevented).toBe(true);
  });

  it('takes the photos and PDFs from a mixed paste and leaves the rest', () => {
    phone(false);
    const p = props();
    render(<AddReceiptChoice {...p} />);
    const a = png('a.png');
    const doc = new File(['%PDF-1.4'], 'b.pdf', { type: 'application/pdf' });
    paste([a, new File(['x'], 'n.txt', { type: 'text/plain' }), doc]);
    expect(p.onFiles).toHaveBeenCalledWith([a, doc]);
  });

  it('a paste of only another kind of file is refused with the reason, using the first', () => {
    phone(false);
    const p = props();
    render(<AddReceiptChoice {...p} />);
    paste([new File(['x'], 'notes.docx', { type: 'application/msword' })]);
    expect(p.onFiles).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/notes\.docx is a DOCX file/);
  });

  it('a paste with no files (plain text) is left alone', () => {
    phone(false);
    const p = props();
    render(<AddReceiptChoice {...p} />);
    const e = paste([]);
    expect(e.defaultPrevented).toBe(false);
    expect(p.onFiles).not.toHaveBeenCalled();
  });

  it('stops listening once the window is gone', () => {
    phone(false);
    const p = props();
    const { unmount } = render(<AddReceiptChoice {...p} />);
    unmount();
    paste([png()]);
    expect(p.onFiles).not.toHaveBeenCalled();
  });
});

describe('the computer\'s buttons and drop box', () => {
  it('Upload opens the file picker; Lost Receipt and Add several call their handlers', () => {
    phone(false);
    const p = props();
    render(<AddReceiptChoice {...p} />);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const click = vi.spyOn(input, 'click');
    fireEvent.click(screen.getByRole('button', { name: /Upload/ }));
    expect(click).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Lost Receipt/ }));
    fireEvent.click(screen.getByRole('button', { name: /Add several/ }));
    fireEvent.click(screen.getByRole('button', { name: /Open Camera/ }));
    expect(p.onLost).toHaveBeenCalled();
    expect(p.onSeveral).toHaveBeenCalled();
    expect(p.onCamera).toHaveBeenCalled();
  });

  it('leaves out Lost Receipt and Add several when the page passes no handler', () => {
    phone(false);
    render(<AddReceiptChoice onCamera={() => {}} onFiles={() => {}} onClose={() => {}} />);
    expect(screen.queryByRole('button', { name: /Lost Receipt/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Add several/ })).toBeNull();
  });

  it('the drop box lights up while a file is over it and again when it leaves', () => {
    phone(false);
    render(<AddReceiptChoice {...props()} />);
    const box = screen.getByText(/drop or paste/i);
    fireEvent.dragOver(box);
    expect(box.className).toContain('is-over');
    fireEvent.dragLeave(box);
    expect(box.className).not.toContain('is-over');
    fireEvent.dragOver(box);
    fireEvent.drop(box, { dataTransfer: { files: [png()] } });
    expect(box.className).not.toContain('is-over');
  });

  it('a drop with nothing in it does nothing', () => {
    phone(false);
    const p = props();
    render(<AddReceiptChoice {...p} />);
    fireEvent.drop(screen.getByText(/drop or paste/i), { dataTransfer: { files: [] } });
    expect(p.onFiles).not.toHaveBeenCalled();
  });
});

describe('the phone\'s Upload row', () => {
  it('opens the file picker', () => {
    phone(true);
    render(<AddReceiptChoice {...props()} />);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const click = vi.spyOn(input, 'click');
    fireEvent.click(screen.getByRole('button', { name: /Upload/ }));
    expect(click).toHaveBeenCalled();
  });
});
