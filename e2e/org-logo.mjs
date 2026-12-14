// Organization logo, end to end against the built Worker: upload with and
// without JavaScript, replace and remove (old objects stop resolving), hostile
// and oversize files rejected inline, the public image route's headers, who may
// change it, and the sidebar / org switcher with and without a logo at 390 and
// 1440 px. Screenshots go to SHOTS_DIR (default .wrangler/org-logo in the workspace).

import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { chromium } from 'playwright';

import { ORIGIN, ROOT, withWorker } from './harness.mjs';
import { createSuite } from './report.mjs';

const suite = createSuite('org-logo');
const SHOTS = process.env.SHOTS_DIR ?? `${ROOT}/.wrangler/org-logo`;
const ORG = `${ORIGIN}/org/demo-jakarta`;
const SETTINGS = `${ORG}/settings/organization`;

// ------------------------------------------------------------ test images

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
/** A real, decodable RGBA PNG: teal tile with a white triangle ("logo"). */
function png(width, height) {
	const rows = [];
	for (let y = 0; y < height; y += 1) {
		const row = Buffer.alloc(1 + width * 4);
		for (let x = 0; x < width; x += 1) {
			const inside = y > height * 0.25 && y < height * 0.75 && Math.abs(x - width / 2) < (y - height * 0.25) * 0.5;
			row.set(inside ? [255, 255, 255, 255] : [30, 90, 80, 255], 1 + x * 4);
		}
		rows.push(row);
	}
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header.set([8, 6, 0, 0, 0], 8);
	return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}
const svgLogo = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#7c3aed"/><path d="M20 44 32 18l12 26z" fill="#fff"/></svg>');
const evilSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>alert(1)</script><rect width="10" height="10"/></svg>');

const png512 = png(512, 512);
const pngWide = png(300, 150);
const file = (name, mimeType, buffer) => ({ name, mimeType, buffer });

async function signIn(context, identity) {
	const page = await context.newPage();
	await page.goto(`${ORIGIN}/login`);
	await page.getByRole('button', { name: new RegExp(identity) }).click();
	await page.waitForURL((url) => url.pathname !== '/login');
	return page;
}

const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const logoSrc = (page, selector) => page.locator(`${selector} img`).first().getAttribute('src');
const publicFetch = (path) => fetch(`${ORIGIN}${path}`, { redirect: 'manual' });

await suite.run(() => withWorker(async () => {
	mkdirSync(SHOTS, { recursive: true });
	const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
	try {
		// -------------------------------------------- plain multipart POST, no JavaScript
		const plainContext = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1440, height: 900 } });
		const plain = await signIn(plainContext, 'Alice');
		let firstSrc = '';
		await suite.step('no-JS: a member who can manage roles opens the Organization settings page', async () => {
			assert.equal((await plain.goto(SETTINGS)).status(), 200);
			assert.equal(await plain.locator('.sidebar__org img').count(), 0, 'no logo yet');
			assert.match(await plain.locator('.sidebar__org .org-avatar').innerText(), /^JS$/);
		});
		await suite.step('no-JS: choosing a PNG and pressing Save logo uploads it', async () => {
			await plain.setInputFiles('#logo-file', file('Jakarta logo.png', 'image/png', png512));
			await Promise.all([plain.waitForURL(/\?msg=/), plain.getByRole('button', { name: 'Simpan logo' }).click()]);
			await plain.getByText('Logo tersimpan.').waitFor();
			firstSrc = await logoSrc(plain, '.sidebar__org');
			assert.match(firstSrc, /^\/org-logo\/1\/[0-9a-f]{64}\.png$/);
			assert.match(await plain.locator('.logo__file').first().innerText(), /Jakarta logo\.png/);
		});
		await plainContext.close();

		await suite.step('the logo is public: no session, long immutable cache, nosniff', async () => {
			const response = await publicFetch(firstSrc);
			assert.equal(response.status, 200);
			assert.equal(response.headers.get('content-type'), 'image/png');
			assert.equal(response.headers.get('cache-control'), 'public, max-age=31536000, immutable');
			assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
			assert.deepEqual(Buffer.from(await response.arrayBuffer()), png512);
		});

		// ------------------------------------------------------------ with JavaScript
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await signIn(context, 'Alice');
		await page.goto(SETTINGS);
		await page.waitForLoadState('networkidle');

		await suite.step('the sidebar org block and the switcher show the uploaded logo', async () => {
			assert.equal(await logoSrc(page, '.sidebar__org'), firstSrc);
			assert.equal(await logoSrc(page, '.topbar summary[aria-label^="Ganti organisasi"]'), firstSrc);
			await page.screenshot({ path: `${SHOTS}/settings-logo-1440.png`, fullPage: true });
			await page.locator('.topbar summary[aria-label^="Ganti organisasi"]').click();
			assert.ok((await page.locator('.menu__panel img').count()) >= 1);
			await page.waitForTimeout(400);
			await page.screenshot({ path: `${SHOTS}/switcher-logo-1440.png` });
			await page.keyboard.press('Escape');
		});

		await suite.step('picking a non-square file previews it and warns without blocking', async () => {
			await page.setInputFiles('#logo-file', file('wide.png', 'image/png', pngWide));
			await page.locator('.logo__picked img').waitFor();
			await page.getByText(/300 × 150, nggak persegi/).waitFor();
			assert.equal(await page.getByRole('button', { name: 'Simpan logo' }).isEnabled(), true);
			await page.screenshot({ path: `${SHOTS}/settings-preview-warning-1440.png`, fullPage: true });
		});

		await suite.step('saving replaces the logo in place and the old file stops resolving', async () => {
			await page.getByRole('button', { name: 'Simpan logo' }).click();
			await page.getByText(/Logo tersimpan\..*nggak persegi/).waitFor();
			const next = await logoSrc(page, '.sidebar__org');
			assert.notEqual(next, firstSrc);
			assert.equal((await publicFetch(firstSrc)).status, 404, 'old object deleted');
			assert.equal((await publicFetch(next)).status, 200);
			firstSrc = next;
		});

		await suite.step('an SVG logo is accepted, served with a locked-down CSP, and replaces the PNG', async () => {
			await page.setInputFiles('#logo-file', file('logo.svg', 'image/svg+xml', svgLogo));
			await page.getByRole('button', { name: 'Simpan logo' }).click();
			await page.waitForFunction((old) => document.querySelector('.sidebar__org img')?.getAttribute('src') !== old, firstSrc);
			const src = await logoSrc(page, '.sidebar__org');
			assert.match(src, /\.svg$/);
			const response = await publicFetch(src);
			assert.equal(response.headers.get('content-type'), 'image/svg+xml');
			assert.equal(response.headers.get('content-security-policy'), "default-src 'none'; style-src 'unsafe-inline'");
			assert.equal((await publicFetch(firstSrc)).status, 404);
			firstSrc = src;
			await page.screenshot({ path: `${SHOTS}/settings-svg-1440.png`, fullPage: true });
		});

		await suite.step('a malicious SVG is rejected inline and nothing changes', async () => {
			await page.setInputFiles('#logo-file', file('evil.svg', 'image/svg+xml', evilSvg));
			await page.getByRole('button', { name: 'Simpan logo' }).click();
			await page.locator('.form-error').getByText(/mengandung a <script> element/).waitFor();
			assert.equal(await logoSrc(page, '.sidebar__org'), firstSrc);
			await page.screenshot({ path: `${SHOTS}/settings-rejected-1440.png`, fullPage: true });
		});

		await suite.step('a text file renamed .png and an oversize image are refused', async () => {
			await page.reload();
			await page.waitForLoadState('networkidle');
			await page.setInputFiles('#logo-file', file('fake.png', 'image/png', Buffer.from('this is not a png')));
			await page.getByRole('button', { name: 'Simpan logo' }).click();
			await page.locator('.form-error').getByText(/Upload gambar PNG, JPG, WEBP, atau SVG/).waitFor();
			await page.setInputFiles('#logo-file', file('huge.png', 'image/png', Buffer.concat([png(64, 64), Buffer.alloc(1024 * 1024 + 10)])));
			await page.getByRole('alert').filter({ hasText: /Logo maksimal 1 MB/ }).first().waitFor();
			assert.equal(await page.getByRole('button', { name: 'Simpan logo' }).isDisabled(), true, 'client check stops the oversize upload');
			assert.equal(await logoSrc(page, '.sidebar__org'), firstSrc);
		});

		await suite.step('Remove logo asks first, then falls back to the initials monogram', async () => {
			await page.reload();
			await page.waitForLoadState('networkidle');
			await page.getByRole('button', { name: 'Hapus logo' }).click();
			await page.getByRole('button', { name: 'Hapus', exact: true }).click();
			await page.getByText('Logo dihapus.').waitFor();
			assert.equal(await page.locator('.sidebar__org img').count(), 0);
			assert.match(await page.locator('.sidebar__org .org-avatar').innerText(), /^JS$/);
			assert.equal((await publicFetch(firstSrc)).status, 404, 'object deleted on remove');
			await page.screenshot({ path: `${SHOTS}/settings-no-logo-1440.png`, fullPage: true });
			await page.goto(`${ORG}/transactions`);
			await page.locator('.topbar summary[aria-label^="Ganti organisasi"]').click();
			await page.getByRole('link', { name: /Tambah logo buat/ }).waitFor();
			await page.waitForTimeout(400);
			await page.screenshot({ path: `${SHOTS}/switcher-initials-fallback-1440.png` });
			await page.keyboard.press('Escape');
		});

		await suite.step('the audit trail records each change', async () => {
			await page.goto(`${ORG}/settings`);
			const text = await page.locator('#audit').innerText();
			assert.match(text, /Organization logo changed/);
			assert.match(text, /Organization logo removed/);
		});

		// ------------------------------------------------------------------ phone
		await suite.step('at 390 px the settings page fits and the drawer shows the org block', async () => {
			await page.goto(SETTINGS);
			await page.setViewportSize({ width: 390, height: 1500 });
			await page.screenshot({ path: `${SHOTS}/settings-no-logo-390.png` });
			await page.setViewportSize({ width: 390, height: 844 });
			await page.setInputFiles('#logo-file', file('logo.png', 'image/png', png512));
			await page.getByRole('button', { name: 'Simpan logo' }).click();
			await page.getByText('Logo tersimpan.').waitFor();
			assert.equal(await overflow(page), true, 'no horizontal scroll');
			// Tall viewport instead of fullPage, so the sticky bars do not repeat in the capture.
			await page.setViewportSize({ width: 390, height: 1500 });
			await page.screenshot({ path: `${SHOTS}/settings-logo-390.png` });
			await page.setViewportSize({ width: 390, height: 844 });
			await page.getByRole('button', { name: 'Lainnya' }).click();
			assert.equal(await page.locator('.sidebar__org img').isVisible(), true);
			await page.waitForTimeout(400);
			await page.screenshot({ path: `${SHOTS}/drawer-logo-390.png` });
			await page.getByRole('button', { name: 'Tutup menu' }).click({ force: true }).catch(() => page.keyboard.press('Escape'));
		});

		// -------------------------------------------------------- who may change it
		const bobContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const bob = await signIn(bobContext, 'Bob');
		await suite.step('a member without ManageRoles gets 403 and sees no Organization tab', async () => {
			assert.equal((await bob.goto(SETTINGS)).status(), 403);
			await bob.goto(`${ORG}/settings`);
			assert.equal(await bob.locator('nav[aria-label="Bagian pengaturan"] a', { hasText: /^Organisasi$/ }).count(), 0);
			const response = await bob.request.post(`${SETTINGS}?/upload`, { multipart: { logo: file('x.png', 'image/png', png512), csrf_token: 'x' }, headers: { origin: ORIGIN } });
			assert.equal(response.status(), 403);
		});
		await suite.step('Bob still sees Jakarta\'s logo in his own shell (any member sees it)', async () => {
			await bob.goto(`${ORG}/transactions`);
			assert.ok(await logoSrc(bob, '.sidebar__org'));
		});
		await bobContext.close();
		await context.close();
	} finally {
		await browser.close();
	}
}));
