// Browser smoke test: sets up a demo company and visits every route, failing on runtime errors.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const BASE = process.env.BASE || 'http://localhost:4173';
const routes = ['/', '/rentals/properties', '/rentals/rent-roll', '/rentals/tenants', '/rentals/owners', '/rentals/outstanding', '/rentals/leases', '/rentals/insurance', '/rentals/insurance?category=MSI', '/accounting/bank-feed',
  '/leasing/listings', '/leasing/applicants', '/leasing/drafts', '/leasing/renewals', '/associations', '/associations/accounts', '/associations/owners',
  '/associations/outstanding', '/associations/violations', '/associations/architectural', '/accounting/financials', '/accounting/banking', '/accounting/banking/deposit',
  '/accounting/bills', '/accounting/bills/pay', '/accounting/transactions', '/accounting/gl', '/accounting/recurring', '/accounting/budgets', '/accounting/management-fees',
  '/accounting/owner-draws', '/maintenance/work-orders', '/maintenance/vendors', '/maintenance/inspections', '/tasks', '/communication/announcements', '/communication/email',
  '/communication/letters', '/communication/texts', '/communication/phone', '/communication/templates', '/files', '/reports', '/analytics', '/settings'];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
await page.goto(BASE);
await page.getByLabel ? null : null;
await page.fill('input >> nth=0', 'Demo Property Co');
const inputs = page.locator('form input');
await inputs.nth(1).fill('Pat'); await inputs.nth(2).fill('Manager'); await inputs.nth(3).fill('pat@example.com');
await inputs.nth(4).fill('password123'); await inputs.nth(5).fill('password123');
await page.click('button:has-text("Create company")');
await page.waitForSelector('text=Occupancy', { timeout: 60000 });
const detail = [];
const check = async (r) => {
  await page.goto(BASE + '/#' + r);
  await page.waitForTimeout(500);
  const bad = await page.locator('text=Something went wrong').count();
  const alerts = await page.locator('.alert:not(.info):not(.warn):not(.ok)').allTextContents();
  if (bad || alerts.length) errors.push(`${r}: ${bad ? 'crash' : ''} ${alerts.join(' | ')}`);
};
for (const r of routes) await check(r);
// detail pages: click first row of lists
for (const [list, pat] of [['/rentals/properties', '/rentals/properties/'], ['/rentals/tenants', '/rentals/tenants/'], ['/rentals/owners', '/rentals/owners/'], ['/rentals/leases', '/leases/'], ['/leasing/applicants', '/leasing/applicants/'], ['/associations', '/associations/'], ['/associations/accounts', '/associations/accounts/'], ['/accounting/bills?status=All', '/accounting/bills/'], ['/accounting/transactions', '/accounting/transactions/'], ['/accounting/gl', '/accounting/gl/'], ['/accounting/banking', '/accounting/banking/'], ['/accounting/budgets', '/accounting/budgets/'], ['/maintenance/vendors', '/maintenance/vendors/'], ['/maintenance/work-orders?x', '/maintenance/work-orders/'], ['/maintenance/inspections', '/maintenance/inspections/'], ['/tasks', '/tasks/']]) {
  await page.goto(BASE + '/#' + list);
  await page.waitForTimeout(500);
  const row = page.locator('tr.click').first();
  if (await row.count()) { await row.click(); await page.waitForTimeout(600); detail.push(page.url()); await check(new URL(page.url()).hash.slice(1)); }
  else errors.push(`${list}: no rows`);
}
// units page & all reports
await page.goto(BASE + '/#/rentals/properties'); await page.locator('tr.click').first().click(); await page.waitForTimeout(400);
await page.locator('tr.click').first().click(); await page.waitForTimeout(500); await check(new URL(page.url()).hash.slice(1));
for (const id of ['rent_roll','vacancy','expiring_leases','aged_receivables','deposits_held','tenant_directory','owner_directory','vendor_directory','income_statement','income_statement_12','balance_sheet','cash_flow','trial_balance','general_ledger','aged_payables','vendor_1099','work_orders','association_balances']) await check('/reports/' + id);
await page.goto(BASE + '/#/'); await page.waitForTimeout(800);
await page.screenshot({ path: process.env.SHOT || 'dashboard.png' });
console.log('visited details:', detail.length);
console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'NO ERRORS');
await browser.close();
process.exit(errors.length ? 1 : 0);
