// @vitest-environment jsdom
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import VisitsFocusList from './VisitsFocusList';
import { authFetch } from '../../../api/authFetch';
import { clearVisitCommentCounts, clearVisitComments } from '../../../api/visitComments';
vi.mock('../../../api/authFetch', () => ({ authFetch: vi.fn() }));
let canComment = true;
let thread: unknown[] = [];
const firstThread = [{ id: 'k1', visitId: 'v1', authorId: 'u2', authorName: 'Jeremy Wu', authorRole: 'Seattle · Manager', text: 'Will remove from SPS', createdAt: '2026-11-06T18:00:00.000Z', editedAt: null, legacy: '', canEdit: false, canDelete: false }];
beforeEach(() => {
  clearVisitCommentCounts(); clearVisitComments(); canComment = true; thread = firstThread;
  vi.mocked(authFetch).mockImplementation(async (url: string) => {
    if (String(url).endsWith('/comments')) return { ok: true, json: async () => ({ comments: thread, canComment, as: { name: 'Krish', role: 'Seattle · Director' } }) } as Response;
    if (String(url).endsWith('/counts')) return { ok: true, json: async () => ({ counts: thread.length ? { v1: thread.length } : {} }) } as Response;
    return { ok: false, json: async () => ({}) } as Response;
  });
});
afterEach(cleanup);
it('shows a date-only visit on its stored calendar day, including in Pacific time', () => {
  render(<VisitsFocusList visits={[{ _id: 'v1', date: '2026-10-31', customerName: 'Example' }]} />);
  expect(screen.getByText('OCT')).toBeTruthy(); expect(screen.getByText('31')).toBeTruthy();
});
// The open row is the Story flow card (owner, 2026-12-03): a timeline of what the
// visit says — its Comments thread (each comment with its writer's name) after Outcome — and no date of its own.
it('shows note, outcome, comments, follow-up and next steps as a timeline in the open visit', async () => {
  render(<VisitsFocusList visits={[{ _id: 'v1', customerId: 'c1', customer: 'Solid Stone LLC', date: '2026-11-05', purpose: 'Sales Visit', createdByName: 'Krish', notes: 'Walked the showroom', outcome: 'Liked two colours', followUp: 'Send prices', followUpDate: '2026-12-09', nextAction: 'Call Chris' }]} />);
  expect(await screen.findByText('Will remove from SPS')).toBeTruthy();
  expect(screen.getByText('Jeremy Wu')).toBeTruthy();
  expect(screen.getByText('Seattle · Manager')).toBeTruthy();
  const steps = [...document.querySelectorAll('.dfx-step')].map(n => n.querySelector('.dfx-step-head b, .vc-title')?.textContent);
  expect(steps).toEqual(['Note', 'Outcome', 'Comments · 1', 'Next · follow-up', 'Next steps']);
  expect(document.querySelector('.dfx-open-title')?.textContent).toContain('Logged by Krish');
});
it('shows no follow-up step when none is set', () => {
  render(<VisitsFocusList visits={[{ _id: 'v1', customer: 'Solid Stone LLC', date: '2026-11-05', purpose: 'Sales Visit', notes: 'Walked the showroom' }]} />);
  expect([...document.querySelectorAll('.dfx-step b')].map(n => n.textContent)).toEqual(['Note']);
});
// View is always there; Edit and the ⋯ (Delete) only when the viewer may.
it('offers Edit and Delete only to someone who may change that visit', () => {
  const visit = { _id: 'v1', customer: 'Solid Stone LLC', date: '2026-11-05', purpose: 'Sales Visit', notes: 'x' };
  const { unmount } = render(<VisitsFocusList visits={[visit]} canModify={() => true} canDelete={() => true} />);
  expect(screen.getByLabelText('Edit visit')).toBeTruthy();
  expect(screen.getByLabelText('More')).toBeTruthy();
  unmount();
  render(<VisitsFocusList visits={[visit]} canModify={() => false} canDelete={() => false} />);
  expect(screen.getByLabelText('View visit')).toBeTruthy();
  expect(screen.queryByLabelText('Edit visit')).toBeNull();
  expect(screen.queryByLabelText('More')).toBeNull();
});

// Option 1 of the claude.ai artifact "Dashboard Visits — where comments live" (owner, 2026-12-29): no empty comment box on an
// opened visit; ⋯ → Add comment opens it, and the Comments step shows only once there is a comment.
const plain = { _id: 'v1', customerId: 'c1', customer: 'Solid Stone LLC', date: '2026-11-05', purpose: 'Sales Visit', notes: 'Walked the showroom', outcome: 'Liked two colours' };
const stepNames = () => [...document.querySelectorAll('.dfx-step')].map(n => n.querySelector('.dfx-step-head b, .vc-title')?.textContent);
it('shows no Comments step and no comment box on a visit with no comments', async () => {
  thread = [];
  render(<VisitsFocusList visits={[plain]} canModify={() => true} canDelete={() => true} />);
  await waitFor(() => expect(vi.mocked(authFetch).mock.calls.some(([u]) => String(u).endsWith('/comments'))).toBe(true));
  await screen.findByLabelText('More');
  expect(stepNames()).toEqual(['Note', 'Outcome']);
  expect(screen.queryByLabelText('Add a comment')).toBeNull();
});
it('puts Add comment above Delete in ⋯, opens the box in place, and shows the comment once posted', async () => {
  thread = [];
  vi.mocked(authFetch).mockImplementation(async (url: string, opts?: RequestInit) => {
    if (String(url).endsWith('/comments') && opts?.method === 'POST') {
      const b = JSON.parse(String(opts.body));
      const c = { ...firstThread[0], id: b._id, text: b.text, authorName: 'Krish', canEdit: true, canDelete: true };
      thread = [c]; return { ok: true, json: async () => ({ comment: c }) } as Response;
    }
    if (String(url).endsWith('/comments')) return { ok: true, json: async () => ({ comments: thread, canComment, as: { name: 'Krish', role: 'Seattle · Director' } }) } as Response;
    if (String(url).endsWith('/counts')) return { ok: true, json: async () => ({ counts: thread.length ? { v1: thread.length } : {} }) } as Response;
    return { ok: false, json: async () => ({}) } as Response;
  });
  render(<VisitsFocusList visits={[plain]} canModify={() => true} canDelete={() => true} />);
  await waitFor(() => expect(vi.mocked(authFetch).mock.calls.some(([u]) => String(u).endsWith('/comments'))).toBe(true));
  fireEvent.click(screen.getByLabelText('More'));
  expect((await screen.findAllByRole('menuitem')).map(b => b.textContent)).toEqual(['Add comment', 'Delete visit']);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Add comment' }));
  const box = await screen.findByLabelText('Add a comment');
  expect(stepNames()).toEqual(['Note', 'Outcome', 'Comments']);
  fireEvent.change(box, { target: { value: 'Call them Thursday' } });
  fireEvent.click(screen.getByText('Post'));
  expect(await screen.findByText('Call them Thursday')).toBeTruthy();
  expect(screen.queryByLabelText('Add a comment')).toBeNull();
  expect(stepNames()).toEqual(['Note', 'Outcome', 'Comments · 1']);
});
it('gives ⋯ to someone who may comment but not delete, with only Add comment in it', async () => {
  thread = [];
  render(<VisitsFocusList visits={[plain]} canModify={() => false} canDelete={() => false} />);
  fireEvent.click(await screen.findByLabelText('More'));
  expect((await screen.findAllByRole('menuitem')).map(b => b.textContent)).toEqual(['Add comment']);
});
it('shows no ⋯ to someone who may neither comment nor delete', async () => {
  thread = []; canComment = false;
  render(<VisitsFocusList visits={[plain]} canModify={() => false} canDelete={() => false} />);
  await waitFor(() => expect(vi.mocked(authFetch).mock.calls.some(([u]) => String(u).endsWith('/comments'))).toBe(true));
  await new Promise(r => setTimeout(r, 20));
  expect(screen.queryByLabelText('More')).toBeNull();
  expect(screen.getByLabelText('View visit')).toBeTruthy();
});

// The rest of the list: empty and loading, opening and closing rows, the name link, View visit and its photos.
it('says why the list is empty, and that it is loading', () => {
  const { rerender } = render(<VisitsFocusList visits={[]} />);
  expect(screen.getByText('No visits for this period.')).toBeTruthy();
  rerender(<VisitsFocusList visits={[]} loading />);
  expect(screen.getByText('Loading…')).toBeTruthy();
  rerender(<VisitsFocusList visits={[]} emptyMessage={<span>No match</span>} />);
  expect(screen.getByText('No match')).toBeTruthy();
});
it('opens one row at a time from the row or its chevron, and keeps the open row when the list changes', () => {
  thread = [];
  const a = { ...plain, _id: 'a', company: 'Alpha Stone', purpose: 'Sales Call' };
  const b = { ...plain, _id: 'b', company: 'Beta Tile', purpose: 'Drop-off' };
  const c = { ...plain, _id: 'c', company: 'Gamma Granite', purpose: 'Quick Note' };
  const opened = () => [...document.querySelectorAll('ul[aria-label="Sales visits"] > li.is-open')].map(li => li.querySelector('.dfx-row-company')?.textContent);
  const { rerender } = render(<VisitsFocusList visits={[a, b]} />);
  expect(opened()).toEqual(['Alpha Stone']); // the first starts open
  fireEvent.click(screen.getAllByLabelText('Show visit details')[0]);
  expect(opened()).toEqual(['Beta Tile']);
  fireEvent.click(screen.getByText('Beta Tile').closest('.dfx-row') as Element);
  expect(opened()).toEqual([]);
  fireEvent.click(screen.getByText('Beta Tile').closest('.dfx-row') as Element);
  rerender(<VisitsFocusList visits={[c, a, b]} />);
  expect(opened()).toEqual(['Beta Tile']); // still there: stays open
  rerender(<VisitsFocusList visits={[c, a]} />);
  expect(opened()).toEqual(['Gamma Granite']); // gone: the first opens
  expect(document.querySelector('li.is-open .dfx-open-title')?.textContent).toContain('Quick Note');
  fireEvent.click(screen.getByLabelText('Hide visit details'));
  expect(opened()).toEqual([]);
});
it('opens the customer from the name without opening the row', () => {
  thread = [];
  const onOpenCustomer = vi.fn();
  render(<VisitsFocusList visits={[plain, { ...plain, _id: 'v2', company: 'Other Co' }]} onOpenCustomer={onOpenCustomer} />);
  fireEvent.click(screen.getByText('Other Co'));
  expect(onOpenCustomer).toHaveBeenCalledWith(expect.objectContaining({ _id: 'v2' }));
  expect([...document.querySelectorAll('ul[aria-label="Sales visits"] > li')].map(li => li.className)).toEqual(['is-open', '']);
});
it('opens View visit with its photos, and hands Edit and Delete back to the page', async () => {
  thread = [];
  vi.mocked(authFetch).mockImplementation(async (url: string) => {
    if (String(url).endsWith('/visits/v1')) return { ok: true, json: async () => ({ visit: { image: ['https://files.example/a.jpg'] } }) } as Response;
    if (String(url).endsWith('/comments')) return { ok: true, json: async () => ({ comments: [], canComment: false, as: null }) } as Response;
    return { ok: true, json: async () => ({ counts: {} }) } as Response;
  });
  const onEdit = vi.fn(); const onDelete = vi.fn();
  render(<VisitsFocusList visits={[plain]} onEdit={onEdit} onDelete={onDelete} />);
  fireEvent.click(screen.getByLabelText('View visit'));
  expect(await screen.findByLabelText('Open photo 1')).toBeTruthy();
  fireEvent.click(screen.getByText('Edit visit'));
  expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ _id: 'v1' }));
  fireEvent.click(screen.getByLabelText('View visit'));
  fireEvent.click(await screen.findByText('Delete visit'));
  expect(onDelete).toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('View visit'));
  fireEvent.click(screen.getAllByLabelText('Close')[0]);
  expect(screen.queryByText('Edit visit')).toBeNull();
});
it('says when View visit could not load the photos', async () => {
  thread = [];
  vi.mocked(authFetch).mockImplementation(async (url: string) => {
    if (String(url).endsWith('/visits/v1')) throw new Error('offline');
    if (String(url).endsWith('/comments')) return { ok: true, json: async () => ({ comments: [], canComment: false, as: null }) } as Response;
    return { ok: true, json: async () => ({ counts: {} }) } as Response;
  });
  render(<VisitsFocusList visits={[plain]} />);
  fireEvent.click(screen.getByLabelText('View visit'));
  expect(await screen.findByText(/load the photos/)).toBeTruthy();
});
it('passes the ⋯ Delete back to the page', async () => {
  thread = []; canComment = false;
  const onDelete = vi.fn();
  render(<VisitsFocusList visits={[plain]} canDelete={() => true} onDelete={onDelete} />);
  fireEvent.click(screen.getByLabelText('More'));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete visit' }));
  expect(onDelete).toHaveBeenCalled();
});

// On a phone (option 1's phone boards): ⋯ is a bottom sheet with the same items, and Add comment opens the comment sheet.
describe('on a phone', () => {
  const phoneVisit = { ...plain, company: 'Solid Stone LLC' };
  const realMatch = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = ((q: string) => ({ matches: true, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => { window.matchMedia = realMatch; document.body.removeAttribute('style'); });

  it('⋯ opens a sheet titled with the customer; Add comment opens "Comment on <customer>"', async () => {
    thread = [];
    render(<VisitsFocusList visits={[phoneVisit]} canModify={() => true} canDelete={() => true} />);
    await waitFor(() => expect(vi.mocked(authFetch).mock.calls.some(([u]) => String(u).endsWith('/comments'))).toBe(true));
    await waitFor(() => expect(screen.queryByRole('menuitem')).toBeNull());
    fireEvent.click(await screen.findByLabelText('More'));
    const sheet = await screen.findByRole('dialog', { name: 'Solid Stone LLC' });
    expect(sheet.textContent).toContain('Sales Visit');
    expect([...sheet.querySelectorAll('.fm-opt')].map(b => b.textContent?.trim())).toEqual(['Add comment', 'Delete visit']);
    expect(sheet.querySelector('.dfx-actions-sep')).not.toBeNull();
    fireEvent.click(screen.getByText('Add comment'));
    expect(await screen.findByRole('dialog', { name: 'Comment on Solid Stone LLC' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Solid Stone LLC' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText('Add a comment'));
  });

  it('the ⋯ sheet closes on ✕, Esc and a tap outside, and Delete visit asks the page', async () => {
    const onDelete = vi.fn();
    render(<VisitsFocusList visits={[phoneVisit]} canModify={() => true} canDelete={() => true} onDelete={onDelete} />);
    await waitFor(() => expect(vi.mocked(authFetch).mock.calls.some(([u]) => String(u).endsWith('/comments'))).toBe(true));
    const open = async () => { fireEvent.click(await screen.findByLabelText('More')); return screen.findByRole('dialog'); };
    await open(); fireEvent.click(screen.getByLabelText('Close'));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.keyDown(await open(), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    const d = await open(); fireEvent.keyDown(d, { key: 'Tab' });
    fireEvent.click(document.querySelector('.dfx-actions-overlay .fm-sheet-backdrop') as Element);
    expect(screen.queryByRole('dialog')).toBeNull();
    await open(); fireEvent.click(screen.getByText('Delete visit'));
    expect(onDelete).toHaveBeenCalledWith(phoneVisit);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
