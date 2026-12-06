// Claimant UI for reimbursement claims, end to end against the built Worker
// (package F): a user with no membership submits from a phone (receipt first,
// payout details the first time, Turnstile), gets the success screen, adds a
// second receipt with "+ Tambah struk lain" (note and payout kept, "Mungkin
// dobel" shown), sees the list, withdraws; Carol revises a "Perlu revisi" claim
// and writes in its thread; nobody else can open either claim or its receipt.
// Turnstile runs with Cloudflare's always-pass test keys; the widget script is
// stubbed (like Google sign-in in ui.mjs) so nothing depends on the network.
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
			await page.locator('.topbar summary[aria-label^="Account"]').click();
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
			await page.getByRole('button', { name: 'Ya, batalkan' }).click();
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
			assert.equal(await prof.page.locator('#profile-payout-number').inputValue(), '1234567890');
			await prof.page.locator('#profile-payout-number').fill('99');
			await prof.page.getByRole('button', { name: 'Simpan rekening' }).click();
			await prof.page.getByText('Nomor rekening harus 5 sampai 30 angka.').waitFor();
			await prof.page.locator('#profile-payout-number').fill('9988776655');
			await prof.page.getByRole('button', { name: 'Simpan rekening' }).click();
			await prof.page.getByText('Rekening tersimpan.').waitFor();
			await prof.context.close();
		});
	} finally {
		await browser.close();
	}
}, { seeds: ['e2e/fixtures/claims.sql'] }));
