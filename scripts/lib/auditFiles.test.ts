import { describe, expect, it } from 'vitest';
import { readCustomerSheet } from '../../src/utils/customerImport.ts';
import { readAmexActivityWorkbook } from '../../src/utils/amexActivityWorkbook.ts';
import { readEncoreActivityWorkbook } from '../../src/utils/encoreActivityWorkbook.ts';
import { readProjectLeadsWorkbook } from '../../src/utils/projectLeadsWorkbook.ts';
import { parseInventoryStockWorkbook, parseInventorySalesWorkbook } from '../../src/utils/inventoryImport.ts';
import { parseInventoryTransitWorkbook } from '../../src/utils/inventoryTransitImport.ts';
import { readSalesSheet } from '../../src/utils/customerSales.ts';
import { readRepSalesSheet } from '../../src/utils/repSales.ts';
import { itemsToLines, looksLikePackingList, parsePackingList } from '../../src/utils/packingListPdf.ts';
import { extractPdfTextItems } from '../../src/utils/pdfTextItems.ts';
import { amexSheet, customerSalesRows, customerSheet, encoreSheet, inventorySalesSheet, leadsSheet, multipart, packingListPdf, repSalesRows, spsConnectSheet, stockSheet, transitSheet } from './auditFiles.ts';

// The audits are only as good as their files: a fixture the real reader refuses turns every route behind it back into a 400.
describe('the audit fixtures are files the real readers accept', () => {
  it('customer and SPS sheets have rows and headers', () => {
    expect(readCustomerSheet(customerSheet()).rows).toHaveLength(2);
    expect(readCustomerSheet(spsConnectSheet()).rows).toHaveLength(2);
  });
  it('Amex and Encore exports read without problems', () => {
    const amex = readAmexActivityWorkbook(amexSheet());
    expect(amex.problems).toEqual([]);
    expect(amex.lines).toHaveLength(2);
    const encore = readEncoreActivityWorkbook(encoreSheet());
    expect(encore.problems).toEqual([]);
    expect(encore.lines).toHaveLength(1);
  });
  it('the ConstructConnect file reads as one project with two companies', () => {
    const read = readProjectLeadsWorkbook(leadsSheet());
    expect(read.problems).toEqual([]);
    expect(read.projects).toHaveLength(1);
    expect(read.projects[0].companies).toHaveLength(2);
  });
  it('inventory files have every required column', () => {
    expect(parseInventoryStockWorkbook(stockSheet())).toMatchObject({ missingRequired: [] });
    expect(parseInventoryStockWorkbook(stockSheet()).rows).toHaveLength(2);
    expect(parseInventorySalesWorkbook(inventorySalesSheet())).toMatchObject({ missingRequired: [] });
    const transit = parseInventoryTransitWorkbook(transitSheet());
    expect(transit.missingRequired).toEqual([]);
    expect(transit.errors).toEqual([]);
    expect(transit.rows).toHaveLength(1);
  });
  it('both sales reports are accepted as the screen sends them', () => {
    expect(readSalesSheet(customerSalesRows()).problems).toEqual([]);
    expect(readRepSalesSheet(repSalesRows()).problems).toEqual([]);
  });
  it('the packing list is a PDF the reader recognises, and multipart carries it whole', async () => {
    const pdf = await packingListPdf();
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const parsed = parsePackingList(itemsToLines(await extractPdfTextItems(pdf)));
    expect(looksLikePackingList(parsed)).toBe(true);
    expect(parsed.billToName).toBeTruthy();
    const mp = multipart({ field: 'file', filename: 'x.pdf', bytes: pdf, contentType: 'application/pdf' }, { a: 'b' });
    expect(mp.contentType).toMatch(/^multipart\/form-data; boundary=/);
    expect(mp.bytes.includes(pdf)).toBe(true);
  });
});
