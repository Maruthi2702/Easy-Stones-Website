// @vitest-environment jsdom
// Customer profile → Details (option C): the visit schedule leads with Plan visit and the cycle bar, a short "worth a
// look" row appears only while it is true, and Account & security stays Admin-only.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';

const net = vi.hoisted(() => ({ schedule: {} as Record<string, unknown> }));
vi.mock('../../../api/authFetch', () => ({ authFetch: () => Promise.resolve(new Response(JSON.stringify(net.schedule))) }));
vi.mock('../../../hooks/useAuth', () => ({ default: () => ({ user: { permissions: [], location: 'Seattle' } }) }));

const CustomerDetailsTab = (await import('../list/CustomerDetailsTab')).default;

afterEach(() => cleanup());
const noop = () => {};
const schedule = (extra: Record<string, unknown> = {}) => ({
  customerId: 'c1', location: 'Seattle', level: 2, tracked: true, today: '2026-12-01', weeks: 6, source: 'level', levelWeeks: 6, branchStarted: true,
  lastVisit: '2026-12-01', nextDue: '2027-01-12', override: null, canChange: true, history: [], ...extra
});
const customer = { _id: 'c1', company: 'CFM - Seattle', receiveMarketing: false, marketingEmail: 'jed.kittell@cfmfloors.com', modaDisplay: 'No', modaBinder: '0', resources: [], visits: [] };
const props = {
  customer, detail: null, levelLabel: 'Level 2 (20% Margin)', quickNote: '', onQuickNoteChange: noop, onSaveQuickNote: noop, savingNote: false, noteSaved: false,
  canManageAccount: false, accountStatus: null, onToggleActive: noop, resetPassword: '', onResetPasswordChange: noop, onResetPassword: noop
};

describe('Details tab', () => {
  it('leads with the next visit, its cycle and Plan visit', async () => {
    net.schedule = schedule();
    const onPlanVisit = vi.fn();
    render(<CustomerDetailsTab {...props} onPlanVisit={onPlanVisit} />);
    expect(await screen.findByText('Jan 12, 2027')).toBeTruthy();
    expect(screen.getByText('On track')).toBeTruthy();
    expect(screen.getByText('in 6 weeks · every 6 weeks')).toBeTruthy();
    expect(screen.getByRole('img', { name: /Today · day 0 of 42, from Dec 1 to Jan 12/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Plan visit' }));
    expect(onPlanVisit).toHaveBeenCalledTimes(1);
  });

  it('has no Plan visit button when the viewer has no dashboard to plan on', async () => {
    net.schedule = schedule();
    render(<CustomerDetailsTab {...props} />);
    await screen.findByText('Jan 12, 2027');
    expect(screen.queryByRole('button', { name: 'Plan visit' })).toBeNull();
  });

  it('shows the level as a chip with its margin, and marketing as a state', async () => {
    net.schedule = schedule();
    render(<CustomerDetailsTab {...props} />);
    const pricing = screen.getByLabelText('Pricing and Moda');
    expect(within(pricing).getByText('Level 2')).toBeTruthy();
    expect(within(pricing).getByText('20% Margin')).toBeTruthy();
    const marketing = screen.getByLabelText('Marketing');
    expect(within(marketing).getByText('Unsubscribed')).toBeTruthy();
    expect(within(marketing).getByRole('link', { name: 'jed.kittell@cfmfloors.com' }).getAttribute('href')).toBe('mailto:jed.kittell@cfmfloors.com');
  });

  it('says what is worth a look, with Add resource only when the viewer may add one', () => {
    net.schedule = schedule();
    const onAddResource = vi.fn();
    const { rerender } = render(<CustomerDetailsTab {...props} onAddResource={onAddResource} />);
    const row = screen.getByLabelText('Worth a look');
    expect(within(row).getByText('Unsubscribed from marketing email.')).toBeTruthy();
    expect(within(row).getByText('No resources placed yet.')).toBeTruthy();
    fireEvent.click(within(row).getByRole('button', { name: 'Add resource' }));
    expect(onAddResource).toHaveBeenCalled();
    rerender(<CustomerDetailsTab {...props} />);
    expect(screen.queryByRole('button', { name: 'Add resource' })).toBeNull();
  });

  it('says nothing about resources while the history loads, and nothing at all when all is well', () => {
    net.schedule = schedule();
    const { rerender } = render(<CustomerDetailsTab {...props} historyLoading />);
    expect(screen.queryByText('No resources placed yet.')).toBeNull();
    rerender(<CustomerDetailsTab {...props} customer={{ ...customer, receiveMarketing: true, resources: [{ _id: 'r1' }] }} />);
    expect(screen.queryByLabelText('Worth a look')).toBeNull();
  });

  it('keeps Account & security for admins', () => {
    net.schedule = schedule();
    const { rerender } = render(<CustomerDetailsTab {...props} />);
    expect(screen.queryByLabelText('Account and security')).toBeNull();
    rerender(<CustomerDetailsTab {...props} canManageAccount />);
    expect(screen.getByLabelText('Account and security')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Deactivate account' })).toBeTruthy();
  });

  it('shows the snapshot alone when the visit schedule has no answer', () => {
    net.schedule = { message: 'no access' };
    render(<CustomerDetailsTab {...props} />);
    expect(screen.getByLabelText('Summary')).toBeTruthy();
    expect(screen.queryByLabelText('Visit schedule')).toBeNull();
  });
});
