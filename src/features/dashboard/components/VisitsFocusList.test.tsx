// @vitest-environment jsdom
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import VisitsFocusList from './VisitsFocusList';
import { authFetch } from '../../../api/authFetch';
import { clearVisitCommentCounts } from '../../../api/visitComments';
vi.mock('../../../api/authFetch', () => ({ authFetch: vi.fn() }));
const thread = [{ id: 'k1', visitId: 'v1', authorId: 'u2', authorName: 'Jeremy Wu', authorRole: 'Seattle · Manager', text: 'Will remove from SPS', createdAt: '2026-11-06T18:00:00.000Z', editedAt: null, legacy: '', canEdit: false, canDelete: false }];
beforeEach(() => {
  clearVisitCommentCounts();
  vi.mocked(authFetch).mockImplementation(async (url: string) => {
    if (String(url).endsWith('/comments')) return { ok: true, json: async () => ({ comments: thread, canComment: true, as: { name: 'Krish', role: 'Seattle · Director' } }) } as Response;
    if (String(url).endsWith('/counts')) return { ok: true, json: async () => ({ counts: { v1: 1 } }) } as Response;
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
