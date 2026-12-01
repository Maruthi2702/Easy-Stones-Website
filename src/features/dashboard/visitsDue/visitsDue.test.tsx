// @vitest-environment jsdom
// Dashboard → Visits → "Visits due": a rep sees their own customers and can plan them; a manager on My team sees each
// rep's numbers with Remind; a branch with nothing tracked shows no panel at all.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const net = vi.hoisted(() => ({ week: {} as Record<string, unknown>, calls: [] as { url: string; init?: RequestInit }[], remind: { status: 200, body: {} as Record<string, unknown> } }));
vi.mock('../../../api/authFetch', () => ({
  authFetch: (url: string, init?: RequestInit) => {
    net.calls.push({ url, init });
    if (url.includes('/api/visit-cadence/remind')) return Promise.resolve(new Response(JSON.stringify(net.remind.body), { status: net.remind.status }));
    return Promise.resolve(new Response(JSON.stringify(net.week)));
  }
}));

const VisitsDuePanel = (await import('./VisitsDuePanel')).default;
const { reqFor, groupItems, dueLine, panelCount } = await import('./visitsDue');

const item = (customerId: string, company: string, status: 'overdue' | 'due' | 'done', extra: Record<string, unknown> = {}) => ({
  customerId, company, contactName: '', city: '', level: 'Level - 1', location: 'Seattle', weeks: 4, source: 'level' as const,
  status, dueOn: '2026-11-27', daysOverdue: status === 'overdue' ? 3 : 0, plannedOn: '', ...extra
});
const person = (id: string, name: string, items: ReturnType<typeof item>[], extra: Record<string, unknown> = {}) => {
  const left = items.filter((i) => i.status !== 'done');
  return {
    id, name, branch: 'Seattle', today: '2026-11-30', week: { start: '2026-11-29', end: '2026-12-05' }, you: false, canRemind: false, onLeave: false, daysOff: [], notDue: 0,
    summary: { target: items.length, done: items.length - left.length, overdue: left.filter((i) => i.status === 'overdue').length, planned: left.filter((i) => i.plannedOn).length, left: left.length, unplanned: left.filter((i) => !i.plannedOn).length },
    lastWeek: { target: 9, done: 7, onLeave: false, missed: [] }, items, ...extra
  };
};
const props = { people: [] as string[], onPlanVisit: vi.fn(), onViewDetails: vi.fn() };

beforeEach(() => { net.calls = []; props.onPlanVisit.mockClear(); props.onViewDetails.mockClear(); });
afterEach(cleanup);

describe('the panel’s rules', () => {
  it('asks for the People filter’s ids, or the team when it is My team', () => {
    expect(reqFor([])).toBe('team');
    expect(reqFor(['a', 'b'])).toBe('a,b');
  });

  it('groups the list and words each row', () => {
    const items = [item('1', 'A', 'overdue'), item('2', 'B', 'due'), item('3', 'C', 'done')];
    expect(Object.values(groupItems(items)).map((g) => g.length)).toEqual([1, 1, 1]);
    expect(dueLine(items[0]!)).toBe('Overdue 3 days · was due Fri, Nov 27');
    expect(dueLine(items[2]!)).toBe('Visited this week');
    expect(panelCount([person('a', 'A', items), person('b', 'B', items, { onLeave: true })])).toEqual({ left: 2, target: 3 });
  });
});

describe('Visits due', () => {
  it('shows a rep their own list, overdue first, and plans a customer on the Calendar', async () => {
    net.week = { today: '2026-11-30', canViewTeam: false, people: [person('me', 'Maria', [
      item('c1', 'Cascade Stoneworks', 'overdue'), item('c2', 'Rainier Surfaces', 'due', { plannedOn: '2026-12-02', dueOn: '2026-12-03' }), item('c3', 'Emerald Fabrication', 'done')
    ], { you: true })] };
    render(<VisitsDuePanel {...props} people={['me']} />);
    expect(await screen.findByText('Cascade Stoneworks')).toBeTruthy();
    expect(screen.getByText(/2 customers to visit this week/)).toBeTruthy();
    expect(screen.getByText('2 to go')).toBeTruthy();
    expect(screen.getByText('Planned Wed')).toBeTruthy();
    expect(net.calls[0]!.url).toContain('/api/visit-cadence/week?reps=me');
    fireEvent.click(screen.getByRole('button', { name: /Plan visit/ }));
    expect(props.onPlanVisit).toHaveBeenCalledWith('c1');
    fireEvent.click(screen.getByText('Cascade Stoneworks'));
    expect(props.onViewDetails).toHaveBeenCalledWith('c1', 'Cascade Stoneworks');
  });

  it('says a rep is caught up when nothing is left', async () => {
    net.week = { today: '2026-11-30', canViewTeam: false, people: [person('me', 'Maria', [item('c3', 'Emerald Fabrication', 'done')], { you: true })] };
    render(<VisitsDuePanel {...props} people={['me']} />);
    expect(await screen.findByText(/You’re caught up/)).toBeTruthy();
    expect(screen.getByText('All done')).toBeTruthy();
  });

  it('shows a manager each rep with their numbers, only others’ rows read-only, and sends a Remind', async () => {
    net.week = { today: '2026-11-30', canViewTeam: true, people: [
      person('a1', 'Maria Ortiz', [item('c1', 'Cascade Stoneworks', 'overdue')], { canRemind: true }),
      person('a2', 'Jon Tate', [item('c4', 'Harbor Granite', 'done')]),
      person('a3', 'Dee Away', [], { onLeave: true })
    ] };
    net.remind = { status: 200, body: { ok: true, name: 'Maria Ortiz', email: true, push: false } };
    render(<VisitsDuePanel {...props} people={[]} />);
    expect(await screen.findByText('Maria Ortiz')).toBeTruthy();
    expect(net.calls[0]!.url).toContain('reps=team');
    expect(screen.getByText(/0 of 1 this week · 1 overdue · last week 7 of 9/)).toBeTruthy();
    expect(screen.getByText('On leave this week')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Plan visit/ })).toBeNull(); // not their rows to plan
    expect(screen.getAllByRole('button', { name: /Remind/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /Remind/ }));
    expect(await screen.findByText('Reminder sent to Maria Ortiz by email.')).toBeTruthy();
    const post = net.calls.find((c) => c.url.includes('/remind'))!;
    expect(JSON.parse(String(post.init?.body))).toEqual({ userId: 'a1' });
  });

  it('shows the server’s reason when a Remind is refused', async () => {
    net.week = { today: '2026-11-30', canViewTeam: true, people: [person('a1', 'Maria Ortiz', [item('c1', 'Cascade Stoneworks', 'overdue')], { canRemind: true }), person('a2', 'Jon Tate', [item('c4', 'Harbor Granite', 'due')])] };
    net.remind = { status: 409, body: { message: 'Maria Ortiz was already reminded today.' } };
    render(<VisitsDuePanel {...props} people={[]} />);
    fireEvent.click(await screen.findByRole('button', { name: /Remind/ }));
    expect(await screen.findByText('Maria Ortiz was already reminded today.')).toBeTruthy();
  });

  it('shows no panel when nothing is tracked for anyone', async () => {
    net.week = { today: '2026-11-30', canViewTeam: false, people: [person('me', 'Maria', [], { you: true })] };
    const { container } = render(<VisitsDuePanel {...props} people={['me']} />);
    await waitFor(() => expect(net.calls.length).toBeGreaterThan(0));
    await waitFor(() => expect(container.querySelector('.vdue')).toBeNull());
    expect(screen.queryByText('Visits due')).toBeNull();
  });
});

describe('Visits due when it cannot load', () => {
  it('stays out of the way: no box and no error (no access, or the tables are not on the database yet)', async () => {
    const original = net.week;
    net.week = { message: 'Could not load the visits due.' };
    const { container } = render(<VisitsDuePanel {...props} people={['me']} />);
    await waitFor(() => expect(net.calls.length).toBeGreaterThan(0));
    // The answer has no people, so there is nothing to list: no panel.
    await waitFor(() => expect(container.querySelector('.vdue')).toBeNull());
    expect(screen.queryByText(/Could not load/)).toBeNull();
    net.week = original;
  });
});
