// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import BillCard from './BillCard';

const base = {
  merchant: '', date: '2026-12-09', total: '', subtotal: '', fees: '', tax: '', tip: '',
  receiptUrl: '/api/card-receipts/files/a.pdf', lost: false, uploading: false, note: '', viewingLarge: false,
  today: '2026-12-09', set: vi.fn(), onPhoto: vi.fn()
};

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('BillCard while the receipt is being read', () => {
  it('says it is reading and shows no fields to type in', () => {
    render(<BillCard {...base} reading />);
    expect(screen.getByRole('status').textContent).toContain('Reading your receipt…');
    expect(document.getElementById('ccr-merchant')).toBeNull();
    expect(document.getElementById('ccr-total')).toBeNull();
    expect(screen.getByRole('button', { name: /View the PDF receipt large/ })).toBeTruthy();
  });

  it('says it is uploading while the file goes up', () => {
    render(<BillCard {...base} uploading />);
    expect(screen.getByRole('status').textContent).toContain('Uploading…');
  });
});

describe('BillCard edited in place', () => {
  it('asks for the merchant straight away when it is blank, and passes what is typed up', () => {
    render(<BillCard {...base} />);
    const input = screen.getByLabelText(/Merchant/) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Chevron' } });
    expect(base.set).toHaveBeenCalledWith({ merchant: 'Chevron' });
  });

  it('shows a known merchant as a name with a pencil, and the pencil opens the box', () => {
    render(<BillCard {...base} merchant="Chevron" total="44.20" />);
    expect(document.getElementById('ccr-merchant')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Merchant Chevron/ }));
    expect((document.getElementById('ccr-merchant') as HTMLInputElement).value).toBe('Chevron');
  });

  it('keeps the total closed once it is read, and opens to the subtotal, fees, tax and tip on a tap', () => {
    render(<BillCard {...base} merchant="Chevron" total="44.20" subtotal="44.20" />);
    expect(screen.queryByLabelText('Subtotal')).toBeNull();
    expect(screen.getByText('$44.20')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Total/ }));
    expect(screen.getByLabelText('Subtotal')).toBeTruthy();
    expect(screen.getByLabelText('Fees')).toBeTruthy();
    expect(screen.getByLabelText('Tax')).toBeTruthy();
    expect(screen.getByLabelText('Tip')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Total/ }));
    expect(screen.queryByLabelText('Subtotal')).toBeNull();
  });

  it('is open when there is no total yet, so it can be typed', () => {
    render(<BillCard {...base} />);
    expect(document.getElementById('ccr-total')).not.toBeNull();
  });

  it('closes after a reading that found the total, and stays open when it found nothing', () => {
    const { rerender } = render(<BillCard {...base} reading />);
    rerender(<BillCard {...base} merchant="Chevron" total="42.11" subtotal="42.11" />);
    expect(document.getElementById('ccr-total')).toBeNull();
    rerender(<BillCard {...base} reading />);
    rerender(<BillCard {...base} merchant="Chevron" />);
    expect(document.getElementById('ccr-total')).not.toBeNull();
  });

  it('opens by itself when the parts do not add up, and shows the full line', () => {
    render(<BillCard {...base} merchant="Chevron" total="44.20" subtotal="40.00" tax="6.00" />);
    expect(screen.getByText(/add up to \$46\.00, not the total of \$44\.20/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Total/ }));
    expect(screen.getByText('Parts add up to $46.00. Check the total.')).toBeTruthy();
  });

  it('opens on a total error', () => {
    render(<BillCard {...base} merchant="Chevron" total="44.20" errors={{ total: 'Too big' }} />);
    expect(document.getElementById('ccr-total')).not.toBeNull();
  });

  it('shows a field error once one is given', () => {
    render(<BillCard {...base} errors={{ merchant: 'Enter where you paid', total: 'Enter the total' }} />);
    expect(screen.getByText('Enter where you paid')).toBeTruthy();
    expect(screen.getAllByText('Enter the total').length).toBeGreaterThan(0);
  });

  it('opens the merchant box when asked to focus it', () => {
    const { rerender } = render(<BillCard {...base} merchant="Chevron" total="44.20" />);
    expect(document.getElementById('ccr-merchant')).toBeNull();
    rerender(<BillCard {...base} merchant="Chevron" total="44.20" focusRequest={{ field: 'merchant', n: 1 }} />);
    expect(document.getElementById('ccr-merchant')).not.toBeNull();
  });

  it('keeps the total and day read-only on a statement row', () => {
    render(<BillCard {...base} merchant="Chevron" total="44.20" fromBank />);
    expect(document.querySelector('input#ccr-total')).toBeNull();
    expect(document.querySelector('#ccr-date')?.textContent).toContain('2026');
    expect(screen.getByText(/come from the bank’s statement/)).toBeTruthy();
  });

  it('draws the receipt actions it is given under the details', () => {
    render(<BillCard {...base} merchant="Chevron" total="44.20"><button type="button">Replace photo</button></BillCard>);
    expect(screen.getByRole('button', { name: 'Replace photo' })).toBeTruthy();
  });
});
