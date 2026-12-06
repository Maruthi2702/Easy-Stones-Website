/**
 * Small, made-up files for every import the audits call (Wave 0 of the Lambda move): the same shapes the real exports
 * have, one or two rows each, so a route runs its whole path — read, parse in a worker thread, plan, write — instead of
 * answering "No file uploaded". Nothing here is real data. The column names come from the readers' own tests.
 */
import { utils, write } from 'xlsx';
import { PDFDocument, StandardFonts } from 'pdf-lib';

const DAY = (n: number) => new Date(Date.now() + n * 86400000);
const iso = (n: number) => DAY(n).toISOString().slice(0, 10);
/** m/d/yyyy, which is how SPS and Amex write a day. */
const us = (n: number) => { const d = DAY(n); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()}`; };

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function workbook(sheets: Array<{ name: string; rows: unknown[][] }>): Buffer {
  const wb = utils.book_new();
  for (const s of sheets) utils.book_append_sheet(wb, utils.aoa_to_sheet(s.rows), s.name);
  return write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

/** From objects: the header row is the keys of the first. */
const fromObjects = (name: string, rows: Array<Record<string, unknown>>) => {
  const head = Object.keys(rows[0]);
  return workbook([{ name, rows: [head, ...rows.map((r) => head.map((h) => r[h] ?? ''))] }]);
};

/** Import from Excel / SPS: one new company and one that the audit's own customer already is. */
export const customerSheet = () => fromObjects('Customers', [
  { Name: 'Imported Audit Stone', 'Contact Name': 'Ira Import', Email: 'ira@imported.audit.test', Phone: '2065550111', Address: '1 Import Way', City: 'Seattle', State: 'WA', Zip: '98101', 'Sales Person1': 'Audit Admin', 'Parent Location': 'Seattle', 'Customer Type': 'Fabricator' },
  { Name: 'Imported Audit Tile', 'Contact Name': 'Tess Tile', Email: 'tess@imported.audit.test', Phone: '2065550112', Address: '2 Import Way', City: 'Seattle', State: 'WA', Zip: '98101', 'Sales Person1': 'Audit Admin', 'Parent Location': 'Seattle', 'Customer Type': 'Builder' }
]);

/** The audit's own customer (Audit Co) under its SPS name, so Connect and Import find one to connect. */
export const spsConnectSheet = () => fromObjects('Customers', [
  { Name: 'Audit Co', 'Contact Name': 'Pat Audit', Email: 'auditco@audit.test', Phone: '2065550100', City: 'Seattle', State: 'WA', 'Sales Person1': 'Audit Admin', 'Parent Location': 'Seattle' },
  { Name: 'Only In SPS Co', 'Contact Name': 'Sam SPS', Email: 'sam@sps.audit.test', Phone: '2065550113', City: 'Seattle', State: 'WA', 'Sales Person1': 'Audit Admin', 'Parent Location': 'Seattle' }
]);

const AMEX_HEADER = ['Date', 'Receipt', 'Description', 'Card Member', 'Account #', 'Amount', 'Extended Details', 'Appears On Your Statement As', 'Address', 'City/State', 'Zip Code', 'Country', 'Reference', 'Category'];
const amexRow = (day: string, desc: string, amount: number, ref: string, account = '-44444', member = 'AUDIT HOLDER') =>
  [day, '', desc, member, account, amount, 'details', desc, '1 Main St', 'SEATTLE WA', '98101', 'UNITED STATES', ref, 'Restaurant-Restaurant'];
export const amexSheet = () => workbook([{ name: 'Transaction Details', rows: [
  ['Transaction Details', `Business Platinum Card® / ${us(-30)} to ${us(-1)}`], ['Prepared for'], ['AUDIT'], ['Account Number'], ['XXXX-XXXXXX-44444'], [],
  AMEX_HEADER,
  amexRow(us(-3), 'AUDIT CAFE', 18.5, 'AMX-AUDIT-1'),
  amexRow(us(-2), 'AUDIT HARDWARE', 64.2, 'AMX-AUDIT-2')
] }]);

const ENCORE_HEADER = ['Posted', 'Occurred', 'Merchant Name', 'Merchant City', 'Merchant State', 'Merchant Zip Code', 'Merchant Country', 'Originating Account Name', 'Originating Account Number',
  'MCC/SIC Code', 'MCC Description', 'Original Amount', 'Original Currency Code', 'Currency Desc', 'Conversion Rate', 'Billed Amount', 'Memo', 'Debit Credit', 'Reference Number', 'Statement Cycle', 'Account Name', 'Account Number'];
const encoreRow = (day: string, merchant: string, amount: number, ref: string) =>
  [day, day, merchant, 'SEATTLE', 'WA', '98101', 'USA', 'AUDIT HOLDER', '448462******4444', '5812', 'EATING PLACES', amount, 'USD', 'US Dollar - (840)', '1.000000000', amount, 'FALSE', 'D', ref, us(10), 'AUDIT CORP', '448462******9799'];
export const encoreSheet = () => workbook([{ name: 'Sheet1', rows: [ENCORE_HEADER, encoreRow(us(-3), 'AUDIT DINER', 22.4, 'ENC-AUDIT-1')] }]);

/** ConstructConnect's "Design Team" sheet: one project, an architect and a contractor on it. */
export const leadsSheet = () => {
  const base = {
    'Project Id': '9001', 'Project Title': 'Audit Heights Apartments', 'Project Value': '4500000', 'Project Stage': 'DESIGN - Schematics', 'Project Subcategory': 'Apartments',
    'Project Bid Date': '', 'Project List Date': `${us(-40)} 5:42:54 AM`, 'Project Last Updated': `${us(-2)} 5:42:08 AM`, 'Project Street Address': '1 Audit Way', 'Project City': 'Seattle',
    'Project County': 'King', 'Project State/Province': 'Washington', 'Project Postal Code': '98101', 'Project Floors': '4', 'Project Floor Area': '60000',
    'Project Floor Area Unit of Measure': 'Square Feet', 'Project Site Area': '1', 'Project Site Area Unit of Measure': 'Acres', 'Project Stage Comments 1': ''
  };
  const company = { 'Company Address': '9 Firm St', 'Company City': 'Seattle', 'Company State/Province': 'Washington', 'Company Postal Code': '98101', 'Company Phone Number': '2065550150' };
  return fromObjects('Design Team', [
    { ...base, 'Company Id': '7001', 'Company Name': 'Audit Architects', 'Company Classification/Role': 'Architect', ...company, 'Company Contact First Name': 'Ann', 'Company Contact Last Name': 'Arch', 'Company Email': 'ann@architects.audit.test' },
    { ...base, 'Company Id': '7002', 'Company Name': 'Audit Builders', 'Company Classification/Role': 'General Contractor', ...company, 'Company Contact First Name': 'Bo', 'Company Contact Last Name': 'Build', 'Company Email': 'bo@builders.audit.test' }
  ]);
};

/** "Inventory In Stock - Detail". */
export const stockSheet = () => fromObjects('Sheet 1', [
  { Product: 'Imported Quartz', SKU: 'SKU-IMP-1', Type: 'SLAB', Category: 'Quartz', 'Serial#': 'IMP-S1', Bundle: 'IMP-B1', 'Slab Number': '1', Block: 'IMP-BLK', 'Instock Qty': 55, 'Available Slabs': 1, 'Available Quantity': 55, Units: 'SF', Supplier: 'Audit Supplier', 'Unit Landed Cost': 14, 'Asset Value': 770, Location: 'Seattle', 'Received Date': iso(-10) },
  { Product: 'Imported Quartz', SKU: 'SKU-IMP-1', Type: 'SLAB', Category: 'Quartz', 'Serial#': 'IMP-S2', Bundle: 'IMP-B1', 'Slab Number': '2', Block: 'IMP-BLK', 'Instock Qty': 54, 'Available Slabs': 1, 'Available Quantity': 54, Units: 'SF', Supplier: 'Audit Supplier', 'Unit Landed Cost': 14, 'Asset Value': 756, Location: 'Seattle', 'Received Date': iso(-10) }
]);

/** "Fast Moving Inventory": its report title is where the period and branch are read from. */
export const inventorySalesSheet = () => workbook([{ name: 'Sheet 1', rows: [
  ['Name', 'SKU', 'Type', 'Category', 'Slabs', 'Quantity', 'UOM', 'Sale Value', 'Cost'],
  ['Imported Quartz', 'SKU-IMP-1', 'SLAB', 'Quartz', 12, 660, 'SF', 9900, 7000]
] }]);

/** In-transit: the header row follows a one-cell script line, like SPS's own export. */
export const transitSheet = () => {
  const headers = ['Image', 'Product', 'SKU', 'PO#', 'PO Date', 'PO ETA Date', 'Supplier SO#', 'SIPL#', 'Slabs', 'Quantity', 'Units', 'Location', 'Supplier', 'Freight Forwarder', 'Ship Date', 'Port ETA Date', 'ETADate', 'Container#', 'Vessel', 'Status'];
  const row: Record<string, string> = { Image: 'No Image', Product: 'Imported Quartz', 'PO#': 'IMP-PO-1', 'PO Date': iso(-30), 'Supplier SO#': '5153', 'SIPL#': 'IMP-PO-1', Slabs: '31 Slabs', Quantity: '2,237.89', Units: 'SF', Location: 'Seattle', Supplier: 'Audit Supplier', 'Ship Date': us(-10), ETADate: us(20), 'Container#': 'TEMU1379996', Status: 'INTRANSIT' };
  return workbook([{ name: 'SPS', rows: [["document.write('');"], headers, headers.map((h) => row[h] ?? '')] }]);
};

/** "Sales by Customer - Monthly" and "Sales by Primary Sales Rep - Monthly": the screen sends these as rows of cells. */
const months = (year: number) => ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].map((m) => `${m} ${String(year).slice(2)}`);
export const customerSalesRows = (year = new Date().getUTCFullYear()): unknown[][] => [
  ['Customer', 'Code', 'Customer Route', 'Primary Sales Person', 'Secondary Sales Person', ...months(year), 'Total', '12 Months Avg.'],
  ['Audit Co', 'AC1', '', 'Audit Admin', '', ...Array.from({ length: 12 }, () => 1000), 12000, 1000]
];
export const repSalesRows = (year = new Date().getUTCFullYear()): unknown[][] => [
  ['Sales Person', ...months(year), 'Total'],
  ['Audit Admin', ...Array.from({ length: 12 }, () => 5000), 60000]
];

/** A one-page packing list laid out the way StoneProfits draws it (positions from the reader's own test), enough for the autofill. */
export async function packingListPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  const t = (str: string, x: number, y: number) => page.drawText(str, { x, y, size: 8, font });
  t('Packinglist#', 491, 748); t('149942', 554, 748); t('Date:', 507, 735); t(us(-1), 538, 735);
  t('Easy Stones - Seattle', 75, 750); t('6012 S 196th St', 75, 738); t('Kent, WA 98032', 75, 727);
  t('Packing List', 257, 675); t('Bill To:', 27, 645); t('Audit Co', 27, 626); t('100 Main St', 27, 617); t('Seattle, WA 98101', 27, 607);
  t('Ship To:', 320, 645); t('Job Name: Audit Co', 320, 626); t('Audit Co', 320, 617); t('100 Main St', 320, 608);
  return Buffer.from(await doc.save());
}

/** A multipart/form-data body with one file and some text fields, the way a browser sends it. */
export function multipart(file: { field: string; filename: string; bytes: Buffer; contentType: string }, fields: Record<string, string> = {}): { bytes: Buffer; contentType: string } {
  const boundary = `----audit${Date.now().toString(16)}`;
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`), file.bytes, Buffer.from(`\r\n--${boundary}--\r\n`));
  return { bytes: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}
