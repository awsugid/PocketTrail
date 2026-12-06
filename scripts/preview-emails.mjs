// Renders every transactional email with synthetic data (tests/fixtures/emails.ts)
// in id and en, writes HTML + plain text to test-results/email-previews/, and takes
// 390px-wide screenshots in three looks:
//   light       the email as designed;
//   gmail-dark  an approximation of Gmail's forced dark mode (Android/iOS): the
//               whole page color-inverted with hue kept (invert + hue-rotate),
//               images left alone, and the email's own dark CSS ignored;
//   dark        clients that honor prefers-color-scheme (Apple Mail, Outlook.com).
// Ends with test-results/email-previews/index.html, an overview of everything.
//
//   npm run preview:emails                # all
//   npm run preview:emails -- --no-shots  # HTML/text only (no browser)
//
// Not a test. Uses CHROME_PATH or /usr/bin/google-chrome, like the e2e suites.
import { build } from 'esbuild';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'test-results/email-previews');
const shots = !process.argv.includes('--no-shots');

// 1. Compile messages, then bundle the fixtures (TypeScript, #lib imports) for Node.
await import('./paraglide-compile.mjs');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const bundle = join(out, '.render.mjs');
await build({
	entryPoints: [join(root, 'tests/fixtures/emails.ts')],
	bundle: true, platform: 'node', format: 'esm', outfile: bundle, logLevel: 'error',
	external: ['cloudflare:*']
});
const { PREVIEW_EMAILS, PREVIEW_LOGO_URL } = await import(pathToFileURL(bundle).href);
rmSync(bundle);

// A stand-in organization logo (the real one is an uploaded image in R2).
const LOGO_FILE = 'preview-logo.svg';
writeFileSync(join(out, LOGO_FILE), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#232f3e"/><text x="32" y="30" font-family="Arial,Helvetica,sans-serif" font-size="17" font-weight="700" fill="#ffffff" text-anchor="middle">AWS</text><path d="M16 39c9 6 23 6 32 0" fill="none" stroke="#ff9900" stroke-width="4" stroke-linecap="round"/><text x="32" y="56" font-family="Arial,Helvetica,sans-serif" font-size="10" font-weight="700" fill="#ff9900" text-anchor="middle">UG ID</text></svg>`);

// 2. Render.
const LOCALES = ['id', 'en'];
const rendered = [];
for (const email of PREVIEW_EMAILS) {
	for (const locale of LOCALES) {
		const message = email.render(locale);
		const name = `${email.id}.${locale}`;
		writeFileSync(join(out, `${name}.html`), message.html.replaceAll(PREVIEW_LOGO_URL, LOGO_FILE));
		writeFileSync(join(out, `${name}.txt`), `Subject: ${message.subject}\n\n${message.body}`);
		rendered.push({ ...email, locale, name, subject: message.subject });
	}
}
console.log(`Rendered ${rendered.length} emails into ${out}`);

// 3. Screenshots.
const LOOKS = ['light', 'gmail-dark', 'dark'];
const GMAIL_DARK_CSS = `html{filter:invert(1) hue-rotate(180deg);background:#fff;} img{filter:invert(1) hue-rotate(180deg);}`;
if (shots) {
	const { chromium } = await import('playwright');
	const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
	try {
		for (const look of LOOKS) {
			const context = await browser.newContext({
				viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
				// Gmail ignores the email's dark CSS and inverts a light rendering.
				colorScheme: look === 'dark' ? 'dark' : 'light'
			});
			const page = await context.newPage();
			for (const item of rendered) {
				await page.goto(pathToFileURL(join(out, `${item.name}.html`)).href);
				if (look === 'gmail-dark') await page.addStyleTag({ content: GMAIL_DARK_CSS });
				await page.screenshot({ path: join(out, `${item.name}.${look}.png`), fullPage: true });
			}
			await context.close();
		}
	} finally {
		await browser.close();
	}
	console.log(`Screenshots: ${rendered.length * LOOKS.length} PNGs (390px; ${LOOKS.join(', ')})`);
}

// 4. Overview page.
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const sections = PREVIEW_EMAILS.map((email) => {
	const cells = rendered.filter((item) => item.id === email.id).map((item) => `
		<div class="variant">
			<p class="meta"><strong>${item.locale.toUpperCase()}</strong> · ${esc(item.subject)}</p>
			<p class="links"><a href="${item.name}.html">HTML</a> · <a href="${item.name}.txt">Plain text</a></p>
			${shots ? `<div class="shots">${LOOKS.map((look) => `<figure><a href="${item.name}.${look}.png"><img loading="lazy" src="${item.name}.${look}.png" alt="${esc(`${email.title} ${item.locale} ${look}`)}"></a><figcaption>${look}</figcaption></figure>`).join('')}</div>` : `<iframe src="${item.name}.html" title="${esc(item.name)}"></iframe>`}
		</div>`).join('');
	return `<section id="${email.id}"><h2>${esc(email.title)}</h2><div class="variants">${cells}</div></section>`;
}).join('\n');
writeFileSync(join(out, 'index.html'), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>PocketTrail email previews</title>
<style>
body{margin:0;padding:24px;font:14px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;background:#f4f4f5;color:#18181b}
h1{margin:0 0 4px;font-size:22px} .lede{margin:0 0 20px;color:#52525b;max-width:70ch}
nav{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 24px} nav a{padding:4px 10px;border-radius:999px;background:#fff;border:1px solid #e4e4e7;color:#18181b;text-decoration:none}
section{margin:0 0 40px} h2{font-size:17px;margin:0 0 12px}
.variants{display:flex;flex-wrap:wrap;gap:24px} .variant{background:#fff;border:1px solid #e4e4e7;border-radius:12px;padding:16px}
.meta{margin:0;max-width:640px} .links{margin:4px 0 12px}
.shots{display:flex;gap:12px;align-items:flex-start} figure{margin:0} figure img{display:block;width:200px;border:1px solid #e4e4e7;border-radius:8px}
figcaption{font-size:12px;color:#52525b;text-align:center;margin-top:4px} iframe{width:390px;height:900px;border:1px solid #e4e4e7;border-radius:8px}
</style></head><body>
<h1>PocketTrail email previews</h1>
<p class="lede">Every transactional email in Bahasa Indonesia and English, rendered from synthetic data at 390px. <em>gmail-dark</em> approximates Gmail's forced dark mode (colors inverted, hue kept, images untouched); <em>dark</em> is how clients that honor <code>prefers-color-scheme</code> show it. Regenerate with <code>npm run preview:emails</code>.</p>
<nav>${PREVIEW_EMAILS.map((email) => `<a href="#${email.id}">${esc(email.id)}</a>`).join('')}</nav>
${sections}
</body></html>
`);
console.log(`Overview: ${join(out, 'index.html')}`);
