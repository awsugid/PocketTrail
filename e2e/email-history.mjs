import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { ORIGIN, withWorker } from './harness.mjs';
import { createSuite } from './report.mjs';

const suite = createSuite('email-history');

const screenshots = new URL('../.playwright-mcp/', import.meta.url);
await suite.run(() => withWorker(async () => {
	mkdirSync(screenshots, { recursive: true });
	const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
	try {
		const url = `${ORIGIN}/org/demo-jakarta/settings/email-history`;
		async function signIn(identity) {
			const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
			await page.goto(`${ORIGIN}/login`);
			await page.getByRole('button', { name: new RegExp(identity) }).click();
			await page.waitForURL((url) => url.pathname !== '/login');
			return page;
		}
		const admin = await signIn('Alice');
		await suite.step('admin can open email history', async () => assert.equal((await admin.goto(url)).status(), 200));
		// Toolbar must use custom FormSelect + DatePicker controls (no native select/date) once hydrated.
		await suite.step('toolbar uses custom select and date controls, not native ones', async () => {
			await admin.locator('button#email-kind').waitFor();
			assert.equal(await admin.locator('form[aria-label="Filter email history"] select').count(), 0);
			assert.equal(await admin.locator('form[aria-label="Filter email history"] input[type="date"]').count(), 0);
		});
		await suite.step('synthetic digest appears in the list', async () => {
			await admin.getByRole('link', { name: 'Synthetic digest' }).waitFor();
			await admin.screenshot({ path: new URL('v10-email-history-list.png', screenshots).pathname });
		});
		await suite.step('opening a message shows the HTML body in a sandboxed iframe', async () => {
			await admin.getByRole('link', { name: 'Synthetic digest' }).click();
			await admin.frameLocator('iframe[title="Email HTML"]').getByText('Documentation due').waitFor();
			assert.equal(await admin.locator('iframe').getAttribute('sandbox'), '');
			await admin.screenshot({ path: new URL('v10-email-preview.png', screenshots).pathname });
		});
		await suite.step('plain-text view shows the text body', async () => {
			await admin.getByRole('button', { name: 'Teks biasa' }).click();
			assert.equal(await admin.locator('pre').textContent(), 'Documentation due');
		});
		// Empty state uses panel + Empty component when no rows match.
		await suite.step('no-match filter shows the empty state', async () => {
			assert.equal((await admin.goto(`${url}?q=no-such-recipient-xyz`)).status(), 200);
			await admin.locator('section.panel .empty').getByText('Tidak ada percobaan email yang cocok').waitFor();
		});
		await suite.step('member without permission gets 403', async () => {
			const member = await signIn('Bob');
			assert.equal((await member.goto(url)).status(), 403);
		});
	} finally {
		await browser.close();
	}
}, { seeds: ['e2e/fixtures/email-history.sql'] }));
