// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import BillCard from './BillCard';

const base = {
  merchant: '', date: '', total: '', subtotal: '', fees: '', tax: '', tip: '',
  receiptUrl: '/api/card-receipts/files/a.pdf', lost: false, uploading: false, note: '', viewingLarge: false,
  onPhoto: vi.fn(), onEdit: vi.fn()
};

afterEach(() => { cleanup(); });

describe('BillCard while the receipt is being read', () => {
  it('says it is reading, pulses the empty values and locks the pencil and Add tip', () => {
    render(<BillCard {...base} reading />);
    expect(screen.getByRole('status').textContent).toContain('Reading your receipt…');
    expect(screen.queryByText('Tap the pencil to type the details')).toBeNull();
    expect(screen.queryByText('—')).toBeNull();
    expect((screen.getByLabelText('Edit bill details') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /Add tip/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows dashes and the usual hint when nothing is being read', () => {
    render(<BillCard {...base} />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByText('Tap the pencil to type the details')).toBeTruthy();
    expect(screen.getAllByText('—').length).toBe(3);
    expect((screen.getByLabelText('Edit bill details') as HTMLButtonElement).disabled).toBe(false);
  });

  it('keeps a value that is already there while reading', () => {
    render(<BillCard {...base} merchant="Chevron" total="44.20" reading />);
    expect(screen.getByText('Chevron')).toBeTruthy();
    expect(screen.getAllByText('$44.20').length).toBeGreaterThan(0);
  });
});
