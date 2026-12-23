// Synthetic data for the CC Receipts audit: made-up people, merchants and amounts; no production data.
// Deterministic (seeded). Used by capture.mjs / probe.mjs.
export const TODAY = '2026-12-22';
export const MONTH = '2026-12';
let seed = 11;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const oid = (n) => n.toString(16).padStart(24, '0');
const dayAdd = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

export const people = [
  { id: oid(1), name: 'Alex Stone', location: 'Seattle', kind: 'accounting' },
  { id: oid(2), name: 'Priya Raman', location: 'Seattle', kind: 'staff' },
  { id: oid(3), name: 'Marco Delgado', location: 'Seattle', kind: 'staff' },
  { id: oid(4), name: 'Dana Whitfield-Okonkwo', location: 'Kent', kind: 'staff' },
  { id: oid(5), name: 'Sam Lee', location: 'Kent', kind: 'manager' }
];
export const categories = [['fuel', 'Fuel'], ['meals', 'Meals & entertainment'], ['supplies', 'Office supplies'], ['travel', 'Travel'], ['shop', 'Shop & yard supplies']]
  .map(([name, label], order) => ({ _id: oid(500 + order), name, label, order, active: true, fields: { customer: name === 'meals', attendees: false, purpose: false, recurring: false, note: name === 'meals' }, subcategories: [] }));
const cards = people.map((p, i) => ({ _id: oid(300 + i), userId: p.id, label: `${p.name.slice(0, 4).toUpperCase()}${12000 + i}`, issuer: i % 3 === 2 ? 'encore' : 'amex', lastDigits: String(12000 + i), active: true, amexName: p.name.toUpperCase(), statementName: p.name.toUpperCase(), location: p.location }));
export { cards };
const merchants = [['Shell', 'fuel'], ['Chevron', 'fuel'], ['Home Depot', 'shop'], ['Costco Wholesale', 'supplies'], ['Chipotle', 'meals'], ['Uline', 'supplies'], ['Delta Air Lines', 'travel'], ['Fastenal', 'shop'], ['Marriott Bellevue', 'travel'], ['Jinya Ramen Bar & Restaurant Group Seattle', 'meals']];
const statusMix = ['waiting', 'waiting', 'approved', 'approved', 'approved', 'approved', 'sent_back', 'missing', 'missing', 'waiting'];

export function expenses(n = 60, { everyone = true } = {}) {
  seed = 11; const out = [];
  for (let i = 0; i < n; i++) {
    const p = everyone ? people[i % people.length] : people[1];
    const card = cards.find((c) => c.userId === p.id);
    const [merchant, cat] = pick(merchants); const status = statusMix[i % statusMix.length];
    const date = dayAdd(TODAY, -Math.floor(i / 3)); const cents = 1200 + Math.floor(rnd() * 42000);
    const hasFile = status !== 'missing';
    out.push({
      id: oid(10000 + i), userId: p.id, holderName: p.name, holderKind: p.kind, cardId: card._id, cardLabel: card.label, issuer: card.issuer, location: p.location,
      date, merchant, cents, subtotalCents: null, feesCents: null, taxCents: null, tipCents: null,
      category: status === 'missing' ? '' : cat, subcategory: '', customerId: '', customerName: '', attendees: [], purpose: '', note: i % 4 === 0 ? 'Quarterly stock for the Kent yard' : '', recurring: false,
      receiptUrl: hasFile ? `/api/card-receipts/files/img_1797990000000_${oid(90000 + i)}.jpg` : '', moreReceipts: [], lostReason: '', statementKind: '', noReceipt: null, chargeChange: i === 7 ? { was: { date, cents: cents - 500 }, now: { date, cents } } : null,
      status, approval: status === 'approved' ? { by: oid(1), byName: 'Alex Stone', at: `${date}T18:00:00.000`, comment: '', as: 'accounting' } : null, secondApproval: null,
      ask: null, needsSecond: cents >= 15000, chips: [{ key: 'accounting', label: status === 'approved' ? 'Accounting ✓ Alex' : 'Accounting — waiting', by: '', done: status === 'approved' }],
      waitingReason: status === 'waiting' ? 'accounting' : null,
      actions: { approve: status === 'waiting' ? 'accounting' : null, sendBack: status === 'waiting', ask: status === 'waiting', withdrawAsk: false, answer: false, reopen: status === 'approved', fillDetails: false, markNoReceipt: status === 'missing', unmarkNoReceipt: false, verifyChange: false },
      reminders: {}, sentBack: status === 'sent_back' ? { by: oid(1), byName: 'Alex Stone', at: `${date}T18:00:00.000`, comment: 'Photo is cut off, please retake it.' } : null, voided: null,
      createdAt: `${date}T10:00:00.000`, updatedAt: `${date}T10:30:00.000`, mine: p.id === people[0].id,
      history: [{ at: `${date}T10:00:00.000`, by: p.name, action: 'created', changes: '' }, { at: `${date}T10:30:00.000`, by: p.name, action: 'edited', changes: 'Total $41.20 → $42.20; Category Fuel → Meals' }, ...(status === 'approved' ? [{ at: `${date}T18:00:00.000`, by: 'Alex Stone', action: 'approved', changes: '' }] : [])],
      onStatement: i % 2 === 0, addedByName: '', addedById: '', canDecide: status === 'waiting'
    });
  }
  return out;
}

/** A synthetic receipt picture (a made-up store, made-up items): what GET /files/<name> answers. */
export const receiptSvg = (w = 600, h = 1000) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 600 1000"><rect width="600" height="1000" fill="#f4f1ea"/>
<text x="300" y="90" font-family="monospace" font-size="38" text-anchor="middle" fill="#222">SAMPLE FUEL &amp; MART</text><text x="300" y="130" font-family="monospace" font-size="22" text-anchor="middle" fill="#444">100 Example Way, Nowhere</text>
${['Unleaded 21.4 gal  $78.20', 'Car wash          $9.00', 'Coffee            $3.49', 'Tax               $0.00', 'TOTAL            $90.69', 'VISA ****0000', 'SYNTHETIC RECEIPT - NOT REAL'].map((t, i) => `<text x="60" y="${240 + i * 56}" font-family="monospace" font-size="26" fill="#222">${t}</text>`).join('')}</svg>`;

export const statements = () => ({
  lines: [['r1', 'CHEVRON 0207730 KENT WA', 5840, 'missing'], ['r2', 'JINYA RAMEN BAR SEATTLE WA', 11579, 'matched'], ['r3', 'MYFREIGHTWORLDCARRIEOVERLAND PARK KS', 35000, 'matched'], ['r4', 'ONLINE PAYMENT - THANK YOU', -4052163, 'no_receipt'], ['r5', 'OFFICE DEPOT #612', 9800, 'no_card']]
    .map(([reference, description, cents, status], i) => ({ reference, date: dayAdd(TODAY, -i), description, cardMember: 'PRIYA RAMAN', digits: '12001', cents, kind: cents < 0 ? 'credit' : 'charge', amexCategory: '', cityState: '', cardId: cards[1]._id, cardLabel: cards[1].label, holderId: people[1].id, holderName: people[1].name, expenseId: status === 'matched' || status === 'missing' ? oid(10000 + i) : null, expenseStatus: status === 'matched' ? 'waiting' : status === 'missing' ? 'missing' : null, status, issuer: 'amex' })),
  unknownCards: [], unheldCards: [], missingNow: { count: 12, cents: 98765 }, missingByBank: { amex: { count: 12, cents: 98765 }, encore: { count: 0, cents: 0 } }, missingMonthByBank: { amex: { count: 12, cents: 98765 }, encore: { count: 0, cents: 0 } },
  imports: [{ issuer: 'amex', id: 'i1', fileName: 'Amex activity Dec.xlsx', periodFrom: '2026-11-28', periodTo: '2026-12-27', lines: 1065, added: 1065, chargesCents: 23254199, byName: 'Alex Stone', at: '2026-12-20T17:00:00.000', statementMonth: '2026-12', hasFile: true }],
  monthImports: [], people: people.map((p) => ({ id: p.id, name: p.name, role: 'sales_rep', location: p.location, active: true, card: '', encoreCard: '' })), missingFrom: '2026-10-26'
});
