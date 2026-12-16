// @vitest-environment jsdom
// Customers ⋯ → Import sales. Names that match no customer are no longer asked about
// (MATCH_NAMES_STEP is off): Upload → Results, unmatched names are listed afterwards.
// The Check names step is still there behind `matchNames`, and tested here so it can come back.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';

let preview: Record<string, unknown> = {};
let importAnswer: { ok: boolean; body: unknown } = { ok: true, body: {} };
const posts: { url: string; body: any }[] = [];

vi.mock('../../../api/authFetch', () => ({
  authFetch: (url: string, init: { body: string }) => {
    posts.push({ url, body: JSON.parse(init.body) });
    if (/preview$/.test(url)) {
      const bad = (preview as any).__fail;
      return Promise.resolve(new Response(JSON.stringify(bad ? { message: 'Not the SPS file.' } : preview), { status: bad ? 400 : 200 }));
    }
    return Promise.resolve(new Response(JSON.stringify(importAnswer.body), { status: importAnswer.ok ? 200 : 500 }));
  }
}));
vi.mock('xlsx', () => ({
  read: () => ({ SheetNames: ['S'], Sheets: { S: {}, Metadata: {} } }),
  utils: { sheet_to_json: (sheet: unknown, o: { header: number }) => (sheet === undefined ? [] : (o?.header === 1 && (sheet as any) !== null && Object.keys(sheet as object).length === 0 ? [['Exported On', '2026-12-12T10:00']] : [])) }
}));
vi.mock('../../../api/customerOptions', () => ({
  useCustomerOptions: () => ({ options: [{ value: 'c1', label: 'Absolute Marble & Granite' }], loading: false })
}));

const { default: SalesImportModal, MATCH_NAMES_STEP } = await import('./SalesImportModal');
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const choose = async () => {
  const file = new File(['x'], 'sales.xlsx');
  (file as any).arrayBuffer = () => Promise.resolve(new ArrayBuffer(1));
  fireEvent.change(document.querySelector('input[type="file"]') as Element, { target: { files: [file] } });
  await settle();
};
const base = (extra = {}) => ({
  year: 2026, totalCents: 123456789, customers: 4, matched: 2, earlier: null,
  unmatched: [
    { name: 'A.R.P.', key: 'arp', primaryRep: 'Mark', cents: 150001, suggestions: [] },
    { name: 'ABSOLUTE MARBLE', key: 'amg', primaryRep: '', cents: 1909405, suggestions: [{ id: 'c1', company: 'Absolute Marble & Granite', city: 'Auburn' }, { id: 'c2', company: 'No City', city: '' }] }
  ],
  ...extra
});
const doneBody = { year: 2026, customers: 4, matched: 2, linked: 1, unmatched: ['A.R.P.'], totalCents: 123456789 };

afterEach(() => { cleanup(); posts.length = 0; preview = {}; importAnswer = { ok: true, body: doneBody }; });

describe('Import sales, with the Check names step off', () => {
  it('is off by default', () => { expect(MATCH_NAMES_STEP).toBe(false); });

  it('goes Upload → Results with no question about unmatched names', async () => {
    preview = base(); importAnswer = { ok: true, body: doneBody };
    render(<SalesImportModal onClose={() => {}} />);
    expect(screen.queryByText(/Check names/)).toBeNull();
    expect(screen.getByText(/Results/)).toBeTruthy();
    await choose();
    expect(document.body.textContent).toContain('2 names match a customer');
    expect(document.body.textContent).toContain('match none yet and are left out');
    expect(screen.queryByText('Skip this name')).toBeNull();
    fireEvent.click(screen.getByText('Import 2026')); await settle();
    const sent = posts.find(p => /import$/.test(p.url))!;
    expect(sent.body.links).toEqual({});
    expect(sent.body.fileName).toBe('sales.xlsx');
    expect(screen.getByText('Sales imported')).toBeTruthy();
    expect(document.body.textContent).toContain('not matched to a customer');
    expect(document.body.textContent).not.toContain('names linked by you');
    expect(document.body.textContent).toContain('Not on any profile: A.R.P.');
    fireEvent.click(screen.getByText('Done')); await settle();
  });

  it('says nothing about unmatched names when every one matches, and shows an earlier import', async () => {
    preview = base({ unmatched: [], matched: 4, earlier: { importedAt: '2026-12-01T10:00:00Z', customers: 4 } });
    importAnswer = { ok: true, body: { ...doneBody, unmatched: [] } };
    render(<SalesImportModal onClose={() => {}} />);
    await choose();
    expect(document.body.textContent).not.toContain('match none yet');
    expect(document.body.textContent).toContain('replaces');
    fireEvent.click(screen.getByText('Import 2026')); await settle();
    expect(document.body.textContent).not.toContain('Not on any profile');
  });

  it('shows the server’s reason for a file it refuses, and a failed import', async () => {
    preview = { __fail: true };
    render(<SalesImportModal onClose={() => {}} />);
    await choose();
    expect(screen.getByRole('alert').textContent).toContain('Not the SPS file.');
    cleanup();
    preview = base(); importAnswer = { ok: false, body: {} };
    render(<SalesImportModal onClose={() => {}} />);
    await choose();
    fireEvent.click(screen.getByText('Import 2026')); await settle();
    expect(screen.getByRole('alert').textContent).toContain('refused');
  });
});

describe('Import sales, with the Check names step on', () => {
  it('asks about each unmatched name, remembers picks and skips, then imports', async () => {
    preview = base(); importAnswer = { ok: true, body: doneBody };
    render(<SalesImportModal onClose={() => {}} matchNames />);
    await choose();
    expect(screen.getByText('Continue')).toBeTruthy();
    fireEvent.click(screen.getByText('Continue')); await settle();
    expect(document.body.textContent).toContain('2 to check');
    expect((screen.getByText(/Import 2026/) as HTMLButtonElement).closest('button')!.disabled).toBe(true);
    fireEvent.click(screen.getAllByText('Skip this name')[0]); await settle();
    expect(document.body.textContent).toContain('Skipped — not added to any customer.');
    fireEvent.click(screen.getByText(/Absolute Marble & Granite · Auburn/)); await settle();
    expect(document.body.textContent).toContain('1 name linked so far.');
    fireEvent.click(screen.getAllByText('Change')[0]); await settle();
    expect(screen.getAllByText('Skip this name').length).toBeGreaterThan(0);
  });

  it('imports with the picks once nothing is left', async () => {
    preview = base({ unmatched: [base().unmatched[1]] }); importAnswer = { ok: true, body: doneBody };
    render(<SalesImportModal onClose={() => {}} matchNames />);
    await choose();
    fireEvent.click(screen.getByText('Continue')); await settle();
    fireEvent.click(screen.getByText(/Absolute Marble & Granite · Auburn/)); await settle();
    fireEvent.click(screen.getByText('Import 2026')); await settle();
    expect(posts.find(p => /import$/.test(p.url))!.body.links).toEqual({ amg: 'c1' });
    expect(document.body.textContent).toContain('names linked by you');
    expect(document.body.textContent).toContain('skipped');
  });

  it('says so when every name matches', async () => {
    preview = base({ unmatched: [], matched: 4 });
    render(<SalesImportModal onClose={() => {}} matchNames />);
    await choose();
    fireEvent.click(screen.getByText('Continue')); await settle();
    expect(document.body.textContent).toContain('Every name in the report matches a customer');
  });
});
