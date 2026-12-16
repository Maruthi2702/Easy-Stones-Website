import { expect, test } from 'playwright/test';
import { mockApi, staff } from '../../../e2e/fixtures.ts';

// The older QA journey still looks for the removed "Edit bill details" screen.
// This checks failure recovery against the current inline form on desktop and phone.
test('current form retains details after 503 and successfully retries', async ({ page }) => {
  await mockApi(page, true);
  await page.route('**/api/user/me', r => r.fulfill({ json: staff }));
  const saves: Record<string, unknown>[] = [];
  await page.route('**/api/card-receipts/expenses', async route => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    saves.push(body);
    if (saves.length === 1) return route.fulfill({ status: 503, json: { message: 'Accounting is temporarily unavailable. Try again.' } });
    return route.fulfill({ status: 201, json: { expense: {
      ...body, userId: 'u1', holderName: 'Alex Stone', cardId: 'c1', cardLabel: 'ALEX12345', location: 'Seattle',
      cents: 1001, status: 'waiting', mine: true, history: [], moreReceipts: [], attendees: [],
      customerId: '', customerName: '', subcategory: '', approval: null, secondApproval: null, ask: null, voided: null
    } } });
  });
  await page.goto('/sales?tab=card_receipts');
  await page.getByLabel('Add receipt', { exact: true }).click();
  await page.getByRole('button', { name: /Lost receipt/i }).click();
  await page.getByRole('textbox', { name: 'Merchant', exact: true }).fill('Retry Shop');
  await page.getByRole('textbox', { name: 'Total', exact: true }).fill('10.01');
  await page.locator('#ccr-lost').fill('Printer failed');
  await page.locator('#ccr-category').click();
  await page.getByRole('option', { name: 'Fuel', exact: true }).click();
  const send = page.getByRole('button', { name: 'Send for approval', exact: true });
  await send.click();
  await expect(page.getByRole('alert')).toContainText('temporarily unavailable');
  await expect(page.getByRole('button', { name: 'Merchant Retry Shop. Change it', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Total', exact: true })).toHaveValue('10.01');
  await expect(page.locator('#ccr-lost')).toHaveValue('Printer failed');
  await send.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(saves).toHaveLength(2);
  // The retry is the same receipt: it carries the id of the first try, so a lost answer can't double it (R5).
  expect(saves[1]!.id).toBe(saves[0]!.id);
  for (const saved of saves) expect(saved).toMatchObject({ merchant: 'Retry Shop', total: '10.01', lostReason: 'Printer failed', category: 'fuel' });
});
