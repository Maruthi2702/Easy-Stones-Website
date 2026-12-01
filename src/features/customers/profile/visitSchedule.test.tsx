// @vitest-environment jsdom
// Customer profile → Details → Visit schedule: everyone sees the rhythm and why; only someone who may change it gets the
// Override button; saving needs a reason and shows what the server answered. Customers ⋯ → Visit schedule saves a branch.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const net = vi.hoisted(() => ({
  schedule: {} as Record<string, unknown>, setup: {} as Record<string, unknown>,
  calls: [] as { url: string; method: string; body: unknown }[], put: { status: 200, body: null as unknown }
}));
vi.mock('../../../api/authFetch', () => ({
  authFetch: (url: string, init?: RequestInit) => {
    const method = init?.method || 'GET';
    net.calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (method === 'PUT' && url.includes('/override')) return Promise.resolve(new Response(JSON.stringify(net.put.body ?? net.schedule), { status: net.put.status }));
    if (method === 'DELETE') return Promise.resolve(new Response(JSON.stringify({ ...net.schedule, override: null })));
    if (method === 'PUT') return Promise.resolve(new Response(JSON.stringify(net.put.body ?? { ok: true }), { status: net.put.status }));
    if (url.includes('/api/visit-cadence/setup')) return Promise.resolve(new Response(JSON.stringify(net.setup)));
    return Promise.resolve(new Response(JSON.stringify(net.schedule)));
  }
}));
vi.mock('../../../hooks/useAuth', () => ({ default: () => ({ user: { permissions: [], location: 'Seattle' } }) }));

const VisitScheduleSection = (await import('./VisitScheduleSection')).default;
const VisitScheduleModal = (await import('../visitSchedule/VisitScheduleModal')).default;

const schedule = (extra: Record<string, unknown> = {}) => ({
  customerId: 'c1', location: 'Seattle', level: 1, tracked: true, today: '2026-11-30', weeks: 4, source: 'level', levelWeeks: 4, branchStarted: true,
  lastVisit: '2026-11-01', nextDue: '2026-11-29', override: null, canChange: true, history: [], ...extra
});

beforeEach(() => { net.calls = []; net.put = { status: 200, body: null }; });
afterEach(cleanup);

describe('Details → Visit schedule', () => {
  it('shows the rhythm, why, the last visit and when the next is due', async () => {
    net.schedule = schedule({ canChange: false });
    render(<VisitScheduleSection customerId="c1" />);
    expect(await screen.findByText('Every 4 weeks')).toBeTruthy();
    expect(screen.getByText('Level 1 rule at Seattle')).toBeTruthy();
    expect(screen.getByText(/Nov 1, 2026/)).toBeTruthy();
    expect(screen.getByText('Nov 29, 2026')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Override/ })).toBeNull(); // read only without the switch
  });

  it('says why when it is an override, with the reason and who set it', async () => {
    net.schedule = schedule({ weeks: 8, source: 'override', override: { mode: 'every', weeks: 8, until: '', reason: 'Visits quarterly by agreement', setBy: 'Jeremy', setAt: '2026-11-20T10:00:00Z' }, history: [{ kind: 'override_set', summary: 'Every 8 weeks — Visits quarterly by agreement', by: 'Jeremy', at: '2026-11-20T10:00:00Z' }] });
    render(<VisitScheduleSection customerId="c1" />);
    expect(await screen.findByText('Every 8 weeks')).toBeTruthy();
    expect(screen.getByText('Override: Visits quarterly by agreement')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit override' })).toBeTruthy();
  });

  it('shows a closed-out customer as not on a list, with no Override', async () => {
    net.schedule = schedule({ tracked: false, weeks: null, source: 'none' });
    render(<VisitScheduleSection customerId="c1" />);
    expect(await screen.findByText('Not tracked')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Override/ })).toBeNull();
  });

  it('needs a reason, then saves the override and shows the new rhythm', async () => {
    net.schedule = schedule();
    render(<VisitScheduleSection customerId="c1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Override' }));
    const reason = await screen.findByLabelText(/Reason/);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(net.calls.some((c) => c.method === 'PUT')).toBe(false); // nothing sent without a reason
    fireEvent.change(reason, { target: { value: 'Visits quarterly by agreement' } });
    net.put = { status: 200, body: schedule({ weeks: 8, source: 'override', nextDue: '2027-01-24', override: { mode: 'every', weeks: 8, until: '', reason: 'Visits quarterly by agreement', setBy: 'Jeremy', setAt: '2026-11-30T10:00:00Z' } }) };
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(net.calls.some((c) => c.method === 'PUT')).toBe(true));
    const put = net.calls.find((c) => c.method === 'PUT')!;
    expect(put.url).toContain('/api/visit-cadence/customers/c1/override');
    expect(put.body).toEqual({ mode: 'every', weeks: 8, until: '', reason: 'Visits quarterly by agreement' });
    expect(await screen.findByText('Every 8 weeks')).toBeTruthy();
  });

  it('keeps the form open with the server’s reason when it refuses', async () => {
    net.schedule = schedule();
    render(<VisitScheduleSection customerId="c1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Override' }));
    fireEvent.change(await screen.findByLabelText(/Reason/), { target: { value: 'Visits quarterly by agreement' } });
    net.put = { status: 403, body: { message: 'You can change the visit schedule only for your own branches.' } };
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('You can change the visit schedule only for your own branches.')).toBeTruthy();
    expect(screen.getByLabelText(/Reason/)).toBeTruthy();
  });

  it('shows nothing at all when the server has no answer (no access)', async () => {
    net.schedule = { message: 'Your role can’t open customer profiles.' };
    const { container } = render(<VisitScheduleSection customerId="c1" />);
    await waitFor(() => expect(net.calls.length).toBeGreaterThan(0));
    expect(container.innerHTML).toBe('');
  });
});

describe('Customers ⋯ → Visit schedule', () => {
  const setup = (extra: Record<string, unknown> = {}) => ({
    branches: ['Seattle', 'Atlanta'], location: 'Seattle', started: true, trackingSince: '2026-11-30',
    rules: { 1: 4, 2: 3, 3: null, 4: 1 }, reminderDays: [1, 4], summaryDay: 1, overrides: [], ...extra
  });

  it('loads a branch’s rhythms and reminder days and saves only when something changed', async () => {
    net.setup = setup({ overrides: [{ customerId: 'c9', company: 'Pioneer Countertops', contactName: '', mode: 'none', weeks: null, until: '', reason: 'Closing the shop', setBy: 'Jeremy', setAt: '2026-11-20T10:00:00Z' }] });
    const onClose = vi.fn();
    render(<VisitScheduleModal onClose={onClose} />);
    expect(await screen.findByText('Level 4')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Monday' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Tuesday' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText('Pioneer Countertops')).toBeTruthy();
    expect(screen.getByText(/Not tracked · Closing the shop/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true); // nothing changed yet
    fireEvent.click(screen.getByRole('button', { name: 'Wednesday' }));
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const put = net.calls.find((c) => c.method === 'PUT')!;
    expect(put.url).toContain('/api/visit-cadence/setup/Seattle');
    expect(put.body).toEqual({ rules: { 1: 4, 2: 3, 3: null, 4: 1 }, reminderDays: [1, 3, 4], summaryDay: 1 });
  });

  it('removes a customer’s override from the list', async () => {
    net.setup = setup({ overrides: [{ customerId: 'c9', company: 'Pioneer Countertops', contactName: '', mode: 'every', weeks: 8, until: '', reason: 'Quarterly by agreement', setBy: 'Jeremy', setAt: '2026-11-20T10:00:00Z' }] });
    render(<VisitScheduleModal onClose={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(net.calls.some((c) => c.method === 'DELETE')).toBe(true));
    expect(net.calls.find((c) => c.method === 'DELETE')!.url).toContain('/api/visit-cadence/customers/c9/override');
  });

  it('says a branch that has not started tracking is not tracked until saved', async () => {
    net.setup = setup({ started: false, trackingSince: '', rules: { 1: null, 2: null, 3: null, 4: null }, reminderDays: [], summaryDay: null });
    render(<VisitScheduleModal onClose={() => {}} />);
    expect(await screen.findByText(/Nothing is tracked at Seattle until you save/)).toBeTruthy();
  });
});
