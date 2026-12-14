// Claimant UI for reimbursement claims, end to end against the built Worker
// (package F): a user with no membership submits from a phone (receipt first,
// payout details the first time, Turnstile), gets the success screen, adds a
// second receipt with "+ Tambah struk lain" (note and payout kept, "Mungkin
// dobel" shown), sees the list, withdraws; Carol revises a "Perlu revisi" claim
// and writes in its thread; nobody else can open either claim or its receipt.
// Turnstile runs with Cloudflare's always-pass test keys; the widget script is
// stubbed (like Google sign-in in ui.mjs) so nothing depends on the network.
// Reviewers (package G): the pool is redacted, Lewati, Tolak, Minta revisi → the
// claimant revises → back in the organization's queue, Setujui with the org picker
// creates the purpose, "rekening berubah", mark paid, approve+paid in one step,
// reject after approval, and a claimant-reviewer can never act on their own claim.
// Screenshots: test-results/claims/ in the repo.

import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { chromium } from 'playwright';

import { ORIGIN, SECRET, withWorker } from './harness.mjs';
import { createSuite } from './report.mjs';

const suite = createSuite('claims');
const SHOTS = process.env.SHOTS_DIR ?? new URL('../test-results/claims/', import.meta.url).pathname;

// ------------------------------------------------------------ helpers

const CRC = Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});
const crc32 = (buffer) => {
	let c = 0xffffffff;
	for (const byte of buffer) c = CRC[(c ^ byte) & 255] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
	const body = Buffer.concat([Buffer.from(type), data]);
	const out = Buffer.alloc(body.length + 8);
	out.writeUInt32BE(data.length, 0);
	body.copy(out, 4);
	out.writeUInt32BE(crc32(body), body.length + 4);
	return out;
};
/** A decodable "receipt": white slip with grey lines, tinted by `seed` so hashes differ. */
function receiptPng(seed = 0, width = 180, height = 260) {
	const rows = [];
	for (let y = 0; y < height; y += 1) {
		const row = Buffer.alloc(1 + width * 3);
		for (let x = 0; x < width; x += 1) {
			const line = y % 22 > 15 && y % 22 < 19 && x > 18 && x < width - 18 - ((y * 7) % 40);
			row.set(line ? [120, 120, 128] : [250, 248 - seed, 240], 1 + x * 3);
		}
		rows.push(row);
	}
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header.set([8, 2, 0, 0, 0], 8);
	return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

/** Stands in for challenges.cloudflare.com: solves at once with Cloudflare's dummy token. */
const TURNSTILE_STUB = `(() => { let n = 0; const widgets = {};
window.turnstile = {
  render(el, o) { const id = 'w' + (++n); widgets[id] = o; el.setAttribute('data-stub-sitekey', o.sitekey); el.setAttribute('data-stub-action', o.action);
    setTimeout(() => o.callback('XXXX.DUMMY.TOKEN.XXXX'), 30); return id; },
  reset(id) { const o = widgets[id]; if (o) setTimeout(() => o.callback('XXXX.DUMMY.TOKEN.XXXX'), 30); },
  remove(id) { delete widgets[id]; }
}; })();`;

/** A session cookie minted with the codec in src/lib/server/session.ts (as ui.mjs does). */
function session(uid) {
	const exp = Math.floor(Date.now() / 1000) + 3600;
	const csrf = createHmac('sha256', SECRET).update(`csrf:${uid}:${exp}`).digest('hex').slice(0, 32);
	const payload = Buffer.from(JSON.stringify({ uid, csrf, exp }), 'utf8').toString('base64url');
	return { cookie: `pt_session=${payload}.${createHmac('sha256', SECRET).update(payload).digest('hex')}`, csrf, value: `${payload}.${createHmac('sha256', SECRET).update(payload).digest('hex')}` };
}

const get = (path, uid) => fetch(`${ORIGIN}${path}`, { redirect: 'manual', headers: uid ? { cookie: session(uid).cookie } : {} });
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

async function newPage(browser, uid, width) {
	const context = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, hasTouch: width < 600, isMobile: width < 600 });
	await context.route('https://challenges.cloudflare.com/**', (route) => route.fulfill({ contentType: 'text/javascript', body: TURNSTILE_STUB }));
	await context.addCookies([{ name: 'pt_session', value: session(uid).value, url: ORIGIN }]);
	const page = await context.newPage();
	return { context, page };
}

async function shot(page, name) {
	assert.ok(await overflow(page), `${name} overflows horizontally`);
	// A full-page capture paints fixed and sticky layers (the top bar, the off-screen
	// "Skip to content" link) at the current scroll offset, i.e. mid-page when a field
	// near the bottom has focus. Capture from the top so the image matches the page.
	await page.evaluate(() => window.scrollTo(0, 0));
	await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

await suite.run(() => withWorker(async () => {
	mkdirSync(SHOTS, { recursive: true });
	const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
	try {
		await suite.step('signed out: /reimburse pages send you to sign in', async () => {
			for (const path of ['/reimburse', '/reimburse/baru', '/reimburse/1', '/reimburse/files/1']) {
				const response = await get(path);
				assert.equal(response.status, 303, path);
				assert.match(response.headers.get('location') ?? '', /^\/login/);
			}
		});

		// ------------------------------------------------- Erin: no membership, phone
		const { context, page } = await newPage(browser, 'erin', 390);
		let firstClaimUrl = '';

		await suite.step('a user with no organization reaches Reimburse kamu (empty state with CTA)', async () => {
			assert.equal((await page.goto(`${ORIGIN}/reimburse`)).status(), 200);
			await page.getByRole('heading', { name: 'Reimburse kamu' }).waitFor();
			await page.getByText('Belum ada reimburse').waitFor();
			await page.waitForLoadState('networkidle');
			await shot(page, 'list-empty-390');
		});

		await suite.step('the account menu offers "Ajukan reimburse" to everyone signed in', async () => {
			await page.locator('.topbar summary[aria-label^="Akun"]').click();
			await page.locator('.menu__panel a[href="/reimburse/baru"]', { hasText: 'Ajukan reimburse' }).waitFor();
			await page.keyboard.press('Escape');
		});

		await suite.step('the form starts with "Foto struknya", today\'s date and the payout fields (first claim)', async () => {
			await page.locator('.empty a', { hasText: 'Ajukan reimburse' }).click();
			await page.waitForURL(/\/reimburse\/baru$/);
			await page.waitForLoadState('networkidle');
			const tap = page.getByRole('button', { name: /Foto struknya/ });
			await tap.waitFor();
			const box = await tap.boundingBox();
			assert.ok(box && box.height >= 150 && box.width >= 300, `big tap target, got ${JSON.stringify(box)}`);
			assert.equal(await page.locator('#receipt-camera').getAttribute('capture'), 'environment');
			assert.equal(await page.locator('#receipt-camera').getAttribute('accept'), 'image/*,application/pdf');
			await page.getByText('Rekening buat transfer').waitFor();
			assert.equal(await page.locator('#payout-holder').inputValue(), 'Erin (fixture)');
			assert.equal(await page.locator('.turnstile').getAttribute('data-stub-sitekey'), '1x00000000000000000000AA');
			assert.equal(await page.locator('.turnstile').getAttribute('data-stub-action'), 'claim_submit');
			await shot(page, 'submit-empty-390');
		});

		await suite.step('picking a receipt previews it; the amount is read as rupiah', async () => {
			await page.setInputFiles('#receipt-camera', { name: 'struk-snack.png', mimeType: 'image/png', buffer: receiptPng(0) });
			await page.locator('.receipt__img').waitFor();
			await page.locator('#claim-amount').fill('75.000');
			await page.getByText('Terbaca Rp 75.000').waitFor();
			await page.locator('#claim-description').fill('Snack dan minum');
			await page.locator('#claim-note').fill('Meetup Desember');
			await page.locator('#payout-bank').fill('BCA');
			await page.locator('#payout-number').fill('123-456-7890');
			await page.locator('#payout-holder').fill('Erin Fixture');
			await shot(page, 'submit-filled-390');
		});

		await suite.step('sending shows the success screen with "+ Tambah struk lain"', async () => {
			await page.getByRole('button', { name: 'Kirim reimburse' }).click();
			await page.getByRole('heading', { name: 'Terkirim!' }).waitFor();
			await page.locator('.claim-success__amount', { hasText: 'Rp 75.000' }).waitFor();
			firstClaimUrl = await page.getByRole('link', { name: 'Lihat statusnya' }).getAttribute('href');
			assert.match(firstClaimUrl, /^\/reimburse\/\d+$/);
			await shot(page, 'submit-success-390');
		});

		await suite.step('"+ Tambah struk lain" keeps the note and payout (now one compact line), clears the rest', async () => {
			await page.getByRole('link', { name: '+ Tambah struk lain' }).click();
			await page.getByRole('button', { name: /Foto struknya/ }).waitFor();
			assert.equal(await page.locator('#claim-note').inputValue(), 'Meetup Desember');
			assert.equal(await page.locator('#claim-amount').inputValue(), '');
			assert.equal(await page.locator('#claim-description').inputValue(), '');
			await page.locator('.payout-line', { hasText: 'BCA' }).waitFor();
			assert.match(await page.locator('.payout-line').innerText(), /1234567890/);
			await page.locator('.payout-line').getByRole('button', { name: 'Ubah' }).waitFor();
		});

		await suite.step('the same receipt and amount warn "Mungkin dobel" without blocking', async () => {
			await page.setInputFiles('#receipt-file', { name: 'struk-snack.png', mimeType: 'image/png', buffer: receiptPng(0) });
			await page.locator('#claim-amount').fill('75000');
			await page.locator('#claim-description').fill('Snack lagi');
			await page.locator('.claim-form .notice', { hasText: 'Mungkin dobel' }).waitFor();
			await shot(page, 'submit-duplicate-390');
			await page.getByRole('button', { name: 'Kirim reimburse' }).click();
			await page.getByRole('heading', { name: 'Terkirim!' }).waitFor();
			await page.locator('.claim-success .notice', { hasText: 'Mungkin dobel' }).waitFor();
		});

		await suite.step('Reimburse kamu lists both claims as Menunggu, never naming an organization', async () => {
			await page.goto(`${ORIGIN}/reimburse`);
			await page.waitForLoadState('networkidle');
			assert.equal(await page.locator('.claim-row').count(), 2);
			assert.equal(await page.locator('.claim-row .claim-status[data-status="waiting"]').count(), 2);
			await page.locator('.claim-row', { hasText: 'mungkin dobel' }).first().waitFor();
			assert.doesNotMatch(await page.locator('main').innerText(), /synthetic demo/);
			await shot(page, 'list-390');
		});

		await suite.step('the claim page shows status, receipt and history; the receipt streams privately', async () => {
			await page.goto(`${ORIGIN}${firstClaimUrl}`);
			await page.getByText('Lagi nunggu diambil pengurus', { exact: false }).waitFor();
			await page.getByText('Belum ada yang ambil').waitFor();
			const src = await page.locator('.claim-receipt img').getAttribute('src');
			assert.match(src, /^\/reimburse\/files\/\d+$/);
			const own = await get(src, 'erin');
			assert.equal(own.status, 200);
			assert.equal(own.headers.get('content-type'), 'image/png');
			assert.equal(own.headers.get('cache-control'), 'private, no-store');
			assert.equal(own.headers.get('x-content-type-options'), 'nosniff');
			assert.equal((await get(src, 'carol')).status, 404, 'another user gets 404 for the file');
			assert.equal((await get(src, 'alice')).status, 200, 'a pool reviewer may open a pooled receipt');
			assert.equal((await get(firstClaimUrl, 'carol')).status, 404, 'another user gets 404 for the claim');
			await page.waitForLoadState('networkidle');
			await shot(page, 'detail-waiting-390');
		});

		await suite.step('withdrawing asks first, then shows Dibatalkan', async () => {
			await page.getByRole('button', { name: 'Batalkan reimburse' }).click();
			await page.getByText('Yakin batalin?').waitFor();
			await Promise.all([
				page.waitForResponse((response) => response.url().includes('?/withdraw') && response.request().method() === 'POST'),
				page.getByRole('button', { name: 'Ya, batalkan' }).click()
			]);
			await page.getByText('Reimburse dibatalkan.').waitFor();
			await page.locator('.page-head .claim-status[data-status="withdrawn"]').waitFor();
			assert.equal(await page.getByRole('button', { name: 'Batalkan reimburse' }).count(), 0);
		});

		await suite.step('Turnstile is verified server-side: a submission without a token is refused', async () => {
			const { cookie, csrf } = session('erin');
			const before = await page.goto(`${ORIGIN}/reimburse`).then(() => page.locator('.claim-row').count());
			const form = new FormData();
			form.set('csrf_token', csrf);
			form.set('amount', '10000');
			form.set('purchase_date', '2026-01-02');
			form.set('description', 'No token');
			form.set('receipt', new Blob([receiptPng(9)], { type: 'image/png' }), 'x.png');
			const response = await fetch(`${ORIGIN}/reimburse/baru?/submit`, { method: 'POST', body: form, redirect: 'manual', headers: { cookie, origin: ORIGIN, accept: 'text/html' } });
			assert.equal(response.status, 400);
			assert.match(await response.text(), /Cek robotnya gagal/);
			await page.reload();
			assert.equal(await page.locator('.claim-row').count(), before);
		});
		await context.close();

		// ---------------------------------------------- Carol: "Perlu revisi" + thread
		const carol = await newPage(browser, 'carol', 390);
		await suite.step('a claim needing revision names the owning organization and the reviewer note', async () => {
			assert.equal((await carol.page.goto(`${ORIGIN}/reimburse/2`)).status(), 200);
			await carol.page.locator('.page-head .claim-status[data-status="changes_requested"]').waitFor();
			await carol.page.getByText('Jakarta — synthetic demo minta kamu revisi', { exact: false }).waitFor();
			await carol.page.getByText('DEMO: please attach a clearer receipt').waitFor();
			await carol.page.getByRole('heading', { name: /Ngobrol sama Jakarta/ }).waitFor();
			await carol.page.waitForLoadState('networkidle');
			await shot(carol.page, 'detail-revise-390');
		});

		await suite.step('the claimant writes in the thread', async () => {
			await carol.page.locator('#claim-message').fill('Struk aslinya agak buram, aku foto ulang ya.');
			await carol.page.getByRole('button', { name: 'Kirim', exact: true }).click();
			await carol.page.locator('.chat__item--mine', { hasText: 'foto ulang' }).waitFor();
		});

		await suite.step('resubmitting with a new receipt goes back to Menunggu', async () => {
			await carol.page.setInputFiles('#revise-receipt-file', { name: 'struk-jelas.png', mimeType: 'image/png', buffer: receiptPng(3) });
			await carol.page.locator('#revise-amount').fill('120.000');
			await carol.page.getByRole('button', { name: 'Kirim ulang' }).click();
			await carol.page.getByText('Revisi terkirim.', { exact: false }).waitFor();
			await carol.page.locator('.page-head .claim-status[data-status="waiting"]').waitFor();
			await carol.page.getByText('Jakarta — synthetic demo lagi ngecek revisi kamu.').waitFor();
			await carol.page.getByText('Struk sebelumnya (1)').waitFor();
		});

		await suite.step('a pooled claim of hers never names an organization', async () => {
			await carol.page.goto(`${ORIGIN}/reimburse/1`);
			await carol.page.getByText('Belum ada yang ambil').waitFor();
			assert.doesNotMatch(await carol.page.locator('main').innerText(), /synthetic demo/);
		});
		await carol.context.close();

		// ------------------------------------------------------------ desktop
		const desk = await newPage(browser, 'carol', 1440);
		await suite.step('list, form and claim page at 1440', async () => {
			await desk.page.goto(`${ORIGIN}/reimburse`);
			await desk.page.waitForLoadState('networkidle');
			await shot(desk.page, 'list-1440');
			await desk.page.goto(`${ORIGIN}/reimburse/baru`);
			await desk.page.waitForLoadState('networkidle');
			await desk.page.locator('.payout-line', { hasText: 'DEMO Bank' }).waitFor();
			await shot(desk.page, 'submit-1440');
			await desk.page.goto(`${ORIGIN}/reimburse/2`);
			await desk.page.waitForLoadState('networkidle');
			await shot(desk.page, 'detail-1440');
		});
		await desk.context.close();

		await suite.step('the Profile page saves payout details', async () => {
			const prof = await newPage(browser, 'erin', 390);
			await prof.page.goto(`${ORIGIN}/account#payout`);
			await prof.page.waitForLoadState('networkidle');
			assert.equal(await prof.page.locator('#profile-payout-number').inputValue(), '1234567890');
			await prof.page.locator('#profile-payout-number').fill('99');
			await prof.page.getByRole('button', { name: 'Simpan rekening' }).click();
			await prof.page.getByText('Nomor rekening harus 5 sampai 30 angka.').waitFor();
			await prof.page.locator('#profile-payout-number').fill('9988776655');
			await prof.page.getByRole('button', { name: 'Simpan rekening' }).click();
			await prof.page.getByText('Rekening tersimpan.').waitFor();
			await prof.context.close();
		});

		// ================================================= reviewers (package G)
		/** Submits a claim the way the form does (Turnstile's dummy token passes with the test keys). */
		async function submitAs(uid, { amount, description, note = '', seed, payout = null }) {
			const { cookie, csrf } = session(uid);
			const form = new FormData();
			form.set('csrf_token', csrf);
			form.set('amount', amount);
			form.set('purchase_date', '2026-11-30');
			form.set('description', description);
			form.set('event_note', note);
			form.set('cf-turnstile-response', 'XXXX.DUMMY.TOKEN.XXXX');
			if (payout) {
				form.set('payout_edit', '1');
				form.set('payout_bank_name', payout.bank);
				form.set('payout_account_number', payout.number);
				form.set('payout_account_holder', payout.holder);
			}
			form.set('receipt', new Blob([receiptPng(seed)], { type: 'image/png' }), `struk-${seed}.png`);
			const response = await fetch(`${ORIGIN}/reimburse/baru?/submit`, { method: 'POST', body: form, redirect: 'manual', headers: { cookie, origin: ORIGIN, accept: 'application/json', 'x-sveltekit-action': 'true' } });
			const body = await response.json();
			assert.equal(body.type, 'success', `${uid} submits "${description}": ${JSON.stringify(body)}`);
		}
		/** Posts a form action as an enhanced form would and returns SvelteKit's JSON answer. */
		async function actionAs(uid, path, fields) {
			const { cookie, csrf } = session(uid);
			const form = new FormData();
			form.set('csrf_token', csrf);
			for (const [key, value] of Object.entries(fields)) form.set(key, value);
			const response = await fetch(`${ORIGIN}${path}`, { method: 'POST', body: form, redirect: 'manual', headers: { cookie, origin: ORIGIN, accept: 'application/json', 'x-sveltekit-action': 'true' } });
			return { status: response.status, body: await response.json() };
		}
		const card = (page, text) => page.locator('.pool-card', { hasText: text });
		const claimIdOf = async (page, text) => Number(await card(page, text).getAttribute('data-claim-id'));
		const PRIVATE = ['dina@example.test', 'erin@example.test', 'carol@example.test', 'bob@example.test', '4455667788', '9988776655', '0000000000', '7778889990'];

		await suite.step('claims from two people (one of them a reviewer) land in the pool', async () => {
			await submitAs('dina', { amount: '350.000', description: 'Sewa proyektor', note: 'Meetup Desember', seed: 20 });
			await submitAs('dina', { amount: '180.000', description: 'Cetak banner', note: 'Meetup Desember', seed: 21 });
			await submitAs('bob', { amount: '95.000', description: 'Kabel HDMI', note: 'Workshop', seed: 0, payout: { bank: 'DEMO Bank', number: '7778889990', holder: 'Bob Fixture' } });
		});

		const alice = await newPage(browser, 'alice', 390);
		let projector = 0;
		let banner = 0;
		let cable = 0;
		await suite.step('Reimburse masuk shows the pool redacted: name, @domain, approved count, never the email or account', async () => {
			assert.equal((await alice.page.goto(`${ORIGIN}/reimburse/masuk`)).status(), 200);
			await alice.page.waitForLoadState('networkidle');
			await alice.page.getByRole('heading', { name: 'Reimburse masuk' }).waitFor();
			for (const text of ['Sewa proyektor', 'Cetak banner', 'Kabel HDMI', 'DEMO: snacks', 'Snack lagi']) await card(alice.page, text).waitFor();
			projector = await claimIdOf(alice.page, 'Sewa proyektor');
			banner = await claimIdOf(alice.page, 'Cetak banner');
			cable = await claimIdOf(alice.page, 'Kabel HDMI');
			const html = await alice.page.content();
			for (const secret of PRIVATE) assert.ok(!html.includes(secret), `the pool never shows ${secret}`);
			const projectorCard = card(alice.page, 'Sewa proyektor');
			await projectorCard.getByText('Dina (fixture)').waitFor();
			await projectorCard.getByText('@example.test').waitFor();
			await projectorCard.getByText('Baru pertama').waitFor();
			await projectorCard.getByText('Meetup Desember').waitFor();
			await projectorCard.getByText('Rp 350.000').waitFor();
			// Bob's receipt is the same image as Erin's "Snack lagi": both warn.
			await card(alice.page, 'Snack lagi').getByText('Mungkin dobel').waitFor();
			await card(alice.page, 'Kabel HDMI').getByText('Mungkin dobel').waitFor();
			await alice.page.waitForLoadState('networkidle');
			assert.ok(await projectorCard.locator('.pool-card__receipt img').evaluate((img) => img.complete && img.naturalWidth > 0), 'the receipt thumbnail loads');
			await shot(alice.page, 'pool-390');
		});

		await suite.step('Lewati hides a claim only for this reviewer, and it can be brought back', async () => {
			await card(alice.page, 'DEMO: snacks').getByRole('button', { name: 'Lewati' }).click();
			await alice.page.getByText('Dilewati. Bisa dilihat lagi', { exact: false }).waitFor();
			await card(alice.page, 'DEMO: snacks').waitFor({ state: 'detached' });
			assert.match(await (await get('/reimburse/masuk', 'bob')).text(), /DEMO: snacks/, 'another reviewer still sees it');
			await alice.page.getByRole('link', { name: /Dilewati/ }).click();
			await card(alice.page, 'DEMO: snacks').getByText('Dilewati').first().waitFor();
			await card(alice.page, 'DEMO: snacks').getByRole('button', { name: 'Balikin' }).click();
			await alice.page.getByText('Udah balik ke daftar kamu.').waitFor();
			await alice.page.getByRole('link', { name: /Belum dicek/ }).click();
			await card(alice.page, 'DEMO: snacks').waitFor();
		});

		await suite.step('Tolak needs a reason, then closes the claim for everyone', async () => {
			await card(alice.page, 'Snack lagi').getByRole('link', { name: 'Tolak' }).click();
			const dialog = alice.page.getByRole('dialog');
			await dialog.getByRole('heading', { name: 'Tolak reimburse ini' }).waitFor();
			await dialog.getByRole('button', { name: 'Tolak reimburse' }).click();
			await dialog.getByText('Tulis pesannya dulu ya.').waitFor();
			await dialog.locator('textarea[name="note"]').fill('Struknya sama dengan yang udah kamu batalin.');
			await dialog.getByRole('button', { name: 'Tolak reimburse' }).click();
			await alice.page.getByText('Ditolak. Alasannya udah dikirim ke Erin', { exact: false }).waitFor();
			await card(alice.page, 'Snack lagi').waitFor({ state: 'detached' });
			assert.doesNotMatch(await (await get('/reimburse/masuk', 'bob')).text(), /Snack lagi/);
			assert.match(await (await get('/reimburse', 'erin')).text(), /data-status="declined"/);
		});

		await suite.step('Minta revisi moves the claim into the reviewer\'s organization with a message', async () => {
			await card(alice.page, 'Cetak banner').getByRole('link', { name: 'Minta revisi' }).click();
			const dialog = alice.page.getByRole('dialog');
			await dialog.getByText('Jakarta — synthetic demo yang pegang', { exact: false }).waitFor();
			await dialog.locator('textarea[name="note"]').fill('Ukuran bannernya berapa? Tolong tulis di deskripsi ya.');
			await dialog.getByRole('button', { name: 'Kirim permintaan revisi' }).click();
			await alice.page.getByText('Permintaan revisi terkirim ke Dina (fixture)', { exact: false }).waitFor();
			await card(alice.page, 'Cetak banner').waitFor({ state: 'detached' });
			assert.doesNotMatch(await (await get('/reimburse/masuk', 'bob')).text(), /Cetak banner/, 'it left the pool for everyone');
		});
		await alice.context.close();

		await suite.step('the claimant revises; the claim goes back to its organization\'s queue, not the pool', async () => {
			const dina = await newPage(browser, 'dina', 390);
			await dina.page.goto(`${ORIGIN}/reimburse/${banner}`);
			await dina.page.waitForLoadState('networkidle');
			await dina.page.getByText('Jakarta — synthetic demo minta kamu revisi', { exact: false }).waitFor();
			await dina.page.getByText('Ukuran bannernya berapa?').waitFor();
			await dina.page.locator('#revise-description').fill('Cetak banner 2x1 m');
			await dina.page.getByRole('button', { name: 'Kirim ulang' }).click();
			await dina.page.getByText('Revisi terkirim.', { exact: false }).waitFor();
			await dina.context.close();
			assert.doesNotMatch(await (await get('/reimburse/masuk', 'alice')).text(), /Cetak banner/);
		});

		await suite.step('the organization queue lists its claims by status with the claimant\'s full email', async () => {
			const queue = await newPage(browser, 'alice', 390);
			assert.equal((await queue.page.goto(`${ORIGIN}/org/demo-jakarta/reimburse`)).status(), 200);
			await queue.page.waitForLoadState('networkidle');
			await queue.page.locator('.tabs a[aria-current="page"]', { hasText: 'Perlu dicek' }).waitFor();
			const row = queue.page.locator('.queue-row', { hasText: 'Cetak banner 2x1 m' });
			await row.getByText('dina@example.test').waitFor();
			await row.locator('.claim-status[data-status="waiting"]').waitFor();
			await queue.page.locator('.queue-row', { hasText: 'DEMO: printed name tags' }).getByText('carol@example.test').waitFor();
			await queue.page.waitForLoadState('networkidle');
			await shot(queue.page, 'queue-390');
			assert.equal((await get('/org/demo-jakarta/reimburse', 'dina')).status, 403, 'a non-member cannot open the queue');
			assert.equal((await get('/reimburse/masuk', 'erin')).status, 404, 'a non-reviewer has no pool');
			await queue.context.close();
		});

		const bob = await newPage(browser, 'bob', 390);
		await suite.step('a claimant who is also a reviewer sees their claim read-only, and the server refuses it', async () => {
			await bob.page.goto(`${ORIGIN}/reimburse/masuk`);
			await bob.page.waitForLoadState('networkidle');
			const own = card(bob.page, 'Kabel HDMI');
			await own.getByText('Punya kamu').waitFor();
			await own.getByText('Ini reimburse kamu sendiri.', { exact: false }).waitFor();
			assert.equal(await own.getByRole('link', { name: 'Setujui' }).count(), 0);
			const refused = await actionAs('bob', `/reimburse/${cable}?/approve`, { revision: '1', org_id: '2' });
			assert.equal(refused.body.type, 'failure');
			assert.equal(refused.body.status, 403);
			assert.match(JSON.stringify(refused.body.data), /claimant_cannot_decide/);
		});

		await suite.step('Setujui offers only the reviewer\'s own organizations and needs one picked', async () => {
			await card(bob.page, 'Sewa proyektor').getByRole('link', { name: 'Setujui' }).click();
			const dialog = bob.page.getByRole('dialog');
			await dialog.getByRole('heading', { name: 'Setujui reimburse ini' }).waitFor();
			assert.equal(await dialog.getByRole('radio').count(), 2);
			await dialog.getByText('Indonesia — synthetic demo').waitFor();
			await dialog.getByText('Jakarta — synthetic demo').waitFor();
			await dialog.getByRole('button', { name: 'Setujui', exact: true }).click();
			await dialog.getByText('Pilih dulu organisasinya.').waitFor();
			await dialog.getByText('Indonesia — synthetic demo').click();
			await dialog.locator('textarea[name="note"]').fill('Makasih udah nalangin!');
			await shot(bob.page, 'approve-dialog-390');
			await dialog.getByRole('button', { name: 'Setujui', exact: true }).click();
			await bob.page.getByText('Disetujui dan masuk ke Indonesia — synthetic demo', { exact: false }).waitFor();
			await card(bob.page, 'Sewa proyektor').waitFor({ state: 'detached' });
		});

		let purposeUrl = '';
		await suite.step('approving created the purpose; the owner sees email, account and the purpose link', async () => {
			await bob.page.getByRole('link', { name: 'Buka', exact: true }).click();
			await bob.page.waitForURL(new RegExp(`/reimburse/${projector}$`));
			await bob.page.locator('.page-head .claim-status[data-status="approved"]').waitFor();
			await bob.page.getByText('dina@example.test').waitFor();
			await bob.page.locator('.owner-payout__number', { hasText: '4455667788' }).waitFor();
			purposeUrl = await bob.page.getByRole('link', { name: 'Reimburse: Sewa proyektor' }).getAttribute('href');
			assert.match(purposeUrl, /^\/org\/demo-indonesia\/purposes\/\d+$/);
			assert.equal((await get(`/reimburse/${projector}`, 'alice')).status, 404, 'a reviewer of another organization lost access');
		});

		await suite.step('the purpose page shows where it came from: claimant, amount, receipt, status', async () => {
			await bob.page.goto(`${ORIGIN}${purposeUrl}`);
			await bob.page.waitForLoadState('networkidle');
			const panel = bob.page.locator('.purpose-claim');
			await panel.getByText(`Dari reimburse #${projector}`).waitFor();
			await panel.getByText('dina@example.test').waitFor();
			await panel.getByText('Rp 350.000').waitFor();
			await panel.locator('.claim-status[data-status="approved"]').waitFor();
			await panel.getByRole('link', { name: 'Buka reimburse' }).waitFor();
			await bob.page.locator('.purpose-claim__receipt').waitFor();
		});

		await suite.step('"rekening berubah": the claimant changed accounts after approval, the approver picks the new one', async () => {
			const changed = await actionAs('dina', '/account?/payout', { payout_bank_name: 'Bank Baru', payout_account_number: '1122334455', payout_account_holder: 'Dina Fixture' });
			assert.equal(changed.body.type, 'success', JSON.stringify(changed.body));
			await bob.page.goto(`${ORIGIN}/reimburse/${projector}`);
			await bob.page.waitForLoadState('networkidle');
			const box = bob.page.locator('.owner-changed');
			await box.getByText('Rekening berubah').waitFor();
			await box.getByText('1122334455').waitFor();
			await bob.page.waitForLoadState('networkidle');
			await shot(bob.page, 'owner-detail-390');
			await box.getByRole('button', { name: 'Pakai rekening baru' }).click();
			await bob.page.getByText('Sekarang pakai rekening yang baru.').waitFor();
			await bob.page.locator('.owner-payout__number', { hasText: '1122334455' }).waitFor();
			assert.equal(await bob.page.locator('.owner-changed').count(), 0);
		});

		await suite.step('transfer proof marks it "Sudah dibayar"; the claimant can open the proof', async () => {
			await bob.page.getByRole('button', { name: 'Tandai sudah dibayar' }).click();
			await bob.page.getByText('Upload dulu bukti transfernya.').waitFor();
			await bob.page.setInputFiles('#owner-pay-proof', { name: 'bukti-transfer.png', mimeType: 'image/png', buffer: receiptPng(30) });
			await bob.page.getByRole('button', { name: 'Tandai sudah dibayar' }).click();
			await bob.page.getByText('Udah ditandai sudah dibayar', { exact: false }).waitFor();
			await bob.page.locator('.page-head .claim-status[data-status="paid"]').waitFor();
			const proof = await bob.page.locator('.owner-files a', { hasText: 'bukti-transfer.png' }).getAttribute('href');
			assert.equal((await get(proof, 'dina')).status, 200, 'the claimant can open the transfer proof');
			assert.equal((await get(proof, 'alice')).status, 404);
			assert.match(await (await get(`/reimburse/${projector}`, 'dina')).text(), /data-status="paid"/);
		});

		await suite.step('a resubmitted claim is approved from its organization, paid in the same step', async () => {
			await bob.page.goto(`${ORIGIN}/org/demo-jakarta/reimburse`);
			await bob.page.waitForLoadState('networkidle');
			await bob.page.locator('.queue-row', { hasText: 'Cetak banner 2x1 m' }).click();
			await bob.page.waitForURL(new RegExp(`/reimburse/${banner}$`));
			await bob.page.getByText('Dina (fixture) udah kirim revisi', { exact: false }).waitFor();
			await bob.page.locator('.owner-choices').getByRole('button', { name: 'Setujui' }).click();
			await bob.page.getByText('Masuk ke Jakarta — synthetic demo').waitFor();
			await bob.page.getByText('Udah ditransfer? Sekalian upload bukti transfernya').click();
			await bob.page.setInputFiles('#owner-approve-proof', { name: 'bukti-banner.png', mimeType: 'image/png', buffer: receiptPng(31) });
			await bob.page.getByRole('button', { name: 'Setujui & tandai sudah dibayar' }).click();
			await bob.page.locator('.page-head .claim-status[data-status="paid"]').waitFor();
			await bob.page.getByText('bukti-banner.png').waitFor();
		});
		await bob.context.close();

		await suite.step('reject after approval while nothing is allocated', async () => {
			const reviewer = await newPage(browser, 'alice', 390);
			await reviewer.page.goto(`${ORIGIN}/reimburse/${cable}`);
			await reviewer.page.waitForLoadState('networkidle');
			await reviewer.page.getByRole('heading', { name: 'Keputusan kamu' }).waitFor();
			assert.ok(!(await reviewer.page.content()).includes('bob@example.test'), 'a pool reviewer\'s claim page stays redacted');
			await reviewer.page.getByRole('button', { name: 'Setujui' }).click();
			await reviewer.page.getByRole('button', { name: 'Setujui', exact: true }).last().click();
			await reviewer.page.getByText('Disetujui. Sekarang udah jadi Tujuan di Jakarta', { exact: false }).waitFor();
			await reviewer.page.getByText('bob@example.test').waitFor();
			await reviewer.page.getByText('Batalkan persetujuan').first().click();
			await reviewer.page.locator('#owner-reject-note').fill('Kabelnya ternyata dipinjemin, nggak dibeli.');
			await reviewer.page.getByRole('button', { name: 'Batalkan persetujuan' }).click();
			await reviewer.page.getByText('Persetujuan dibatalin.', { exact: false }).waitFor();
			await reviewer.page.locator('.page-head .claim-status[data-status="declined"]').waitFor();
			await reviewer.context.close();
		});

		await suite.step('pool, queue and claim page at 1440', async () => {
			const desk = await newPage(browser, 'bob', 1440);
			await desk.page.goto(`${ORIGIN}/reimburse/masuk`);
			await desk.page.waitForLoadState('networkidle');
			await shot(desk.page, 'pool-1440');
			await desk.page.goto(`${ORIGIN}/org/demo-jakarta/reimburse?status=paid`);
			await desk.page.waitForLoadState('networkidle');
			await desk.page.locator('.queue-row', { hasText: 'Cetak banner' }).waitFor();
			await desk.page.waitForLoadState('networkidle');
			await shot(desk.page, 'queue-1440');
			await desk.page.goto(`${ORIGIN}/reimburse/${projector}`);
			await desk.page.waitForLoadState('networkidle');
			await shot(desk.page, 'owner-detail-1440');
			await desk.context.close();
		});

		await suite.step('at 390 the top bar stays pinned and "Skip to content" stays off-screen while scrolled', async () => {
			const phone = await newPage(browser, 'erin', 390);
			await phone.page.goto(`${ORIGIN}/reimburse/baru`);
			await phone.page.waitForLoadState('networkidle');
			await phone.page.getByRole('button', { name: 'Kirim reimburse' }).focus();
			const layout = await phone.page.evaluate(() => ({
				scrolled: window.scrollY,
				skipBottom: document.querySelector('.skip-link').getBoundingClientRect().bottom,
				topbarTop: document.querySelector('.topbar').getBoundingClientRect().top
			}));
			assert.ok(layout.scrolled > 0, 'the page scrolled to the focused field');
			assert.ok(layout.skipBottom <= 0, `skip link hidden above the viewport (bottom ${layout.skipBottom})`);
			assert.equal(layout.topbarTop, 0, 'top bar pinned to the top');
			await phone.context.close();
		});

		await suite.step('switching a user to English translates the reimbursement pages, then restores Indonesian', async () => {
			const lang = await newPage(browser, 'erin', 390);
			await lang.page.goto(`${ORIGIN}/account`);
			await lang.page.waitForLoadState('networkidle');
			await lang.page.getByRole('radio', { name: 'English' }).click();
			await lang.page.getByRole('button', { name: 'Simpan bahasa' }).click();
			await lang.page.waitForURL((url) => url.pathname === '/account' && url.searchParams.get('saved') === '1');
			await lang.page.goto(`${ORIGIN}/reimburse`);
			await lang.page.getByRole('heading', { name: 'My reimbursements' }).waitFor();
			await lang.page.goto(`${ORIGIN}/account`);
			await lang.page.waitForLoadState('networkidle');
			await lang.page.getByRole('radio', { name: 'Bahasa Indonesia' }).click();
			await lang.page.getByRole('button', { name: 'Save language' }).click();
			await lang.page.waitForURL((url) => url.pathname === '/account' && url.searchParams.get('saved') === '1');
			await lang.context.close();
		});
	} finally {
		await browser.close();
	}
}, { seeds: ['e2e/fixtures/claims.sql'] }));
