// @vitest-environment jsdom
import { afterEach, it, expect, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import VisitsFocusList from './VisitsFocusList';
vi.mock('../../../api/authFetch', () => ({ authFetch: vi.fn() }));
afterEach(cleanup);
it('shows a date-only visit on its stored calendar day, including in Pacific time', () => {
  render(<VisitsFocusList visits={[{ _id: 'v1', date: '2026-10-31', customerName: 'Example' }]} />);
  expect(screen.getByText('OCT')).toBeTruthy(); expect(screen.getByText('31')).toBeTruthy();
});
// The open row is the Story flow card (owner, 2026-12-03): a timeline of what the
// visit says — the manager / HQ comments included — and no date of its own.
it('shows note, outcome, comments, follow-up and next steps as a timeline in the open visit', () => {
  render(<VisitsFocusList visits={[{ _id: 'v1', customerId: 'c1', customer: 'Solid Stone LLC', date: '2026-11-05', purpose: 'Sales Visit', createdByName: 'Krish', notes: 'Walked the showroom', outcome: 'Liked two colours', followUp: 'Send prices', followUpDate: '2026-12-09', managerComment: 'Will remove from SPS', headquartersComment: 'Removed', nextAction: 'Call Chris' }]} />);
  const steps = [...document.querySelectorAll('.dfx-step')].map(n => n.textContent);
  expect(steps).toEqual([
    'NoteWalked the showroom', 'OutcomeLiked two colours', 'Manager commentWill remove from SPS', 'HQ commentRemoved',
    'Next · follow-upDec 9Send prices', 'Next stepsCall Chris'
  ]);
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
