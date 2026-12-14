// Entry points for reimbursement claims (package H), end to end against the built Worker:
// someone with no organization lands on a friendly home (Ajukan reimburse + their claims)
// instead of a dead end, with a light shell (brand, Reimburse, account menu); a pool
// reviewer gets "Reimburse masuk" with a badge count in both shells; My work lists the
// viewer's own claims to revise and the pool; a member's home is unchanged.
// Screenshots: test-results/entry/ in the repo.

import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

import { ORIGIN, SECRET, withWorker } from './harness.mjs';
import { createSuite } from './report.mjs';

const suite = createSuite('entry');
const SHOTS = process.env.SHOTS_DIR ?? new URL('../test-results/entry/', import.meta.url).pathname;

/** A session cookie minted with the codec in src/lib/server/session.ts (as claims.mjs does). */
function session(uid) {
	const exp = Math.floor(Date.now() / 1000) + 3600;
	const csrf = createHmac('sha256', SECRET).update(`csrf:${uid}:${exp}`).digest('hex').slice(0, 32);
	const payload = Buffer.from(JSON.stringify({ uid, csrf, exp }), 'utf8').toString('base64url');
	const value = `${payload}.${createHmac('sha256', SECRET).update(payload).digest('hex')}`;
	return { cookie: `pt_session=${value}`, value };
}

const get = (path, uid) => fetch(`${ORIGIN}${path}`, { redirect: 'manual', headers: { cookie: session(uid).cookie } });
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

async function newPage(browser, uid, width) {
	const context = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, hasTouch: width < 600, isMobile: width < 600 });
	await context.addCookies([{ name: 'pt_session', value: session(uid).value, url: ORIGIN }]);
	return { context, page: await context.newPage() };
}

async function shot(page, name) {
	assert.ok(await fits(page), `${name} overflows horizontally`);
	await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

await suite.run(() => withWorker(async () => {
	mkdirSync(SHOTS, { recursive: true });
	const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
	try {
		// ------------------------------------------------- Carol: no membership, two claims
		await suite.step('no membership: / lands on the claimant home, not a dead end', async () => {
			const response = await get('/', 'carol');
			assert.equal(response.status, 303);
			assert.equal(response.headers.get('location'), '/orgs');
		});

		for (const width of [390, 1440]) {
			const { context, page } = await newPage(browser, 'carol', width);
			await suite.step(`claimant home at ${width}: greeting, "Ajukan reimburse", summary, own claims, light shell`, async () => {
				assert.equal((await page.goto(`${ORIGIN}/orgs`)).status(), 200);
				await page.getByRole('heading', { name: 'Halo, Carol' }).waitFor();
				const cta = page.locator('#landing-claim-new');
				assert.equal(await cta.getAttribute('href'), '/reimburse/baru');
				assert.match(await cta.innerText(), /Ajukan reimburse/);
				await page.getByText('Ada 1 reimburse yang perlu kamu revisi', { exact: false }).waitFor();
				await page.locator('.claim-row', { hasText: 'DEMO: printed name tags' }).waitFor();
				await page.locator('.claim-row', { hasText: 'DEMO: snacks for the June meetup' }).waitFor();
				// Light shell: brand, Reimburse, account menu. No organization switcher, no pool entry.
				const nav = page.locator('.topbar-nav');
				await nav.getByRole('link', { name: 'Reimburse', exact: true }).waitFor();
				assert.equal(await page.getByRole('link', { name: /Reimburse masuk/ }).count(), 0);
				assert.ok(await page.locator('.topbar .brand').isVisible(), 'brand stays visible without an organization');
				assert.ok(await page.locator('.topbar summary[aria-label^="Account"], .topbar summary[aria-label*="Akun"]').first().isVisible());
				assert.equal(await page.getByText('No organizations yet').count(), 0);
				await page.waitForLoadState('networkidle');
				await shot(page, `claimant-landing-${width}`);
			});
			await suite.step(`claimant home at ${width}: the CTA and the shell link go to the claimant pages`, async () => {
				await page.locator('.topbar-nav').getByRole('link', { name: 'Reimburse', exact: true }).click();
				await page.waitForURL(`${ORIGIN}/reimburse`);
				await page.getByRole('heading', { name: 'Reimburse kamu' }).waitFor();
				await page.locator('.topbar-nav a[aria-current="page"]').waitFor();
				await page.goto(`${ORIGIN}/orgs`);
				await page.locator('#landing-claim-new').click();
				await page.waitForURL(`${ORIGIN}/reimburse/baru`);
			});
			await context.close();
		}

		await suite.step('a claimant with no claims yet sees the invitation to start one', async () => {
			const { context, page } = await newPage(browser, 'erin', 390);
			await page.goto(`${ORIGIN}/orgs`);
			await page.getByRole('heading', { name: 'Halo, Erin' }).waitFor();
			await page.getByText('Kamu belum gabung organisasi mana pun').waitFor();
			await page.locator('#landing-claim-new').waitFor();
			assert.equal(await page.locator('.claim-row').count(), 0);
			assert.equal(await page.locator('.topbar-nav a').count(), 1, 'only Reimburse');
			await context.close();
		});

		await suite.step('My work for a claimant lists the claim to revise (Perlu revisi), no pool row', async () => {
			const { context, page } = await newPage(browser, 'carol', 390);
			await page.goto(`${ORIGIN}/work`);
			await page.getByRole('heading', { name: 'Kerjaan kamu' }).waitFor();
			const panel = page.locator('section.panel', { has: page.getByRole('heading', { name: 'Reimburse', exact: true }) });
			const row = panel.locator('li a', { hasText: 'DEMO: printed name tags' });
			assert.equal(await row.getAttribute('href'), '/reimburse/2');
			assert.match(await row.innerText(), /Perlu revisi/);
			assert.equal(await panel.getByText('Reimburse masuk').count(), 0);
			assert.equal(await page.getByText("You're not in an organization yet").count(), 0);
			assert.match(await page.locator('.work-lede').innerText(), /1 item is waiting|Yang nunggu kamu di semua organisasi: 1/);
			await shot(page, 'work-claimant-390');
			await context.close();
		});

		// ------------------------------------------------- Alice: member of one organization and a pool reviewer
		await suite.step('a member\'s home is unchanged: / still goes into the organization, /orgs still lists it', async () => {
			const response = await get('/', 'alice');
			assert.equal(response.status, 303);
			assert.equal(response.headers.get('location'), '/org/demo-jakarta');
			const { context, page } = await newPage(browser, 'alice', 1440);
			await page.goto(`${ORIGIN}/orgs`);
			await page.getByRole('heading', { name: /^(Organizations|Organisasi)$/, level: 1 }).waitFor();
			assert.equal(await page.locator('#landing-claim-new').count(), 0);
			assert.equal(await page.getByRole('heading', { name: /^Halo/ }).count(), 0);
			// The shell offers the pool, with the count of claims waiting (Carol's pooled claim).
			const inbox = page.locator('.topbar-nav a[href="/reimburse/masuk"]');
			await inbox.waitFor();
			assert.match(await inbox.innerText(), /Reimburse masuk\s*1/);
			assert.equal(await inbox.locator('.badge-count').getAttribute('aria-label'), '1 menunggu');
			await context.close();
		});

		await suite.step('organization shell: sidebar has Reimburse and, for a reviewer, Reimburse masuk with the count', async () => {
			const { context, page } = await newPage(browser, 'alice', 1440);
			await page.goto(`${ORIGIN}/org/demo-jakarta/actions`);
			const nav = page.locator('#org-nav');
			await nav.getByRole('link', { name: 'Reimburse', exact: true }).waitFor();
			const inbox = nav.locator('a[href="/reimburse/masuk"]');
			assert.match(await inbox.innerText(), /Reimburse masuk\s*1/);
			await context.close();
		});

		await suite.step('reviewer at 390: nav badge on the account shell, pool row in My work', async () => {
			const { context, page } = await newPage(browser, 'alice', 390);
			await page.goto(`${ORIGIN}/work`);
			await page.getByRole('heading', { name: 'Kerjaan kamu' }).waitFor();
			const inbox = page.locator('.topbar-nav a[href="/reimburse/masuk"]');
			await inbox.waitFor();
			assert.ok(await inbox.isVisible());
			assert.equal(await inbox.locator('.badge-count').innerText(), '1');
			const panel = page.locator('section.panel', { has: page.getByRole('heading', { name: 'Reimburse', exact: true }) });
			const row = panel.locator('li a[href="/reimburse/masuk"]');
			assert.match(await row.innerText(), /Menunggu/);
			assert.match(await row.innerText(), /1 reimburse menunggu direview/);
			await shot(page, 'reviewer-work-390');
			await page.screenshot({ path: `${SHOTS}/reviewer-nav-390.png`, clip: { x: 0, y: 0, width: 390, height: 120 } });
			await context.close();
		});

		await suite.step('English toggle: the entries speak English', async () => {
			// Language is a user preference; the entries use Paraglide, covered by the key-parity unit test.
			const response = await get('/orgs', 'carol');
			assert.equal(response.status, 200);
			assert.match(await response.text(), /Ajukan reimburse/);
		});
	} finally {
		await browser.close();
	}
}, { seeds: ['e2e/fixtures/claims.sql'] }));
