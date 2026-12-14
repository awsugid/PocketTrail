// Whole-expense review controls and responsive screenshots, using synthetic data only.
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { Client, ORIGIN, ROOT, withWorker } from './harness.mjs';
import { csrfFrom, signIn } from './journeys/_util.mjs';
import { createSuite } from './report.mjs';

const suite = createSuite('redesign');
// Fail fast: later steps build on the state earlier ones created.
function check(value, message) { if (!suite.check(message, value)) throw new Error(`check failed: ${message}`); }
const revision = html => html.match(/name="revision" value="(\d+)"/)?.[1];
const screenshots = `${ROOT}/.wrangler/redesign`;
await suite.run(() => withWorker(async () => {
 mkdirSync(screenshots, { recursive: true });
 const alice = new Client();
 await signIn(alice, csrfFrom, 'alice');
 const path = '/org/demo-jakarta/transactions/3';
 let html = await (await alice.get(path)).text();
 const csrf = csrfFrom(html);
 let result = await alice.postForm(`${path}?/allocations`, {
  csrf_token: csrf, revision: revision(html), responsible_member_id: '1',
  'alloc_purpose[]': 'Synthetic hosting review', 'alloc_amount[]': '120000',
  'alloc_member[]': '', justification: 'Synthetic review fixture'
 });
 check(result.status === 303, 'synthetic expense allocation saves');
 html = await (await alice.get(path)).text();
 const purposePath = html.match(/href="(\/org\/demo-jakarta\/purposes\/\d+)"/)?.[1];
 const purposeHtml = await (await alice.get(purposePath)).text();
 result = await alice.postForm(`${purposePath}?/notes`, { csrf_token: csrf, revision: revision(purposeHtml), notes: 'Synthetic hosting cost. Vendor could not issue a receipt.' });
 check(result.status === 303, 'purpose documentation saves');
 const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
 try {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${ORIGIN}/login`);
  await page.getByRole('button', { name: /Alice/ }).click();
  await page.waitForURL(url => url.pathname !== '/login');
  async function shot(name, route) {
   for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(`${ORIGIN}${route}`);
    await page.locator('main h1').waitFor();
    await page.waitForTimeout(200);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits ${width}px`);
    await page.screenshot({ path: `${screenshots}/${name}-${width}.png`, fullPage: true });
   }
  }
  await shot('my-work-ready', '/org/demo-jakarta/actions');
  await shot('ready-for-review', path);
  await shot('purposes', '/org/demo-jakarta/purposes');
  await shot('documentation', purposePath);
  html = await (await alice.get(path)).text();
  result = await alice.postForm(`${path}?/submit`, { csrf_token: csrf, revision: revision(html) });
  check(result.status === 303, 'documented expense submits');
  await shot('awaiting-approval', path);
  check(await page.getByRole('heading', { name: /Waiting for approval|Nunggu persetujuan/ }).isVisible(), 'submitter sees awaiting approval');
  check(await page.getByText(/^(One approval is needed\.|Butuh satu persetujuan\.)$/).isVisible(), 'review explains one independent decision');
  check(await page.locator('.discussion-fab').count() === 0, 'discussion lives in the header');
  await shot('ledger-review', '/org/demo-jakarta/transactions');
  check(await page.getByText(/Waiting on Bob|Nunggu Bob/).count() > 0, 'ledger names an eligible reviewer');
  await context.close();
  const reviewer = await browser.newContext({ javaScriptEnabled: false });
  const bob = await reviewer.newPage();
  await bob.goto(`${ORIGIN}/login`);
  await bob.getByRole('button', { name: /Bob/ }).click();
  await bob.waitForURL(url => url.pathname !== '/login');
  for (const width of [1440, 390]) {
   await bob.setViewportSize({ width, height: 1000 });
   await bob.goto(`${ORIGIN}${path}`);
   check(await bob.getByRole('button', { name: /^(Approve|Setujui) Rp 120\.000$/ }).isVisible(), `review decision works without JS at ${width}px`);
   await bob.screenshot({ path: `${screenshots}/reviewer-${width}.png`, fullPage: true });
  }
  await bob.getByRole('link', { name: /^(Request changes|Minta revisi)$/ }).click();
  await bob.getByLabel(/What needs to change\?|Apa yang perlu diubah\?/).fill('Synthetic: clarify the invoice period.');
  await bob.getByRole('button', { name: /Send change request|Kirim permintaan revisi/ }).click();
  check(await bob.getByText(/Changes requested by|minta revisi/).first().isVisible(), 'independent reviewer requests changes without JS');
  html = await (await alice.get(path)).text();
  result = await alice.postForm(`${path}?/submit`, { csrf_token: csrf, revision: revision(html) });
  check(result.status === 303, 'expense resubmits after changes');
  await bob.goto(`${ORIGIN}${path}`);
  await bob.getByRole('button', { name: /^(Approve|Setujui) Rp 120\.000$/ }).click();
  check(await bob.getByText(/Approved by|Disetujui oleh/).first().isVisible(), 'independent reviewer approves the whole expense without JS');
  await reviewer.close();
  html = await (await alice.get(path)).text();
  result = await alice.postForm(`${path}?/allocations`, {
   csrf_token: csrf, revision: revision(html), responsible_member_id: '1',
   'alloc_purpose[]': 'Synthetic hosting review', 'alloc_amount[]': '120000',
   'alloc_member[]': '2', justification: 'Synthetic exclusion fixture'
  });
  check(result.status === 303, 'responsibility change reopens the expense');
  html = await (await alice.get(path)).text();
  result = await alice.postForm(`${path}?/submit`, { csrf_token: csrf, revision: revision(html) });
  check(result.status === 303, 'expense with no independent reviewer still submits');
  const adminContext = await browser.newContext();
  const adminPage = await adminContext.newPage();
  await adminPage.goto(`${ORIGIN}/login`);
  await adminPage.getByRole('button', { name: /Alice/ }).click();
  await adminPage.waitForURL(url => url.pathname !== '/login');
  for (const width of [1440, 390]) {
   await adminPage.setViewportSize({ width, height: 1000 });
   await adminPage.goto(`${ORIGIN}${path}`);
   check(await adminPage.getByText(/^(No eligible reviewer|Belum ada yang bisa review)$/).isVisible(), `missing reviewer recovery at ${width}px`);
   check(await adminPage.locator('main').getByRole('link', { name: /^(People|Anggota|Orang)$/ }).isVisible(), 'admin can open People to resolve reviewer eligibility');
   await adminPage.screenshot({ path: `${screenshots}/no-eligible-reviewer-${width}.png`, fullPage: true });
  }
  await adminContext.close();
 } finally { await browser.close(); }
 console.log(`Screenshots: ${screenshots}`);
}));
