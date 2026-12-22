/** A week of facts for the Weekly Report's tests (rules, prompt, draft, routes). Not used by the app. */
import { emptyFacts } from './weeklyReport.ts';
import type { Facts } from './weeklyReport.ts';

export const WEEK = { start: '2026-12-13', end: '2026-12-19' };
export const hex = (n: number) => n.toString(16).padStart(24, '0');

/** Three customers, five visits, a placement, a closed follow-up, a lead, a lost sale and a next week. */
export function sampleFacts(): Facts {
  const f = emptyFacts(WEEK, { id: hex(900), name: 'Jane Rep' }, 'Seattle', 'America/Los_Angeles', '2026-12-19T20:00:00.000Z');
  f.customers = {
    [hex(1)]: { name: 'Acme Stone', city: 'Kent' },
    [hex(2)]: { name: 'Bayside Builders', city: 'Tacoma' },
    [hex(3)]: { name: 'Cedar Kitchens', city: 'Seattle' }
  };
  f.visits = [
    { ref: `v:${hex(11)}`, id: hex(11), customerId: hex(1), day: '2026-12-14', type: 'showroom', label: 'Showroom visit', contact: 'Bob', notes: 'Wants 20 slabs of Calacatta for a condo job in January. Mentioned Stone Depot is 5% cheaper.', outcome: 'Quote to follow', followUp: 'Send the quote', followUpDate: '2026-12-22' },
    { ref: `v:${hex(12)}`, id: hex(12), customerId: hex(1), day: '2026-12-16', type: 'call', label: 'Call', contact: 'Bob', notes: 'Delivery to the job site was two days late last month.', outcome: '', followUp: '', followUpDate: '' },
    { ref: `v:${hex(13)}`, id: hex(13), customerId: hex(2), day: '2026-12-15', type: 'jobsite', label: 'Jobsite visit', contact: '', notes: 'Walked the lobby remodel; they need porcelain samples.', outcome: '', followUp: '', followUpDate: '' },
    { ref: `v:${hex(14)}`, id: hex(14), customerId: hex(3), day: '2026-12-17', type: 'showroom', label: 'Showroom visit', contact: 'Dee', notes: 'Browsing quartz.', outcome: '', followUp: '', followUpDate: '' },
    { ref: `v:${hex(15)}`, id: hex(15), customerId: hex(3), day: '2026-12-18', type: 'call', label: 'Call', contact: 'Dee', notes: '', outcome: 'Left a message', followUp: '', followUpDate: '' }
  ];
  f.resources = [{ ref: `r:${hex(21)}`, id: hex(21), customerId: hex(2), day: '2026-12-15', type: 'tower', label: 'Display tower', family: 'tower', qty: 1, title: 'Quartz tower' }];
  f.followUpsClosed = [{ ref: `f:${hex(31)}`, visitId: hex(31), customerId: hex(3), doneOn: '2026-12-17', note: 'Send samples', outcome: 'Samples dropped off' }];
  f.leads = [{ ref: `p:${hex(41)}`, id: hex(41), title: 'Harbor Point Apartments', city: 'Kent', day: '2026-12-16' }];
  f.lostSales = [{ ref: `l:${hex(51)}`, id: hex(51), customerId: hex(1), customerName: 'Acme Stone', product: 'Calacatta Gold', reason: 'Price', competitor: 'Stone Depot', valueCents: 820000, day: '2026-12-17', notes: '' }];
  f.next.calendar = [{ ref: `s:${hex(61)}`, id: hex(61), customerId: hex(2), day: '2026-12-21', time: '9:00 AM', type: 'Visit', notes: 'Bring porcelain samples' }];
  f.next.followUpsDue = [{ ref: `d:${hex(11)}`, visitId: hex(11), customerId: hex(1), dueOn: '2026-12-22', note: 'Send the quote', overdue: false }];
  f.next.overdueCustomers = [{ ref: `c:${hex(3)}`, customerId: hex(3), dueOn: '2026-12-10', daysOverdue: 9, level: 'Level - 2' }];
  f.numbers = {
    visitsTotal: 5, visitsByType: [{ type: 'showroom', label: 'Showroom visit', count: 2 }, { type: 'call', label: 'Call', count: 2 }, { type: 'jobsite', label: 'Jobsite visit', count: 1 }],
    customersSeen: 3, newCustomers: 1, displaysPlaced: 1, bindersPlaced: 0, followUpsClosed: 1
  };
  f.sales = { month: '2026-12', monthName: 'December', salesCents: 8420000, goalCents: 12000000, asOf: '2026-12-18' };
  return f;
}
