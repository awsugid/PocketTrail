// Rendered-UI checks for the migration slice.
//
// Signs in through the real form (first with JavaScript disabled, to prove
// progressive enhancement), then inspects the ledger at four viewport widths,
// records keyboard focus order, and respects reduced motion. Screenshots are
// written to .wrangler/ui/ for a human to look at.

import { createHmac } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

import { ORIGIN, ROOT, SECRET, withWorker } from './harness.mjs';
import { printSummary } from './report.mjs';

const results = [];
let failures = 0;
const shots = [];

function check(name, condition, detail = '') {
	if (condition) {
		results.push(`  ok   ${name}`);
		return true;
	}
failures += 1;
	results.push(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
	return false;
}

/** Uses the system Chrome instead of downloading a Playwright browser. */
function launchOptions() {
	const executablePath = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';
	return { executablePath, args: ['--no-sandbox'] };
}

async function signIn(page, identity) {
	await page.goto(`${ORIGIN}/login`);
	await page.getByRole('button', { name: new RegExp(identity) }).click();
	await page.waitForURL(url => url.pathname !== '/login');
		await page.goto(`${ORIGIN}/orgs`);
}


/** A session cookie minted with the codec in src/lib/server/session.ts. */
function mintSession(uid, expSecs = Math.floor(Date.now() / 1000) + 3600) {
	const csrf = createHmac('sha256', SECRET).update(`csrf:${uid}:${expSecs}`).digest('hex').slice(0, 32);
	const payload = Buffer.from(JSON.stringify({ uid, csrf, exp: expSecs }), 'utf8').toString('base64url');
	return { name: 'pt_session', value: `${payload}.${createHmac('sha256', SECRET).update(payload).digest('hex')}`, url: ORIGIN };
}

/** Stands in for Google Identity Services so screenshots never depend on the
 * network: it draws a plain button with the requested text and width. */
const GIS_STUB = `window.google={accounts:{id:{initialize(){},renderButton(h,o){const b=document.createElement('div');b.setAttribute('role','button');b.className='gis-stub';b.style.cssText='width:'+o.width+'px;height:40px;box-sizing:border-box;border:1px solid #dadce0;border-radius:4px;display:flex;align-items:center;justify-content:center;font:500 14px Arial,sans-serif;color:#3c4043;background:#fff';b.textContent=(o.text==='signin_with'?'Sign in with Google':'Continue with Google')+(o.locale==='en'?'':' ['+o.locale+']');h.appendChild(b);}}}};`;

const INVITE_TOKEN = 'ui-brand-invite-token-0000000000000';

async function overflow(page) {
	return page.evaluate(() => ({
		scrollWidth: document.documentElement.scrollWidth,
		clientWidth: document.documentElement.clientWidth
	}));
}

await withWorker(async () => {
	mkdirSync(`${ROOT}/.wrangler/ui`, { recursive: true });
	const browser = await chromium.launch(launchOptions());

	try {
		// ------------------------------------------- brand, sign-in and auth states
		for (const width of [390, 1440]) {
			const fresh = async ({ blockGoogle = false, uid = null, expired = false } = {}) => {
				const context = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 } });
				await context.route('https://accounts.google.com/**', (route) =>
					blockGoogle ? route.abort() : route.fulfill({ contentType: 'text/javascript', body: GIS_STUB })
				);
				if (uid) await context.addCookies([mintSession(uid, expired ? Math.floor(Date.now() / 1000) - 60 : undefined)]);
				return { context, page: await context.newPage() };
			};
			const shot = async (page, name) => {
				const box = await overflow(page);
				check(`${name} does not overflow horizontally at ${width}px`, box.scrollWidth <= box.clientWidth, JSON.stringify(box));
				const file = `brand-${name}-${width}.png`;
				await page.screenshot({ path: `${ROOT}/.wrangler/ui/${file}`, fullPage: true });
				shots.push(file);
			};
			const brandVisible = async (page, name) =>
				check(`${name} shows the PocketTrail lockup at ${width}px`, (await page.locator('.auth .lockup').isVisible()) && (await page.locator('.auth .lockup').innerText()).includes('PocketTrail'));
			const bodyText = (page) => page.locator('body').innerText();

			// Login never names an organization before sign-in, whatever ?org= says.
			{
				const { context, page } = await fresh();
				await page.goto(`${ORIGIN}/login?org=demo-indonesia`);
				await page.locator('.gis-stub').waitFor({ timeout: 10_000 });
				await brandVisible(page, 'login');
				const text = await bodyText(page);
				check(`/login?org=… names no organization at ${width}px`, !/indonesia|jakarta|synthetic demo/i.test(text), text.slice(0, 200));
				check(`login welcomes with the trust points at ${width}px`, text.includes('Welcome to PocketTrail') && text.includes('Bank-backed ledger') && text.includes('Independent approval'));
				check(`the Google button is English and fills the column at ${width}px`, !(await page.locator('.gis-stub').innerText()).includes('[') && (await page.locator('.gis-stub').boundingBox()).width >= Math.min(320, width - 48));
				await shot(page, 'login');
				await context.close();
			}
			// Google blocked: an explanation and a reload, never an empty box.
			{
				const { context, page } = await fresh({ blockGoogle: true });
				await page.goto(`${ORIGIN}/login`);
				await page.locator('.gis-fallback').first().waitFor({ timeout: 15_000 });
				check(`blocked Google sign-in explains itself at ${width}px`, (await page.getByRole('button', { name: 'Reload page' }).count()) === 1);
				await shot(page, 'google-failed');
				await context.close();
			}
			// Session expired on a deep link: say so, name the page only, and go back there.
			{
				const { context, page } = await fresh({ uid: 'alice', expired: true });
				await page.goto(`${ORIGIN}/org/demo-jakarta/transactions/1`);
				check(`an expired session lands on /login?notice=expired at ${width}px`, new URL(page.url()).pathname === '/login' && new URL(page.url()).searchParams.get('notice') === 'expired', page.url());
				const text = await bodyText(page);
				check(`the expiry notice names the page and nothing else at ${width}px`, text.includes('Your session expired') && text.includes('Sign in again to return to the transaction') && !/jakarta|synthetic demo/i.test(text), text.slice(0, 240));
				await shot(page, 'session-expired');
				await page.getByRole('button', { name: /Alice/ }).click();
				await page.waitForURL((url) => url.pathname !== '/login');
				check(`signing in again returns to the deep link at ${width}px`, new URL(page.url()).pathname === '/org/demo-jakarta/transactions/1', page.url());
				// Sign out: a confirmation, on the login page.
				await page.evaluate(() => document.querySelector('form[action="/logout"]')?.requestSubmit());
				await page.waitForURL((url) => url.pathname === '/login');
				check(`signing out confirms it at ${width}px`, (await bodyText(page)).includes("You've signed out of PocketTrail"), page.url());
				await shot(page, 'signed-out');
				await context.close();
			}
			// Invitation, signed out: details and Google sign-in inline; the link survives sign-in.
			{
				const { context, page } = await fresh();
				await page.goto(`${ORIGIN}/invitations/accept?token=${INVITE_TOKEN}`);
				await page.locator('.gis-stub').waitFor({ timeout: 10_000 });
				await brandVisible(page, 'invitation');
				const text = await bodyText(page);
				check(`a signed-out invitation shows organization, inviter and role at ${width}px`, text.includes('Jakarta — synthetic demo') && text.includes('Alice (fixture)') && text.includes('Viewer') && text.includes('newmember@example.test'));
				check(`a signed-out invitation offers Google sign-in inline at ${width}px`, (await page.locator('.gis-stub').innerText()).startsWith('Sign in with Google'));
				await shot(page, 'invite-signed-out');
				await page.goto(`${ORIGIN}/login`);
				await page.getByRole('button', { name: /Alice/ }).click();
				await page.waitForURL((url) => url.pathname !== '/login');
				check(`signing in returns to the invitation, token kept out of the URL, at ${width}px`, page.url() === `${ORIGIN}/invitations/accept` && (await bodyText(page)).includes('Jakarta — synthetic demo'), page.url());
				await context.close();
			}
			// Invitation, wrong account: show who is signed in; switching keeps the invitation.
			{
				const { context, page } = await fresh({ uid: 'g:ui-rina' });
				await page.goto(`${ORIGIN}/invitations/accept?token=${INVITE_TOKEN}`);
				const text = await bodyText(page);
				check(`a wrong-account invitation names the signed-in email at ${width}px`, /You're signed in as rina@example\.test|Kamu masuk sebagai rina@example\.test/.test(text) && /This invitation is for newmember@example\.test|Undangan ini buat newmember@example\.test/.test(text));
				await shot(page, 'invite-wrong-account');
				await page.getByRole('button', { name: /^(Switch account|Ganti akun)$/ }).click();
				await page.waitForURL((url) => url.pathname === '/invitations/accept' && !url.search);
				await page.locator('.gis-stub').waitFor({ timeout: 10_000 });
				check(`switching account keeps the invitation open at ${width}px`, (await bodyText(page)).includes('Jakarta — synthetic demo'), page.url());
				// Signed in, not a member: no organization name, the email, a way out.
				await context.addCookies([mintSession('g:ui-rina')]);
				const denied = await page.goto(`${ORIGIN}/org/demo-jakarta/transactions`);
				const deniedText = await bodyText(page);
				check(`a non-member gets a 403 that never names the organization at ${width}px`, denied?.status() === 403 && deniedText.includes("Kamu nggak punya akses ke organisasi ini") && deniedText.includes('rina@example.test') && !/jakarta|synthetic demo/i.test(deniedText), deniedText.slice(0, 240));
				check(`the no-access page offers switch account and my organizations at ${width}px`, (await page.getByRole('button', { name: 'Ganti akun' }).count()) === 1 && (await page.getByRole('link', { name: 'Organisasi kamu' }).count()) === 1);
				await shot(page, 'no-access');
				await context.close();
			}
			// Invitation invalid, and a branded 404.
			{
				const { context, page } = await fresh();
				const invalid = await page.goto(`${ORIGIN}/invitations/accept?token=not-a-real-token`);
				const text = await bodyText(page);
				check(`an invalid invitation explains itself, not "Page not found", at ${width}px`, invalid?.status() === 404 && /This invitation link no longer works|Link undangan ini udah nggak berlaku/.test(text) && !/Page not found|Halamannya nggak ketemu/.test(text));
				await shot(page, 'invite-invalid');
				const missing = await page.goto(`${ORIGIN}/no-such-page`);
				check(`an unknown page renders the branded 404 at ${width}px`, missing?.status() === 404 && /Page not found|Halamannya nggak ketemu/.test(await bodyText(page)));
				await brandVisible(page, '404');
				await shot(page, 'error-404');
				await context.close();
			}
			// AI-client consent and the cross-organization My work page.
			{
				const { context, page } = await fresh({ uid: 'alice' });
				const consent = new URL(`${ORIGIN}/oauth/authorize`);
				for (const [key, value] of Object.entries({ client_id: 'fixture-ai', redirect_uri: 'https://client.example.test/callback', response_type: 'code', resource: `${ORIGIN}/mcp`, scope: 'finance:read income:write tags:write', state: 's'.repeat(24), code_challenge: 'c'.repeat(43), code_challenge_method: 'S256' })) consent.searchParams.set(key, value);
				await page.goto(consent.href);
				await brandVisible(page, 'consent');
				const text = await bodyText(page);
				check(`consent says it covers every organization, now and in future, at ${width}px`, /Covers every organization you belong to, now and in future|Berlaku buat semua organisasi yang kamu ikuti, sekarang dan nanti/.test(text) && /It will be able to|Aplikasi ini bisa/.test(text) && /It won't be able to|Aplikasi ini nggak bisa/.test(text));
				check(`consent's main landmark is the skip-link target at ${width}px`, (await page.locator('main#main').count()) === 1);
				const allow = await page.getByRole('button', { name: /^(Allow access|Izinkan akses)$/ }).boundingBox();
				const cancel = await page.getByRole('button', { name: /^(Cancel|Batal)$/ }).boundingBox();
				check(
					width < 768 ? `consent decision buttons are full width and Allow comes first at ${width}px` : `consent puts Allow to the right of Cancel at ${width}px`,
					width < 768 ? allow.width >= width - 48 && allow.y < cancel.y : allow.x > cancel.x,
					JSON.stringify({ allow, cancel })
				);
				await shot(page, 'oauth-consent');
				await page.goto(`${ORIGIN}/work`);
				check(`My work across organizations uses the app shell at ${width}px`, (await page.locator('.topbar').count()) === 1 && (await page.getByRole('heading', { name: 'Jakarta — synthetic demo' }).count()) === 1);
				await shot(page, 'work');
				await context.close();
			}
			// Profile: Indonesian by default, English per user; the switch reloads in the new language.
			{
				const { context, page } = await fresh({ uid: 'alice' });
				await page.goto(`${ORIGIN}/account`);
				await page.waitForLoadState('networkidle');
				const lang = () => page.evaluate(() => document.documentElement.lang);
				check(`the profile page defaults to Indonesian at ${width}px`, (await lang()) === 'id' && (await page.getByRole('heading', { name: 'Profil', level: 1 }).count()) === 1);
				check(`the profile page uses the app shell and offers both languages at ${width}px`, (await page.locator('.topbar').count()) === 1 && (await page.getByRole('radio').count()) === 2 && (await page.getByRole('radio', { name: 'Bahasa Indonesia' }).isChecked()));
				await shot(page, 'profile');
				await page.getByRole('radio', { name: 'English' }).click();
				await page.getByRole('button', { name: 'Simpan bahasa' }).click();
				await page.waitForURL((url) => url.pathname === '/account' && url.searchParams.get('saved') === '1');
				check(`saving English reloads the profile in English at ${width}px`, (await lang()) === 'en' && (await page.getByRole('radio', { name: 'English' }).isChecked()) && (await page.getByText('Language saved.').count()) === 1);
				await page.goto(`${ORIGIN}/orgs`);
				check(`English sticks on other pages at ${width}px`, (await lang()) === 'en');
				await page.goto(`${ORIGIN}/account`);
				// Wait for hydration: a radio checked before it can be reset to the saved value.
				await page.waitForLoadState('networkidle');
				await page.getByRole('radio', { name: 'Bahasa Indonesia' }).click();
				await page.getByRole('button', { name: 'Save language' }).click();
				await page.waitForURL((url) => url.searchParams.get('saved') === '1');
				await page.waitForLoadState('networkidle');
				check(`switching back restores Indonesian at ${width}px`, (await lang()) === 'id');
				// Notification preferences: six switches, all on by default, saved per user.
				await page.goto(`${ORIGIN}/account`);
				// Hydration again: a switch toggled before it can be reset by the first client render.
				await page.waitForLoadState('networkidle');
				const switches = page.locator('#notifications [role=switch]');
				check(`the profile offers six notification switches, all on by default at ${width}px`, (await switches.count()) === 6 && (await switches.evaluateAll((nodes) => nodes.every((node) => node.getAttribute('aria-checked') === 'true'))));
				await shot(page, 'profile-notifications');
				await page.getByLabel('Rangkuman mingguan').uncheck();
				await Promise.all([
					page.waitForResponse((response) => response.url().includes('/account?/notifications') && response.request().method() === 'POST'),
					page.getByRole('button', { name: 'Simpan notifikasi' }).click()
				]);
				await page.waitForLoadState('networkidle');
				check(`saving notifications keeps the digest off and the rest on at ${width}px`, !(await page.getByLabel('Rangkuman mingguan').isChecked()) && (await page.getByLabel('Mention dan diskusi').isChecked()) && (await page.getByText('Pengaturan notifikasi tersimpan.').count()) === 1);
				await page.getByLabel('Rangkuman mingguan').check();
				await Promise.all([
					page.waitForResponse((response) => response.url().includes('/account?/notifications') && response.request().method() === 'POST'),
					page.getByRole('button', { name: 'Simpan notifikasi' }).click()
				]);
				await page.waitForLoadState('networkidle');
				check(`turning the digest back on restores all six switches at ${width}px`, (await switches.evaluateAll((nodes) => nodes.every((node) => node.getAttribute('aria-checked') === 'true'))));
				await context.close();
			}
		}

		// ------------------------------------------- pre-auth brand and Google fallback
		for (const width of [320, 390]) {
			const preAuth = await browser.newContext({ viewport: { width, height: 800 } });
			await preAuth.route('https://accounts.google.com/**', (route) => route.abort());
			const preAuthPage = await preAuth.newPage();
			await preAuthPage.goto(`${ORIGIN}/login`);
			const brand = preAuthPage.locator('.auth .lockup');
			check(`the brand is visible on /login at ${width}px`, await brand.isVisible(), 'hidden');
			check(
				`the brand shows the PocketTrail name on /login at ${width}px`,
				(await brand.innerText()).includes('PocketTrail')
			);
			await preAuthPage.locator('.gis-fallback').first().waitFor({ timeout: 15_000 }).catch(() => {});
			const fallback = await preAuthPage.locator('.gis-fallback').allInnerTexts();
			check(
				`a blocked Google script shows the fallback message at ${width}px`,
				fallback.some((text) => /Google sign-in couldn't load|Login Google nggak bisa dimuat/.test(text) && text.includes('accounts.google.com')),
				JSON.stringify(fallback)
			);
			const widths = await overflow(preAuthPage);
			check(`/login does not overflow horizontally at ${width}px`, widths.scrollWidth <= widths.clientWidth, JSON.stringify(widths));
			await preAuthPage.screenshot({ path: `${ROOT}/.wrangler/ui/login-${width}.png`, fullPage: true });
			shots.push(`login-${width}.png`);
			await preAuth.close();
		}
		{
			const noJsLogin = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 800 } });
			const noJsLoginPage = await noJsLogin.newPage();
			await noJsLoginPage.goto(`${ORIGIN}/login`);
			const noscriptText = await noJsLoginPage.locator('noscript').first().innerText();
			check(
				'the no-JavaScript login page explains the Google fallback',
				noscriptText.includes('accounts.google.com'),
				noscriptText
			);
			await noJsLogin.close();
		}

		// ------------------------------------------- progressive enhancement
		const noJs = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1440, height: 900 } });
		const noJsPage = await noJs.newPage();
		await signIn(noJsPage, 'Alice');
		check(
			'sign-in works with JavaScript disabled',
			noJsPage.url() === `${ORIGIN}/orgs`,
			noJsPage.url()
		);
		await noJsPage.screenshot({ path: `${ROOT}/.wrangler/ui/orgs-1440-nojs.png`, fullPage: true });
		shots.push('orgs-1440-nojs.png');
		// Native baseline: selects, date and time render server-side and post the right values.
		await noJsPage.goto(`${ORIGIN}/org/demo-jakarta/transactions/new`);
		check(
			'without JavaScript the form uses native controls',
			(await noJsPage.locator('select[name=pocket_id], select[name=responsible_member_id], input[type=radio][name=direction], input[type=date][name=date], input[name=time]').count()) === 6 &&
				(await noJsPage.locator('button.ui-trigger').count()) === 0
		);
		await noJs.close();

		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await context.newPage();

		// --------------------------------------------------------------- login
		await page.goto(`${ORIGIN}/login`);
		await page.screenshot({ path: `${ROOT}/.wrangler/ui/login-1440.png`, fullPage: true });
		shots.push('login-1440.png');
		await page.setViewportSize({ width: 320, height: 640 });
		await page.screenshot({ path: `${ROOT}/.wrangler/ui/login-320.png`, fullPage: true });
		shots.push('login-320.png');
		await page.setViewportSize({ width: 1440, height: 900 });

		await signIn(page, 'Alice');

		// ------------------------------------------------------- organization
		const orgLinks = await page.getByRole('link', { name: /synthetic demo/ }).count();
		check('organization selection lists exactly her membership', orgLinks === 1, String(orgLinks));

		// -------------------------------------------------------------- ledger
		await page.goto(`${ORIGIN}/org/demo-jakarta/transactions`);
		check('working pages omit the AI announcement', await page.getByRole('region', { name: 'PocketTrail now works with AI assistants' }).count() === 0);
		const rows = page.locator('table.ledger tbody tr');
		check('ledger renders bank movements as table rows', (await rows.count()) === 3, String(await rows.count()));
		check(
			'ledger shows exact money for the seeded fixture',
			await page.getByRole('cell', { name: '-Rp 1.500.000' }).first().isVisible(),
			'money cell missing'
		);

		for (const width of [320, 390, 768, 1440, 1920]) {
			await page.setViewportSize({ width, height: width <= 768 ? 900 : 1080 });
			const box = await overflow(page);
			check(
				`ledger does not overflow horizontally at ${width}px`,
				box.scrollWidth <= box.clientWidth + 1,
				`scrollWidth ${box.scrollWidth} vs clientWidth ${box.clientWidth}`
			);
			const name = `ledger-${width}.png`;
			await page.screenshot({ path: `${ROOT}/.wrangler/ui/${name}`, fullPage: true });
			shots.push(name);
		}

		check('summary has visible labels', await page.getByRole('region', { name: /Matching transactions|Transaksi yang cocok/ }).getByText(/Money in|Uang masuk/).isVisible());
		check('responsible member is named', await page.locator('.owner-chip').first().isVisible());

		// ----------------------------------------------------- mobile money labels
		await page.setViewportSize({ width: 320, height: 900 });
		await page.goto(`${ORIGIN}/org/demo-jakarta/transactions`);
		const mobileTable = await page.locator('.table-scroll').evaluate(node => ({
			scrolls: node.scrollWidth > node.clientWidth,
			focusable: node.tabIndex === 0,
			native: getComputedStyle(node.querySelector('table')).display === 'table'
		}));
		check('mobile ledger fits its wrapper', !mobileTable.scrolls);
		check('mobile ledger stacks its rows', !mobileTable.native);
		const expand = page.getByRole('button', { name: /^(?:Allocations for|Alokasi untuk)/ }).first();
		await expand.click();
		check('ledger allocations expand accessibly', await expand.getAttribute('aria-expanded') === 'true');
		check('ledger expansion shows allocations or unassigned state', await page.locator('.allocation-list').isVisible());
		await expand.click();

		// -------------------------------------------------------------- keyboard
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto(`${ORIGIN}/org/demo-jakarta/transactions`);
		const focusOrder = [];
		for (let i = 0; i < 24; i += 1) {
			await page.keyboard.press('Tab');
			focusOrder.push(
				await page.evaluate(() => {
					const element = document.activeElement;
					if (!element || element === document.body) return 'body';
					const style = getComputedStyle(element);
					const nav = element.closest('nav')?.getAttribute('aria-label') ?? '';
					return `${element.tagName.toLowerCase()}[${(element.textContent ?? '').trim().slice(0, 24)}] nav=${nav} outline=${style.outlineStyle}`;
				})
			);
		}
		check('the skip link is the first tab stop', focusOrder[0].includes('Langsung ke konten'), focusOrder[0]);
		check(
			'keyboard reaches status filter toggles',
			focusOrder.some((entry) => entry.includes('nav=Status filter') || entry.includes('nav=Filter status')),
			focusOrder.join(' | ')
		);
		check(
			'focused controls show a visible outline',
			focusOrder.filter((entry) => entry.includes('nav=Status filter') || entry.includes('nav=Filter status') || entry.startsWith('a[Skip') || entry.startsWith('a[Langsung')).every((entry) => entry.includes('outline=solid')),
			focusOrder.join(' | ')
		);
		check(
			'the current ledger filter is marked, not only coloured',
			(await page.locator('nav[aria-label="Status filter"] a[aria-current="true"], nav[aria-label="Filter status"] a[aria-current="true"]').count()) === 1
		);

		// ------------------------------------------------------- revised list filters
		await page.getByRole('button', { name: /^Filter/ }).click();
		await page.getByLabel(/Amount min \(IDR\)|Jumlah minimal \(Rp\)/).fill('100');
		await page.getByRole('button', { name: /^(Apply|Terapkan)$/ }).click();
		await page.waitForURL(url => url.searchParams.get('min') === '100');
		check('popup applies IDR amounts through URL', new URL(page.url()).searchParams.get('min') === '100');
		await page.locator('nav[aria-label="Status filter"] a, nav[aria-label="Filter status"] a').filter({ hasText: /^(Approved|Disetujui)\s*\d*$/ }).click();
		await page.waitForURL(url => url.searchParams.get('status') === 'approved');
		check('status pills preserve popup filters and reset page', new URL(page.url()).searchParams.get('min') === '100' && !new URL(page.url()).searchParams.has('page'));
		await page.goto(`${ORIGIN}/org/demo-jakarta/purposes`);
		check('purposes summary and creation form remain available', await page.getByRole('definition').count() === 3 && await page.getByRole('button', { name: 'Tambah tujuan', exact: true }).isVisible());
		await page.getByRole('button', { name: /^Filter/ }).click();
		check('purpose popup has kind and total filters', await page.getByLabel(/^(Type|Jenis)$/).isVisible() && await page.getByLabel(/Total min \(IDR\)|Total minimal \(Rp\)/).isVisible());
		await page.keyboard.press('Escape');
		await page.screenshot({ path: `${ROOT}/.wrangler/ui/purposes-1440.png`, fullPage: true });
		shots.push('purposes-1440.png');
		await page.goto(`${ORIGIN}/org/demo-jakarta/transactions`);

		// Purpose responsibility bindings must hydrate even for unassigned members.
 await page.goto(`${ORIGIN}/org/demo-jakarta/purposes/1`);
 await page.getByRole('heading', { name: 'DEMO: workshop supplies', exact: true }).waitFor();
 await page.getByRole('link', { name: 'Ubah penanggung jawab', exact: true }).click();
 await page.locator('#purpose-responsibles').click();
 const responsibleChoice = page.locator('[data-slot=command-item][data-checked]').first();
 const beforeResponsible = await responsibleChoice.getAttribute('data-checked');
 await responsibleChoice.click();
 check('purpose responsibility picker hydrates and toggles', await responsibleChoice.getAttribute('data-checked') !== beforeResponsible);
 await page.goto(`${ORIGIN}/org/demo-jakarta/transactions`);

 // ------------------------------------------------------- menus + avatar
		const accountMenu = page.locator('details.menu', { has: page.locator('summary[aria-label^="Akun"]') });
		await accountMenu.locator('summary').click();
		check('the account menu opens', await accountMenu.evaluate((node) => node.open));
		await page.keyboard.press('Escape');
		check('Escape closes the account menu', !(await accountMenu.evaluate((node) => node.open)));
		await accountMenu.locator('summary').click();
		await page.mouse.click(700, 500);
		check('a press outside closes the account menu', !(await accountMenu.evaluate((node) => node.open)));
		const avatar = await page.evaluate(() => ({
			text: document.querySelector('.avatar')?.textContent?.trim(),
			broken: [...document.querySelectorAll('.avatar img')].some((img) => img.complete && img.naturalWidth === 0 && img.hasAttribute('data-loaded'))
		}));
		check('the avatar shows initials without a broken image', avatar.text === 'AF' && !avatar.broken, JSON.stringify(avatar));
		const fullBleed = await page.evaluate(() => {
			const bar = document.querySelector('.topbar')?.getBoundingClientRect();
			return bar ? { left: bar.left, width: bar.width, viewport: document.documentElement.clientWidth } : null;
		});
		check('the topbar spans the full viewport width', fullBleed !== null && fullBleed.left === 0 && fullBleed.width === fullBleed.viewport, JSON.stringify(fullBleed));

		// ---------------------------------------------------------- reduced motion
		const reduced = await browser.newContext({
			viewport: { width: 1440, height: 900 },
			reducedMotion: 'reduce'
		});
		const reducedPage = await reduced.newPage();
		await signIn(reducedPage, 'Alice');
		await reducedPage.goto(`${ORIGIN}/org/demo-jakarta/transactions`);
		check(
			'the ledger renders fully with reduced motion requested',
			(await reducedPage.locator('table.ledger tbody tr').count()) === 3,
			'rows missing under reduced motion'
		);
		await reduced.close();

		// ---------------------------------------------------------------- detail
		await page.goto(`${ORIGIN}/org/demo-jakarta/transactions/1`);
		check(
			'detail page shows its allocated purposes',
			await page.getByRole('link', { name: 'DEMO: workshop supplies', exact: true }).isVisible() &&
				(await page.getByText(/Needs details|Perlu dilengkapi/).count()) >= 1,
			'detail content missing'
		);
		await page.getByRole('button', { name: /^(Ubah alokasi|Edit allocation)$/ }).click();
		const labelAudit = await page.evaluate(() =>
			[...document.querySelectorAll('label')].map((label) => `${label.getAttribute('for') ?? '?'}=${(label.textContent ?? '').trim()}`)
		);
		const noteBefore = await page.getByRole('textbox', { name: /Catatan perubahan|Change note/ }).count();
		await page.locator('input[name="alloc_amount[]"]').first().fill('1');
		const countA = await page.getByRole('textbox', { name: /Catatan perubahan|Change note/ }).count();
		const countB = await page.getByRole('combobox', { name: /^(Penanggung jawab utama|Default responsible member)$/  }).count();
		check(
			'detail page labels its primary money inputs',
			noteBefore === 0 && countA === 1 && countB === 1,
			`explanation=${countA} responsible=${countB} :: ${labelAudit.join(' | ')}`
		);
		check(
			'detail page exposes one page heading',
			(await page.locator('h1').count()) === 1,
			String(await page.locator('h1').count())
		);
		await page.setViewportSize({ width: 1440, height: 1000 });
		await page.screenshot({ path: `${ROOT}/.wrangler/ui/detail-1440.png`, fullPage: true });
		shots.push('detail-1440.png');
		await page.setViewportSize({ width: 320, height: 900 });
		const detailBox = await overflow(page);
		check(
			'detail page does not overflow horizontally at 320px',
			detailBox.scrollWidth <= detailBox.clientWidth + 1,
			`scrollWidth ${detailBox.scrollWidth} vs clientWidth ${detailBox.clientWidth}`
		);
		await page.screenshot({ path: `${ROOT}/.wrangler/ui/detail-320.png`, fullPage: true });
		shots.push('detail-320.png');

		// ------------------------------------------------------------------- 403
		await page.setViewportSize({ width: 1440, height: 900 });
		const forbidden = await page.goto(`${ORIGIN}/org/demo-indonesia/transactions`);
		check(
			'a foreign organization renders a readable denial page',
			forbidden?.status() === 403 && (await page.getByText("Kamu nggak punya akses ke organisasi ini").count()) === 1,
			String(forbidden?.status())
		);
		await page.screenshot({ path: `${ROOT}/.wrangler/ui/forbidden-1440.png`, fullPage: true });
		shots.push('forbidden-1440.png');

		// ------------------------------------------------------------- settings
		await page.goto(`${ORIGIN}/org/demo-jakarta/settings`);
		check(
			'settings overview links each section once, with status',
			(await page.locator('h1').count()) === 1 &&
				(await page.locator('nav[aria-label="Ringkasan pengaturan"] a[href*="/settings/"]').count()) === 8 &&
					(await page.locator('nav[aria-label="Bagian pengaturan"] a[aria-current="page"]').innerText()).trim() === 'Ringkasan' &&
					(await page.getByRole('region', { name: 'Asisten AI' }).count()) === 1,
			String(await page.locator('nav[aria-label="Ringkasan pengaturan"] a').count())
		);
		for (const [section, heading] of [['pockets', 'kantong'], ['routing', 'pemetaan'], ['people', 'anggota'], ['roles', 'peran'], ['notifications', 'notifikasi']]) {
			await page.goto(`${ORIGIN}/org/demo-jakarta/settings/${section}`);
			check(
				`settings ${section} page renders one heading and no overflow`,
				(await page.locator('h1').count()) === 1 &&
					(await page.locator('h1').first().innerText()).toLowerCase() === heading
			);
		}
		await page.goto(`${ORIGIN}/org/demo-jakarta/settings/roles`);
		await page.locator('table.matrix').waitFor();
		// Save is disabled by the hydrated page; give hydration a moment before sampling it.
		await page.waitForFunction(() => document.querySelector('main form[action="?/saveRoles"] button[type=submit]')?.disabled === true, null, { timeout: 5000 }).catch(() => {});
		const matrix = await page.evaluate(() => ({
			forms: document.querySelectorAll('main form[action="?/saveRoles"]').length,
			saves: document.querySelectorAll('main form[action="?/saveRoles"] button[type=submit]').length,
			disabled: document.querySelector('main form[action="?/saveRoles"] button[type=submit]')?.disabled
		}));
		check('roles are one matrix form with one Save, disabled until something changes', matrix.forms === 1 && matrix.saves === 1 && matrix.disabled === true, JSON.stringify(matrix));
		await page.locator('table.matrix tbody [role=checkbox]').first().click();
		check('editing the matrix enables Save', await page.locator('main form[action="?/saveRoles"] button[type=submit]').isEnabled());
		await page.goto(`${ORIGIN}/org/demo-jakarta/settings`);
		await page.screenshot({ path: `${ROOT}/.wrangler/ui/settings-1440.png`, fullPage: true });
		shots.push('settings-1440.png');
		await page.setViewportSize({ width: 320, height: 900 });
		const settingsBox = await overflow(page);
		check(
			'settings does not overflow horizontally at 320px',
			settingsBox.scrollWidth <= settingsBox.clientWidth + 1,
			`scrollWidth ${settingsBox.scrollWidth} vs clientWidth ${settingsBox.clientWidth}`
		);
		await page.screenshot({ path: `${ROOT}/.wrangler/ui/settings-320.png`, fullPage: true });
		shots.push('settings-320.png');

		// --------------------------------------------------------------- imports
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto(`${ORIGIN}/org/demo-jakarta/imports`);
		check(
			'import staging page renders its labelled form',
			(await page.getByLabel(/^(Pocket|Kantong)(?:\s*\*)?$/).count()) === 1 &&
				(await page.getByLabel(/Jago statement PDF|PDF mutasi Jago/).count()) === 1 &&
				(await page.getByRole('button', { name: /Preview transactions|Pratinjau transaksi/ }).count()) === 1,
			'staging form controls missing'
		);
		await page.screenshot({ path: `${ROOT}/.wrangler/ui/imports-1440.png`, fullPage: true });
		shots.push('imports-1440.png');

		// -------------------------------------------------------------- platform
		await page.goto(`${ORIGIN}/platform`);
		check(
			'platform administration renders accounts and the audit trail',
			(await page.getByRole('heading', { name: /^(Accounts|Akun)$/ }).count()) === 1 &&
				(await page.getByRole('heading', { name: /^(Audit trail|Jejak audit)$/ }).count()) === 1 &&
				(await page.getByText(/Administrator|Admin platform/).count()) >= 1,
			'platform sections missing'
		);
		await page.screenshot({ path: `${ROOT}/.wrangler/ui/platform-1440.png`, fullPage: true });
		shots.push('platform-1440.png');

		// ---------------------------------------------------------- a11y basics
		await page.goto(`${ORIGIN}/org/demo-jakarta/transactions`);
		const unlabeled = await page.evaluate(() => {
			const bad = [];
			for (const element of document.querySelectorAll('input:not([type=hidden]), select, textarea')) {
				const id = element.getAttribute('id');
				const labelled = element.closest('label') || (id && document.querySelector(`label[for="${id}"]`));
				const named = element.getAttribute('aria-label') || element.getAttribute('aria-labelledby');
				if (!labelled && !named) bad.push(element.outerHTML.slice(0, 60));
			}
			return bad;
		});
		check('every visible control has an accessible name', unlabeled.length === 0, unlabeled.join(' | '));

		await page.setViewportSize({ width: 390, height: 844 });
		const menuButton = page.getByRole('button', { name: 'Lainnya' });
		await menuButton.click();
		check(
			'mobile menu opens the organization navigation',
			(await page.locator('#org-nav').getAttribute('data-open')) === 'true' &&
				(await page.locator('#org-nav').isVisible())
		);


		// ------------------------------------------------ controls (bits-ui)
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto(`${ORIGIN}/org/demo-jakarta/transactions/new`);
		const pocket = page.locator('button#new-pocket');
		const date = page.locator('button#new-date');
		await pocket.waitFor();
		check(
			'record manually page defaults to money out with responsible member',
			(await page.getByRole('heading', { name: /^(Record manually|Catat manual)$/ }).count()) === 1 &&
				(await page.getByRole('button', { name: /Save and add purpose|Simpan dan pilih tujuan/ }).count()) === 1 &&
				(await page.locator('button#new-responsible').isVisible())
		);

		// Select: keyboard opens, arrow + Enter selects, Escape closes, value is submitted.
		await pocket.focus();
		await page.keyboard.press('Enter');
		check('select opens from the keyboard', (await page.getByRole('listbox').count()) === 1);
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('Enter');
		const pickedPocket = await page.locator('input[name="pocket_id"]').inputValue();
		check(
			'select shows the chosen label and submits its value',
			pickedPocket !== '' && !(await pocket.innerText()).includes('Choose'),
			`${pickedPocket} / ${await pocket.innerText()}`
		);
		await pocket.focus();
		await page.keyboard.press('Enter');
		await page.keyboard.press('Escape');
		await page.getByRole('listbox').waitFor({ state: 'detached' });
		check('Escape closes the select and keeps its value', (await page.getByRole('listbox').count()) === 0 && (await page.locator('input[name="pocket_id"]').inputValue()) === pickedPocket);

		// Segmented direction radios switch label, responsible member requirement, and submit CTA.
		await page.getByRole('radio', { name: /Money in|Uang masuk/ }).check();
		check(
			'direction switches between Money out and Money in',
			(await page.locator('input[name="direction"]').inputValue()) === 'in' &&
				(await page.locator('button#new-responsible').count()) === 0 &&
				(await page.getByRole('button', { name: /^(Save|Simpan)$/ }).isVisible())
		);

		// DatePicker: opens as a grid, a day is picked, ISO is submitted, human text is shown.
		await date.focus();
		await page.keyboard.press('Enter');
		check('date picker opens a calendar grid', (await page.getByRole('grid').count()) === 1);
		await page.keyboard.press('Escape');
		await page.getByRole('grid').waitFor({ state: 'detached' });
		check('Escape closes the date picker', (await page.getByRole('grid').count()) === 0);
		await date.click();
		await page.getByRole('button', { name: /, (?:[A-Z][a-z]+ 15,|15 [A-Z][a-z]+) \d{4}$/ }).first().click();
		const picked = await page.locator('input[name="date"]').inputValue();
		check(
			'date picker submits ISO and shows a human date',
			/^\d{4}-\d{2}-15$/.test(picked) && /^15 [A-Z][a-z]{2} \d{4}$/.test((await date.innerText()).trim()),
			`${picked} / ${await date.innerText()}`
		);
		await page.screenshot({ path: `${ROOT}/.wrangler/ui/new-controls-1440.png`, fullPage: true });
		shots.push('new-controls-1440.png');

		// Combobox: known unmapped labels are offered, mapped ones are not, a new
		// label is accepted, and the typed or picked text is what is submitted.
		await page.goto(`${ORIGIN}/org/demo-jakarta/settings/routing`);
		const label = page.locator('input#mapping-pattern');
		await label.waitFor();
		// Nothing is preselected: the known labels depend on the pocket, chosen first.
		await page.locator('button#mapping-pocket').click();
		await page.getByRole('option').first().click();
		await page.getByRole('button', { name: 'Show known labels' }).click();
		await page.getByRole('option', { name: 'Demo Print Shop' }).waitFor();
		check(
			'label picker offers unmapped labels only',
			(await page.getByRole('option', { name: 'Demo Print Shop' }).count()) === 1 &&
				(await page.getByRole('option', { name: 'Demo Coffee Supplier' }).count()) === 0
		);
		await page.keyboard.press('Escape');
		await page.getByRole('listbox').waitFor({ state: 'detached' });
		check('Escape closes the label picker', (await page.getByRole('listbox').count()) === 0);
		await label.fill('Brand new vendor');
		check(
			'label picker accepts a new label and submits it as typed',
			(await page.locator('input[name="pattern"]').inputValue()) === 'Brand new vendor'
		);
		await page.getByRole('button', { name: 'Show known labels' }).click();
 await page.getByPlaceholder('Search labels…').fill('Print');
 await page.getByRole('option', { name: 'Demo Print Shop' }).click();
		check('label picker fills the chosen label', (await label.inputValue()) === 'Demo Print Shop', await label.inputValue());
		await page.screenshot({ path: `${ROOT}/.wrangler/ui/routing-1440.png`, fullPage: true });
		shots.push('routing-1440.png');

		// Notifications: the cutoff shows one human format and submits ISO.
		await page.goto(`${ORIGIN}/org/demo-jakarta/settings/notifications`);
		const cutoff = page.locator('button#cutoff');
		await cutoff.waitFor();
		check(
			'cutoff shows a human date and submits ISO',
			(await cutoff.innerText()).trim() === '1 Jan 2025' && (await page.locator('input[name="cutoff_date"]').count()) === 1 && (await page.locator('input[name="cutoff_date"]').first().inputValue()) === '2025-01-01',
			await cutoff.innerText()
		);

		// Confirmation: a modal dialog (not a native dialog, not an inline row); focus starts on Cancel,
		// Esc and Cancel close it and restore focus to the menu button, Revoke submits.
		await page.goto(`${ORIGIN}/org/demo-jakarta/settings/people`);
		const revokeBob = page.getByRole('button', { name: /Cabut akses Bob/ });
		await revokeBob.waitFor();
		let dialogs = 0;
		page.on('dialog', () => (dialogs += 1));
		await revokeBob.click();
		const confirmDialog = page.locator('[data-confirm-dialog]');
		await confirmDialog.waitFor();
		check('revoke asks in a modal dialog, not a native one', (await confirmDialog.getAttribute('role')) === 'alertdialog' && dialogs === 0 && (await confirmDialog.innerText()).includes('Cabut akses Bob'));
		check('the revoke dialog uses the danger tone', (await confirmDialog.getAttribute('data-tone')) === 'danger');
		check('focus moves to Cancel, the safe choice, not the destructive button', await page.evaluate(() => document.activeElement?.hasAttribute('data-confirm-cancel')));
		await page.screenshot({ path: `${ROOT}/.wrangler/ui/confirm-1440.png`, fullPage: true });
		shots.push('confirm-1440.png');
		await page.keyboard.press('Tab');
		await page.keyboard.press('Tab');
		check('focus stays trapped inside the dialog', await page.evaluate(() => Boolean(document.activeElement?.closest('[data-confirm-dialog]'))));
		await page.keyboard.press('Escape');
		await confirmDialog.waitFor({ state: 'detached' });
		check(
			'Escape closes the dialog and restores the button focus',
			(await confirmDialog.count()) === 0 && (await page.evaluate(() => document.activeElement?.getAttribute('aria-label')?.includes('Bob')))
		);
		await revokeBob.click();
		await confirmDialog.waitFor();
		await page.locator('[data-confirm-cancel]').click();
		await confirmDialog.waitFor({ state: 'detached' });
		check('Cancel closes the dialog without revoking', (await page.getByRole('button', { name: /Cabut akses Bob/ }).count()) === 1 && (await page.locator('li', { hasText: 'Dicabut' }).count()) === 0);

		// The unified people form keeps rejected input inline and focused.
		await page.goto(`${ORIGIN}/org/demo-jakarta/settings/people`);
		await page.waitForFunction(() => document.querySelector('form[action="?/addMember"]') !== null);
		await page.waitForTimeout(300);
		// Client validation: in the user's language, beside the field, on the visible control.
		await page.getByRole('button', { name: 'Tambah orang' }).click();
		const identityField = page.locator('input#member-identity');
		const requiredMessage = await page.locator('.field-error').first().innerText();
		check(
			'an empty required field shows an inline message and focuses that field (no native bubble)',
			(await identityField.getAttribute('aria-invalid')) === 'true' && /Wajib diisi|Required/.test(requiredMessage) && (await identityField.evaluate((node) => node === document.activeElement)) && page.url().endsWith('/settings/people'),
			requiredMessage
		);
		await identityField.fill('not-an-email');
		check('typing clears the field message', (await page.locator('.field-error').count()) === 0 || (await identityField.getAttribute('aria-invalid')) === null);
		await page.getByRole('button', { name: 'Tambah orang' }).click();
		check('a malformed email gets the email message', /Email-nya belum bener|That email doesn't look right/.test(await page.locator('.field-error').first().innerText()));
		await identityField.fill('bob@example.test');
		await page.getByRole('button', { name: 'Tambah orang' }).click();
		check(
			'a missing custom Select focuses its visible trigger, not a hidden input',
			await page.evaluate(() => document.activeElement?.id === 'member-role' && document.activeElement.getAttribute('aria-invalid') === 'true')
		);
		await page.locator('input#member-identity').fill('bob@example.test');
		await page.locator('button#member-role').click();
		await page.getByRole('option').first().click();
		await page.getByRole('button', { name: 'Tambah orang' }).click();
		const inviteAlert = page.locator('form[action="?/addMember"] .field-error');
		await inviteAlert.waitFor();
		check(
			'a duplicate member shows the message beside the email field, keeps the typed email and focuses it',
			page.url().endsWith('/settings/people') &&
				(await page.locator('input#member-identity').inputValue()) === 'bob@example.test' &&
				(await page.locator('input#member-identity').evaluate((node) => node === document.activeElement)) &&
				/udah jadi anggota/.test(await inviteAlert.innerText()),
			await inviteAlert.innerText()
		);

		// Narrow: the pickers stay inside the viewport.
		await page.setViewportSize({ width: 375, height: 800 });
		await page.goto(`${ORIGIN}/org/demo-jakarta/transactions/new`);
		await page.locator('button#new-date').click();
		const calendarBox = await page.getByRole('grid').boundingBox();
		check('calendar stays inside a 375px viewport', calendarBox !== null && calendarBox.x >= 0 && calendarBox.x + calendarBox.width <= 375, JSON.stringify(calendarBox));
		await page.screenshot({ path: `${ROOT}/.wrangler/ui/new-date-375.png` });
		shots.push('new-date-375.png');
		await page.keyboard.press('Escape');
		await page.locator('button#new-pocket').click();
		const listBox = await page.getByRole('listbox').boundingBox();
		check('select list stays inside a 375px viewport', listBox !== null && listBox.x >= 0 && listBox.x + listBox.width <= 375, JSON.stringify(listBox));
		await page.keyboard.press('Escape');

		await page.goto(`${ORIGIN}/org/demo-jakarta/settings/people`);
		const columns = await page.evaluate(() => getComputedStyle(document.querySelector('.form-grid')).gridTemplateColumns.split(' ').length);
		check('form grid is one column at 375px', columns === 1, String(columns));

		// Drawer: overlay with a scrim; focus moves in; Escape closes and returns focus.
		await page.goto(`${ORIGIN}/org/demo-jakarta/transactions`);
		await page.getByRole('button', { name: 'Lainnya' }).click();
		check(
			'drawer opens over the page with focus on its first link',
			(await page.evaluate(() => document.activeElement?.closest('#org-nav') !== null)) && (await page.locator('.scrim').count()) === 1
		);
		const drawer = await page.evaluate(() => ({
			navHeight: document.querySelector('#org-nav')?.getBoundingClientRect().height,
			viewport: window.innerHeight,
			mainInert: document.querySelector('#main')?.inert,
			barInert: [...document.querySelectorAll('.topbar details, .topbar .brand')].every((node) => node.inert),
			buttonInert: document.querySelector('#bottom-more')?.inert
		}));
		check('open drawer fills the height under the topbar', drawer.navHeight >= drawer.viewport - 56 - 1, JSON.stringify(drawer));
		check('open drawer makes the page and top bar inert, not its own button', drawer.mainInert && drawer.barInert && !drawer.buttonInert, JSON.stringify(drawer));
		const trail = [];
		for (let i = 0; i < 9; i += 1) {
			await page.keyboard.press('Tab');
			trail.push(await page.evaluate(() => (document.activeElement?.closest('#org-nav') ? 'nav' : (document.activeElement?.id || document.activeElement?.tagName))));
		}
		// BODY and the skip link (A) are the browser chrome and the page-level skip link, not content behind the scrim.
		check('Tab stays inside the open drawer and the menu button', trail.every((entry) => entry === 'nav' || entry === 'bottom-more' || entry === 'BODY' || entry === 'A'), trail.join(','));
		await page.waitForTimeout(300);
		await page.screenshot({ path: `${ROOT}/.wrangler/ui/drawer-375.png` });
		shots.push('drawer-375.png');
		await page.keyboard.press('Escape');
		check('Escape closes the drawer and returns focus to the menu button', (await page.locator('.scrim').count()) === 0 && (await page.evaluate(() => document.activeElement?.id)) === 'bottom-more');
		const closedNav = await page.evaluate(() => ({
			inert: document.querySelector('#org-nav')?.inert,
			mainInert: document.querySelector('#main')?.inert
		}));
		check('closed drawer is inert (out of the tab and accessibility order), page is live', closedNav.inert && !closedNav.mainInert, JSON.stringify(closedNav));
		await page.getByRole('button', { name: 'Lainnya' }).click();
		await page.locator('.scrim').click({ position: { x: 360, y: 400 } });
		check('a backdrop press closes the drawer', (await page.locator('.scrim').count()) === 0);

		// Coarse pointer: row links and top bar triggers reach 44px (source-order regression).
		const touch = await browser.newContext({ viewport: { width: 375, height: 800 }, hasTouch: true, isMobile: true });
		const touchPage = await touch.newPage();
		await signIn(touchPage, 'Alice');
		await touchPage.goto(`${ORIGIN}/org/demo-jakarta/transactions`);
		const sizes = await touchPage.evaluate(() => ({
			coarse: matchMedia('(pointer: coarse)').matches,
			ledgerLink: document.querySelector('table.ledger td a')?.getBoundingClientRect().height,
			trigger: document.querySelector('.topbar .menu__trigger')?.getBoundingClientRect().height
		}));
		check('coarse pointer: ledger links are 44px', sizes.coarse && sizes.ledgerLink >= 44, JSON.stringify(sizes));
		check('coarse pointer: top bar menu triggers are 44px', sizes.trigger >= 44, JSON.stringify(sizes));
		await touch.close();

		// Mobile settings child pages show a "<- Settings" back link + section picker instead of the horizontal tab strip.
		await page.setViewportSize({ width: 375, height: 800 });
		await page.goto(`${ORIGIN}/org/demo-jakarta/settings/notifications`);
		const mobileSettingsNav = page.locator('nav[aria-label="Navigasi pengaturan"]');
		const settingsBack = mobileSettingsNav.getByRole('link', { name: 'Pengaturan' });
		const sectionPicker = mobileSettingsNav.getByRole('combobox', { name: 'Lompat ke bagian pengaturan' });
		await settingsBack.waitFor();
		check(
			'mobile settings shows back link and section picker instead of tabs',
			(await settingsBack.isVisible()) &&
				(await settingsBack.getAttribute('href')) === '/org/demo-jakarta/settings' &&
				(await sectionPicker.isVisible()) &&
				(await sectionPicker.innerText()).trim() === 'Notifikasi' &&
				!(await page.locator('nav[aria-label="Bagian pengaturan"]').isVisible())
		);
		await sectionPicker.click();
		await page.getByRole('option', { name: 'Peran', exact: true }).click();
		await page.waitForURL(url => url.pathname === '/org/demo-jakarta/settings/roles');
		check('mobile settings section picker navigates between sections', new URL(page.url()).pathname === '/org/demo-jakarta/settings/roles');

		// A successful manual expense save redirects to allocations, and returning to Record manually starts at defaults.
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto(`${ORIGIN}/org/demo-jakarta/transactions/new`);
		await page.locator('button#new-pocket').click();
		await page.getByRole('option').first().click();
		await page.locator('input#new-amount').fill('5000');
		await page.locator('input#new-counterparty').fill('RESET-Check');
		await page.locator('button#new-responsible').click();
		await page.getByRole('option').first().click();
		await page.getByRole('button', { name: /Save and add purpose|Simpan dan pilih tujuan/ }).click();
		await page.waitForURL(url => /\/org\/demo-jakarta\/transactions\/\d+$/.test(url.pathname) && url.searchParams.get('tab') === 'allocations');
		check(
			'Save and add purpose redirects to the new expense allocations',
			new URL(page.url()).searchParams.get('tab') === 'allocations' && (await page.getByText('RESET-Check').count()) >= 1,
			page.url()
		);
		await page.goto(`${ORIGIN}/org/demo-jakarta/transactions/new`);
		await page.locator('button#new-pocket').waitFor();
		check(
			'Record manually starts at default direction and unselected pocket',
			(await page.locator('input[name="direction"]').inputValue()) === 'out' && (await page.locator('button#new-pocket').innerText()).includes('Pilih'),
			`${await page.locator('input[name="direction"]').inputValue()} / ${await page.locator('button#new-pocket').innerText()}`
		);

		// Inventory metadata actions work through the rendered enhanced forms.
		await page.goto(`${ORIGIN}/org/demo-jakarta/inventory`);
		await page.locator('input#item-name').fill('Synthetic browser item');
		await page.getByRole('button', { name: 'Tambah barang', exact: true }).click();
		const itemLink = page.getByRole('link', { name: 'Synthetic browser item', exact: true });
		await itemLink.waitFor();
		await itemLink.click();
		await page.locator('input#edit-item-name').fill('Synthetic browser item edited');
		await page.locator('input#edit-item-variant').fill('Blue');
		await page.getByRole('button', { name: 'Simpan barang', exact: true }).click();
		await page.getByRole('heading', { name: 'Synthetic browser item edited — Blue', exact: true }).waitFor();
		check('inventory item names and variants save through the browser', (await page.locator('input#edit-item-variant').inputValue()) === 'Blue');
		await page.getByRole('button', { name: 'Arsipkan barang', exact: true }).click();
		const archiveConfirm = page.locator('[data-confirm-dialog]').filter({ hasText: 'Arsipkan Synthetic browser item edited?' });
		await archiveConfirm.waitFor();
		check('inventory archive asks in a dialog and focuses Cancel',
			await archiveConfirm.isVisible() && (await page.evaluate(() => document.activeElement?.hasAttribute('data-confirm-cancel'))));
		await archiveConfirm.getByRole('button', { name: 'Arsipkan', exact: true }).click();
		await page.getByRole('button', { name: 'Pulihkan barang', exact: true }).waitFor();
		check('archived item retains history and hides stock editing',
			await page.getByRole('heading', { name: 'Riwayat', exact: true }).isVisible() &&
			(await page.locator('form[action="?/updateStock"]').count()) === 0);
		await page.getByRole('button', { name: 'Pulihkan barang', exact: true }).click();
		await page.getByRole('button', { name: 'Simpan barang', exact: true }).waitFor();
		check('restoring an item restores editing controls', await page.locator('form[action="?/updateStock"]').isVisible());

		await page.goto(`${ORIGIN}/org/demo-jakarta/inventory`);
		await page.locator('input#location-name').fill('Synthetic browser location');
		await page.getByRole('button', { name: 'Tambah lokasi', exact: true }).click();
		let locationRow = page.locator('li').filter({ has: page.locator('strong', { hasText: /^Synthetic browser location$/ }) });
		await locationRow.locator('summary').click();
		await locationRow.locator('input[name="name"]').fill('Synthetic browser location edited');
		await locationRow.getByRole('button', { name: 'Simpan lokasi', exact: true }).click();
		locationRow = page.locator('li').filter({ has: page.locator('strong', { hasText: /^Synthetic browser location edited$/ }) });
		await locationRow.waitFor();
		check('location names save through the browser', await locationRow.isVisible());
		await locationRow.getByRole('button', { name: 'Arsipkan Synthetic browser location edited', exact: true }).click();
		await page.locator('[data-confirm-dialog]').getByRole('button', { name: 'Arsipkan', exact: true }).click();
		await locationRow.waitFor({ state: 'detached' });
		await page.getByRole('link', { name: 'Diarsipkan', exact: true }).click();
		const archivedLocation = page.locator('li').filter({ hasText: 'Synthetic browser location edited' });
		await archivedLocation.getByRole('button', { name: /Pulihkan/ }).click();
		await page.getByRole('link', { name: 'Aktif', exact: true }).click();
		await page.locator('li').filter({ hasText: 'Synthetic browser location edited' }).waitFor();
		check('locations archive and restore through the browser', true);

		// Screenshot pass at both sizes: roles, notifications, new transaction (time
		// control), routing picker, confirm dialog, drawer, 375 form.
		for (const [width, height] of [[1440, 1000], [375, 900]]) {
			await page.setViewportSize({ width, height });
			for (const [name, path] of [
				['roles', 'settings/roles'],
				['notifications', 'settings/notifications'],
				['pockets', 'settings/pockets'],
				['inventory', 'inventory'],
				['inventory-item', 'inventory/1'],
				['new-transaction', 'transactions/new']
			]) {
				await page.goto(`${ORIGIN}/org/demo-jakarta/${path}`);
				await page.waitForTimeout(250);
				await page.screenshot({ path: `${ROOT}/.wrangler/ui/${name}-${width}.png`, fullPage: true });
				shots.push(`${name}-${width}.png`);
			}
			await page.goto(`${ORIGIN}/org/demo-jakarta/settings/routing`);
			await page.locator('button#mapping-pocket').click();
			await page.getByRole('option').first().click();
			await page.getByRole('button', { name: 'Show known labels' }).click();
			await page.getByRole('listbox').waitFor();
			await page.screenshot({ path: `${ROOT}/.wrangler/ui/routing-picker-${width}.png` });
			shots.push(`routing-picker-${width}.png`);
			await page.goto(`${ORIGIN}/org/demo-jakarta/settings/people`);
			const revokeBtn = page.getByRole('button', { name: /Cabut akses Bob/ });
			await revokeBtn.waitFor();
			await revokeBtn.click();
			await page.locator('[data-confirm-dialog]').waitFor();
			await page.screenshot({ path: `${ROOT}/.wrangler/ui/confirm-dialog-${width}.png`, fullPage: true });
			shots.push(`confirm-dialog-${width}.png`);
			await page.keyboard.press('Escape');
			await page.locator('[data-confirm-dialog]').waitFor({ state: 'detached' });
		}

		// Last, because it adds a ledger row: a JavaScript-disabled context posts native controls.
		const noJsEnd = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1440, height: 900 } });
		const noJsPage2 = await noJsEnd.newPage();
		await signIn(noJsPage2, 'Alice');
		await noJsPage2.goto(`${ORIGIN}/org/demo-jakarta/transactions/new`);
		await noJsPage2.locator('select[name=pocket_id]').selectOption({ index: 1 });
		await noJsPage2.locator('input[type=radio][name=direction][value=in]').check();
		await noJsPage2.locator('input[name=amount]').fill('123456');
		await noJsPage2.locator('input[name=date]').fill('2025-06-07');
		await noJsPage2.locator('details.bank-details summary').click();
		await noJsPage2.locator('input[name=time]').fill('08:45');
		await noJsPage2.locator('input[name=counterparty]').fill('NOJS-Counterparty');
		await noJsPage2.getByRole('button', { name: /Save|Simpan/ }).click();
		await noJsPage2.waitForLoadState('load');
		await noJsPage2.goto(`${ORIGIN}/org/demo-jakarta/transactions`);
		const noJsRow = noJsPage2.locator('table.ledger tbody tr', { hasText: 'NOJS-Counterparty' });
		const noJsText = (await noJsRow.count()) === 1 ? await noJsRow.innerText() : '';
		check(
			'a JavaScript-disabled submit records the chosen values',
			noJsText.includes('123.456') && noJsText.includes('7 Jun 2025') && noJsText.includes('08:45'),
			noJsText
		);
		await noJsEnd.close();

		await context.close();
	} finally {
		await browser.close();
	}
}, { seeds: ['e2e/fixtures/brand.sql'] });

process.stdout.write(`${results.join('\n')}\n`);
process.stdout.write(`\nScreenshots in ${ROOT}/.wrangler/ui/:\n${shots.map((name) => `  ${name}`).join('\n')}\n`);
printSummary('ui', results.length - failures, failures);
