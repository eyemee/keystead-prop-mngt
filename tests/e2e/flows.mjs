// End-to-end workflow test in the browser build (empty company, no demo data).
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const BASE = process.env.BASE || 'http://localhost:4173';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
p.on('pageerror', (e) => errors.push(e.message));
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { errors.push(`${name}: ${e.message.split('\n')[0]}`); console.log('FAIL', name, e.message.split('\n')[0]); await p.screenshot({ path: `/tmp/flow-${name.replace(/\W+/g, '-')}.png` }); } };
const field = (label) => p.locator('.modal .field', { has: p.locator(`label:text-is("${label}")`) }).locator('input,select,textarea').first();
const save = (txt) => p.locator('.modal-f button.primary', { hasText: txt }).click();
const toastGone = () => p.waitForSelector('.modal', { state: 'detached', timeout: 8000 });

await p.goto(BASE);
await p.waitForSelector('text=Create company');
const i = p.locator('form input');
await i.nth(0).fill('Flow Co'); await i.nth(1).fill('Fran'); await i.nth(2).fill('Flow'); await i.nth(3).fill('fran@example.com'); await i.nth(4).fill('password123'); await i.nth(5).fill('password123');
await p.locator('form input[type=checkbox]').uncheck();
await p.click('button:has-text("Create company")');
await p.waitForSelector('text=Occupancy');

await step('add property', async () => {
  await p.click('button:has-text("New")'); await p.click('.menu button:has-text("Add property")');
  await field('Name').fill('Test Tower');
  await p.locator('.modal textarea[placeholder^="101"]').fill('101, 102');
  await p.locator('.modal .field', { has: p.locator('label:text-is("Market rent per unit")') }).locator('input').fill('1500');
  await save('Save'); await toastGone();
  await p.waitForSelector('h1:text("Test Tower")');
  await p.waitForSelector('td:has-text("101")');
});
await step('add vendor', async () => {
  await p.click('button:has-text("New")'); await p.click('.menu button:has-text("Vendor")');
  await field('Company name').fill('Ace Plumbing'); await save('Save'); await toastGone();
  await p.waitForSelector('h1:text("Ace Plumbing")');
});
await step('add lease', async () => {
  await p.goto(BASE + '/#/rentals/properties'); await p.click('tr.click'); await p.waitForSelector('h1:text("Test Tower")');
  await p.locator('button:has-text("Add lease")').first().click();
  await p.locator('.modal input').nth(4).waitFor();
  const tenantFirst = p.locator('.modal .field', { has: p.locator('label:text-is("New tenant 1 first name")') }).locator('input');
  await tenantFirst.fill('Tina'); await p.locator('.modal .field', { has: p.locator('label:text-is("Last name")') }).locator('input').first().fill('Tenant');
  await save('Create lease');
  await p.waitForSelector('text=Monthly rent', { timeout: 8000 });
});
await step('receive payment', async () => {
  await p.click('button:has-text("Receive payment")');
  await field('Amount').fill('500');
  await save('Record payment'); await toastGone();
  await p.click('.tabs button:has-text("Financials")');
  await p.waitForSelector('td:has-text("Payment")');
});
await step('enter bill', async () => {
  await p.click('button:has-text("New")'); await p.click('.menu button:has-text("Enter bill")');
  await field('Vendor').selectOption({ label: 'Ace Plumbing' });
  const row = p.locator('.modal .lines-table tbody tr').first();
  await row.locator('select').nth(0).selectOption({ label: '5000 - Repairs & Maintenance' });
  await row.locator('select').nth(1).selectOption({ label: 'Test Tower' });
  await row.locator('.money-input input').fill('250');
  await save('Save bill');
  await p.waitForSelector('h1:has-text("Bill")');
});
await step('pay bill', async () => {
  await p.click('button:has-text("Pay bill")');
  await p.locator('.field', { has: p.locator('label:text-is("Pay from")') }).locator('select').selectOption({ index: 1 });
  await p.click('.tbl-foot button.primary');
  await p.waitForSelector('text=Bills paid');
});
await step('deposit', async () => {
  await p.goto(BASE + '/#/accounting/banking/deposit');
  await p.locator('.field', { has: p.locator('label:text-is("Deposit to")') }).locator('select').selectOption({ index: 1 });
  await p.click('button:has-text("Select all")');
  await p.click('button:has-text("Record deposit")');
  await p.waitForSelector('h1:has-text("Deposit")');
});
await step('task + work order', async () => {
  await p.click('button:has-text("New")'); await p.click('.menu button:has-text("Task")');
  await field('Subject').fill('Fix leaky faucet'); await save('Save');
  await p.waitForSelector('h1:text("Fix leaky faucet")');
  await p.click('button:has-text("Create work order")');
  await field('Property').selectOption({ label: 'Test Tower' });
  await save('Save');
  await p.waitForSelector('h1:has-text("#1 Fix leaky faucet")');
});
await step('balance sheet balanced', async () => {
  await p.goto(BASE + '/#/reports/balance_sheet'); await p.waitForSelector('text=Balanced');
});
await step('search', async () => {
  await p.fill('.topbar input', 'Tina'); await p.waitForSelector('.search-results a:has-text("Tina Tenant")');
});
await b.close();
console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'ALL FLOWS PASSED');
process.exit(errors.length ? 1 : 0);
