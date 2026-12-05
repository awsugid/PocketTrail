#!/usr/bin/env node
// Regenerates the committed brand assets in static/ from the mark geometry in
// src/lib/brand/mark.ts. Run after changing the mark:
//
//   npm run brand:assets
//
// Writes favicon.svg, favicon.ico (16 + 32), favicon-32.png,
// apple-touch-icon.png (180), icon-192.png, icon-512.png,
// icon-maskable-512.png and og-image.png (1200×630). Rasterises with the
// system Chrome through Playwright (CHROME_PATH overrides the path).

import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { BRAND, MARK_BOWL, MARK_DOTS, MARK_SLOT, MARK_STROKE, markSvg } from '../src/lib/brand/mark.ts';

const out = new URL('../static/', import.meta.url).pathname;

/** Full-bleed app icon: ink background, glyph scaled about the centre. */
function appIconSvg(scale) {
	const glyph = `<g fill="none" stroke="${BRAND.paper}" stroke-width="${MARK_STROKE}" stroke-linecap="round" stroke-linejoin="round"><path d="${MARK_BOWL}"/><path d="${MARK_SLOT}"/></g>` +
		MARK_DOTS.map((d) => `<circle cx="${d.cx}" cy="${d.cy}" r="${d.r}" fill="${d.amber ? BRAND.trailOnInk : BRAND.paper}"/>`).join('');
	// The glyph's optical centre sits at about (17, 17.5) on the 32 grid.
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="${BRAND.ink}"/><g transform="translate(16 16) scale(${scale}) translate(-17 -17.5)">${glyph}</g></svg>`;
}

const ogHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box}body{margin:0;width:1200px;height:630px;display:flex;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;background:${BRAND.paper};color:#18181b}
.ink{width:480px;background:${BRAND.ink};color:${BRAND.paper};padding:64px;display:flex;flex-direction:column;justify-content:space-between;position:relative}
.lock{display:flex;align-items:center;gap:18px;font-size:40px;font-weight:700;letter-spacing:-0.025em}
.trail{position:absolute;left:96px;top:150px;display:flex;flex-direction:column;gap:14px}
.trail i{width:5px;height:5px;border-radius:50%;background:#6b6b73;display:block}.trail i:last-child{width:12px;height:12px;margin-left:-3.5px;background:${BRAND.trailOnInk}}
.ink p{margin:0;font-size:22px;line-height:1.5;color:#bdbdc5}
.paper{flex:1;padding:72px;display:flex;flex-direction:column;justify-content:center;gap:28px}
h1{margin:0;font-size:68px;line-height:1.08;letter-spacing:-0.035em;font-weight:700}
.points{display:flex;flex-direction:column;gap:14px;font-size:24px;color:#3f3f46}
.points span{display:flex;align-items:center;gap:14px}.points span::before{content:'';width:10px;height:10px;border-radius:50%;background:${BRAND.trail}}
</style></head><body>
<div class="ink"><div class="lock">${markSvg({ tone: 'paper' }).replace('<svg ', '<svg width="72" height="72" ')}PocketTrail</div>
<div class="trail">${'<i></i>'.repeat(11)}</div>
<p>Every rupiah leaves a trail.</p></div>
<div class="paper"><h1>Community finances, explained.</h1>
<div class="points"><span>Bank-backed ledger</span><span>Receipts on every expense</span><span>Independent approval</span></div></div>
</body></html>`;

/** ICO container holding PNG images (supported by every current browser). */
function ico(images) {
	const header = Buffer.alloc(6);
	header.writeUInt16LE(0, 0);
	header.writeUInt16LE(1, 2);
	header.writeUInt16LE(images.length, 4);
	let offset = 6 + 16 * images.length;
	const entries = images.map(({ size, png }) => {
		const entry = Buffer.alloc(16);
		entry.writeUInt8(size >= 256 ? 0 : size, 0);
		entry.writeUInt8(size >= 256 ? 0 : size, 1);
		entry.writeUInt16LE(1, 4);
		entry.writeUInt16LE(32, 6);
		entry.writeUInt32LE(png.length, 8);
		entry.writeUInt32LE(offset, 12);
		offset += png.length;
		return entry;
	});
	return Buffer.concat([header, ...entries, ...images.map((i) => i.png)]);
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
try {
	const page = await browser.newPage();
	async function png(svg, size) {
		await page.setViewportSize({ width: size, height: size });
		await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" style="display:block" `)}</body></html>`);
		return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
	}

	writeFileSync(`${out}favicon.svg`, `${markSvg()}\n`);
	const ico16 = await png(markSvg({ small: true }), 16);
	const ico32 = await png(markSvg(), 32);
	writeFileSync(`${out}favicon.ico`, ico([{ size: 16, png: ico16 }, { size: 32, png: ico32 }]));
	writeFileSync(`${out}favicon-32.png`, ico32);
	writeFileSync(`${out}apple-touch-icon.png`, await png(appIconSvg(0.9), 180));
	writeFileSync(`${out}icon-192.png`, await png(markSvg(), 192));
	writeFileSync(`${out}icon-512.png`, await png(markSvg(), 512));
	writeFileSync(`${out}icon-maskable-512.png`, await png(appIconSvg(0.72), 512));

	await page.setViewportSize({ width: 1200, height: 630 });
	await page.setContent(ogHtml);
	writeFileSync(`${out}og-image.png`, await page.screenshot({ clip: { x: 0, y: 0, width: 1200, height: 630 } }));
} finally {
	await browser.close();
}
process.stdout.write('Brand assets written to static/.\n');
