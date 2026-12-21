// @vitest-environment jsdom
// "Already on the schedule" on the Add / Edit delivery form: asked while the number is typed,
// refused again by a save, and the two buttons. API and socket are faked.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';

const day = (n: number) => {
  const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const week = [
  { id: 'd1', deliveryType: 'jobsite', truckId: 'drv_angel', date: day(0), routeNumber: 1, status: 'scheduled', customerName: 'Pacific Granite', address: '1 Main St, Seattle', soNumber: 'SO-48213', salesRepName: 'Krish', location: 'Seattle' },
  { id: 'd2', deliveryType: 'jobsite', truckId: 'drv_angel', date: day(1), routeNumber: 1, status: 'scheduled', customerName: 'Stone River', soNumber: 'SO-48300', location: 'Seattle' }
];
const taken = { code: 'number_taken', error: 'Already on the schedule: Seattle, Dec 22, scheduled. Delivering the rest of this order? Add /2 to the number (for example SO-48300/2).', number: 'SO-48300', location: 'Seattle', status: 'scheduled', deliveryType: 'jobsite', canOpen: true, canMove: true, moveVia: 'assignment', existingId: 'd2', truckId: 'drv_angel', date: day(1), createdBy: 'Pat' };

const calls: { method: string; url: string; body?: string }[] = [];
let postStatus = 200;
const answer = (url: string, init: { method?: string; body?: string } = {}) => {
  const method = init.method || 'GET';
  calls.push({ method, url, body: init.body });
  const json = (data: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }));
  if (/\/api\/deliveries\/number-check/.test(url)) {
    const number = new URL(url, 'http://x').searchParams.get('number') || '';
    if (/48300$/.test(number)) return json({ number, twin: taken, related: [] });
    if (/^48213$/.test(number)) return json({ number, twin: null, related: [{ id: 'p1', number: '48213-1', location: 'Seattle', status: 'scheduled', canOpen: true }] });
    return json({ number, twin: null, related: [] });
  }
  if (method === 'POST' && /\/api\/deliveries$/.test(url)) return postStatus === 409 ? json(taken, 409) : json({ ...week[0], ...JSON.parse(init.body || '{}') });
  if (method === 'PATCH' && /\/assignment$/.test(url)) return json({ ...week[1], date: JSON.parse(init.body || '{}').date });
  if (/\/api\/deliveries\/d2(\?|$)/.test(url)) return json(week[1]);
  if (/\/api\/deliveries\/d1(\?|$)/.test(url)) return json(week[0]);
  if (/pending=true|cancelled=true/.test(url)) return json([]);
  if (/\/api\/deliveries\?/.test(url)) return json(week);
  if (/\/api\/daily-reports\/submitted-days/.test(url)) return json({ days: [] });
  if (/\/api\/delivery-columns/.test(url)) return json({});
  if (/\/api\/salesreps/.test(url)) return json({ data: [{ _id: 'u3', name: 'Angel', username: 'angel', role: 'driver', isDeliveryDriver: true, isActive: true, assignedLocations: ['Seattle'] }] });
  return json([]);
};
vi.mock('../../../api/authFetch', () => ({ authFetch: (u: string, i?: { method?: string; body?: string }) => answer(u, i), resetSessionExpiredGuard() {} }));
vi.mock('socket.io-client', () => ({ io: () => ({ on() { return this; }, off() { return this; }, emit() { return this; }, disconnect() {}, connected: false }) }));
if (!Element.prototype.scrollTo) Element.prototype.scrollTo = function scrollTo() {};
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = function scrollIntoView() {};

const { DeliveryScheduleTab } = await import('../index');
const { clearScheduleCache } = await import('../../../api/deliverySchedule');

const OFFICE = {
  _id: 'u1', id: 'u1', username: 'krish', name: 'Krish', role: 'admin', location: 'Seattle', assignedLocations: ['*'],
  permissions: ['view_delivery_schedule', 'edit_delivery_schedule', 'delete_delivery_schedule']
};
const wait = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const settle = async () => { for (let i = 0; i < 10; i++) await wait(10); };
const openEdit = async () => {
  render(<DeliveryScheduleTab currentUser={OFFICE} locationsList={['Seattle', 'Spokane']} customerOptions={[]} />);
  await settle();
  const chip = [...document.querySelectorAll('.manifest-ticket-chip')].find((e) => e.textContent?.includes('Pacific Granite')) as Element;
  fireEvent.click(chip);
  await settle();
};
const typeNumber = async (value: string) => {
  fireEvent.change(document.getElementById('df-soNumber') as HTMLInputElement, { target: { value } });
  await wait(600); // the lookup waits for a pause in typing
  await settle();
};
const lookups = () => calls.filter((c) => /number-check/.test(c.url));

beforeEach(() => { clearScheduleCache(); calls.length = 0; postStatus = 200; try { sessionStorage.clear(); localStorage.clear(); } catch { /* */ } });
afterEach(cleanup);

describe('Add / Edit delivery: the number is already on the schedule', () => {
  it('does not ask about a ticket’s own, unchanged number', async () => {
    await openEdit();
    expect((document.getElementById('df-soNumber') as HTMLInputElement).value).toBe('SO-48213');
    await wait(600);
    expect(lookups()).toHaveLength(0);
    expect(screen.queryByText(/Already on the schedule/)).toBeNull();
  });

  it('asks as the number is typed and shows where it is, who put it there, and both buttons', async () => {
    await openEdit();
    await typeNumber('SO-48300');
    const notice = screen.getByRole('alert');
    expect(notice.textContent).toMatch(/Already on the schedule: Seattle/);
    expect(notice.textContent).toMatch(/Put on the schedule by Pat/);
    expect(screen.getByRole('button', { name: 'Open it' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Move it to this day' })).toBeTruthy();
    expect(lookups().at(-1)?.url).toMatch(/number=SO-48300.*deliveryType=jobsite.*excludeId=d1|excludeId=d1/);
  });

  it('waits for a pause in typing: one question for a burst of keys', async () => {
    await openEdit();
    for (const v of ['S', 'SO', 'SO-', 'SO-4']) fireEvent.change(document.getElementById('df-soNumber') as HTMLInputElement, { target: { value: v } });
    await wait(600);
    expect(lookups()).toHaveLength(1);
  });

  it('a free number says nothing; another part of the same order is only mentioned', async () => {
    await openEdit();
    await typeNumber('SO-1');
    expect(screen.queryByRole('alert')).toBeNull();
    await typeNumber('48213');
    expect(screen.queryByRole('alert')).toBeNull();
    const note = screen.getByRole('status', { name: '' });
    expect(note.textContent).toMatch(/48213-1 is on the schedule at Seattle/);
    expect(note.textContent).toMatch(/another part of the same delivery, that’s fine/);
  });

  it('Move it to this day moves that ticket by the board’s own assignment write and closes the form', async () => {
    await openEdit();
    await typeNumber('SO-48300');
    fireEvent.click(screen.getByRole('button', { name: 'Move it to this day' }));
    await settle();
    const move = calls.find((c) => c.method === 'PATCH' && /\/deliveries\/d2\/assignment/.test(c.url));
    expect(move).toBeTruthy();
    expect(JSON.parse(move!.body!)).toMatchObject({ truckId: 'drv_angel', deliveryType: 'jobsite', date: day(0) });
    expect(document.getElementById('df-soNumber')).toBeNull(); // the form closed
  });

  it('Open it opens that ticket in the form; with typed changes it asks first', async () => {
    await openEdit();
    await typeNumber('SO-48300');
    fireEvent.change(document.getElementById('df-notes') as HTMLTextAreaElement, { target: { value: 'gate code 1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open it' }));
    await settle();
    // two changes typed (number, notes): the first tap only asks
    expect((document.getElementById('df-soNumber') as HTMLInputElement).value).toBe('SO-48300');
    fireEvent.click(screen.getByRole('button', { name: 'Discard what I typed and open it' }));
    await settle();
    expect((document.getElementById('df-soNumber') as HTMLInputElement).value).toBe('SO-48300');
    expect(calls.some((c) => c.method === 'GET' && /\/api\/deliveries\/d2(\?|$)/.test(c.url))).toBe(true);
    expect(screen.queryByRole('button', { name: 'Open it' })).toBeNull(); // now it is that ticket's own number
  });

  it('a save the server refuses shows the same notice and keeps the form open', async () => {
    await openEdit();
    postStatus = 409;
    fireEvent.change(document.getElementById('df-soNumber') as HTMLInputElement, { target: { value: 'SO-48301' } });
    // the as-you-type answer is "free"; the save is what finds the race
    fireEvent.click(screen.getByRole('button', { name: /Save/i }));
    await settle();
    expect(screen.getByRole('alert').textContent).toMatch(/Already on the schedule: Seattle/);
    expect(document.getElementById('df-soNumber')).toBeTruthy();
    // changing the number clears it
    await typeNumber('SO-48302');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
