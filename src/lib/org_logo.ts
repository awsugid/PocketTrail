// Organization logo rules shared by the server (validation, storage) and the
// settings page (accept list, size copy). Pure: no I/O, no framework imports.
//
// The logo is untrusted user content that is later embedded in other pages and
// in emails, so validation is deliberately strict: the file's own bytes decide
// its type (never the file name or the browser-supplied content type), and an
// SVG is rejected, not sanitized, when it could run script or fetch anything.

export const LOGO_MAX_BYTES = 1024 * 1024;
/** Longest accepted side in pixels; bounds the decoded size of a 1 MB file. */
export const LOGO_MAX_SIDE_PX = 4096;
/** Below this the logo looks soft at its largest (settings preview) size. */
export const LOGO_RECOMMENDED_SIDE_PX = 256;

export type LogoExt = 'png' | 'jpg' | 'webp' | 'svg';
export type LogoContentType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/svg+xml';

export const LOGO_TYPES: Record<LogoExt, LogoContentType> = {
	png: 'image/png',
	jpg: 'image/jpeg',
	webp: 'image/webp',
	svg: 'image/svg+xml'
};

/** Value for `<input accept>`; the server still validates the bytes. */
export const LOGO_ACCEPT = '.png,.jpg,.jpeg,.webp,.svg,image/png,image/jpeg,image/webp,image/svg+xml';

export const LOGO_FORMATS_LABEL = 'PNG, JPG, WEBP or SVG';

export interface LogoInspection {
	ext: LogoExt;
	contentType: LogoContentType;
	/** Pixel (or SVG user-unit) size when readable; used only for the square warning. */
	width: number | null;
	height: number | null;
}

export type LogoCheck =
	| { ok: true; logo: LogoInspection; warnings: string[] }
	| { ok: false; message: string };

const fail = (message: string): LogoCheck => ({ ok: false, message });

const u16be = (b: Uint8Array, i: number) => ((b[i] ?? 0) << 8) | (b[i + 1] ?? 0);
const u16le = (b: Uint8Array, i: number) => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8);
const u24le = (b: Uint8Array, i: number) => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8) | ((b[i + 2] ?? 0) << 16);
const u32be = (b: Uint8Array, i: number) => ((b[i] ?? 0) * 0x1000000) + (((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0));
const ascii = (b: Uint8Array, start: number, end: number) => String.fromCharCode(...b.subarray(start, end));

type Size = { width: number; height: number } | null;

function pngSize(b: Uint8Array): Size {
	return b.length >= 24 && ascii(b, 12, 16) === 'IHDR' ? { width: u32be(b, 16), height: u32be(b, 20) } : null;
}

function jpegSize(b: Uint8Array): Size {
	let i = 2;
	while (i + 9 < b.length) {
		if (b[i] !== 0xff) return null;
		const marker = b[i + 1] ?? 0;
		if (marker === 0xff) { i += 1; continue; }
		if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { i += 2; continue; }
		const length = u16be(b, i + 2);
		// SOF0–SOF15 except DHT (c4), JPG (c8) and DAC (cc) carry the frame size.
		if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
			return { height: u16be(b, i + 5), width: u16be(b, i + 7) };
		}
		if (length < 2) return null;
		i += 2 + length;
	}
	return null;
}

function webpSize(b: Uint8Array): Size {
	const chunk = ascii(b, 12, 16);
	if (chunk === 'VP8X' && b.length >= 30) return { width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
	if (chunk === 'VP8 ' && b.length >= 30) return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
	if (chunk === 'VP8L' && b.length >= 25) {
		const bits = (b[21] ?? 0) | ((b[22] ?? 0) << 8) | ((b[23] ?? 0) << 16) | ((b[24] ?? 0) * 0x1000000);
		return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
	}
	return null;
}

/** Raster formats by magic bytes; `null` for anything else (SVG is text and is
 * recognised separately). */
export function sniffRaster(bytes: Uint8Array): { ext: Exclude<LogoExt, 'svg'>; size: Size } | null {
	const startsWith = (...signature: number[]) => signature.every((value, index) => bytes[index] === value);
	if (bytes.length >= 24 && startsWith(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { ext: 'png', size: pngSize(bytes) };
	if (bytes.length >= 12 && startsWith(0xff, 0xd8, 0xff)) return { ext: 'jpg', size: jpegSize(bytes) };
	if (bytes.length >= 16 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return { ext: 'webp', size: webpSize(bytes) };
	return null;
}

// ------------------------------------------------------------------- SVG

/** Elements that can run code, load something, or animate an attribute into
 * either. Matched on the local name, any namespace prefix, any case. */
const FORBIDDEN_ELEMENTS = new Set([
	'script', 'foreignobject', 'iframe', 'frame', 'frameset', 'embed', 'object', 'applet',
	'animate', 'animatemotion', 'animatetransform', 'set', 'handler', 'listener',
	'audio', 'video', 'canvas', 'link', 'meta', 'html', 'body', 'head', 'base', 'form',
	'input', 'button', 'textarea', 'select', 'a'
]);

const RASTER_DATA_URL = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=\s]*$/i;
const LOCAL_FRAGMENT = /^#[\w.:-]+$/;

function decodeEntities(value: string): string {
	return value
		.replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) => String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)))
		.replace(/&#(\d+);?/g, (_, dec: string) => String.fromCodePoint(Math.min(parseInt(dec, 10), 0x10ffff)))
		.replace(/&(?:colon|newline|tab);/gi, ':');
}

/** Reasons a stylesheet or style attribute may load or run something. */
function unsafeCss(css: string): string | null {
	const text = decodeEntities(css).replace(/\\[0-9a-f]{1,6}\s?|\\./gi, '').replace(/\/\*[\s\S]*?\*\//g, '').toLowerCase();
	if (text.includes('@import')) return 'a stylesheet @import';
	if (/expression\s*\(|behavior\s*:|-moz-binding|javascript:|vbscript:/.test(text)) return 'script in a style';
	for (const match of text.matchAll(/url\s*\(\s*(["']?)\s*([^)]*)/g)) {
		if (!(match[2] ?? '').startsWith('#')) return 'an external reference in a style';
	}
	return null;
}

export interface SvgCheck {
	reason: string | null;
	width: number | null;
	height: number | null;
}

const localName = (qualified: string) => qualified.slice(qualified.lastIndexOf(':') + 1).toLowerCase();

function numeric(value: string | undefined): number | null {
	const match = /^\s*([0-9]*\.?[0-9]+)\s*(px)?\s*$/i.exec(value ?? '');
	return match ? Number(match[1]) : null;
}

/** Strict, dependency-free SVG gate: a single forward scan that rejects at the
 * first thing it does not positively understand. Returns the reason, or null
 * when the document is acceptable. */
export function checkSvg(text: string): SvgCheck {
	const bad = (reason: string): SvgCheck => ({ reason, width: null, height: null });
	let i = 0;
	let rootSeen = false;
	let sizeTaken = false;
	let width: number | null = null;
	let height: number | null = null;
	const n = text.length;
	if (text.charCodeAt(0) === 0xfeff) i = 1;

	while (i < n) {
		const lt = text.indexOf('<', i);
		if (lt < 0) break;
		if (text.startsWith('<!--', lt)) {
			const end = text.indexOf('-->', lt + 4);
			if (end < 0) return bad('an unterminated comment');
			i = end + 3;
			continue;
		}
		if (text.startsWith('<![CDATA[', lt)) {
			const end = text.indexOf(']]>', lt + 9);
			if (end < 0) return bad('an unterminated CDATA section');
			i = end + 3;
			continue;
		}
		if (text.startsWith('<?', lt)) {
			const end = text.indexOf('?>', lt + 2);
			if (end < 0) return bad('an unterminated processing instruction');
			if (!/^<\?xml[\s?]/i.test(text.slice(lt, end + 2))) return bad('a processing instruction (only the XML declaration is allowed)');
			i = end + 2;
			continue;
		}
		if (text.startsWith('<!', lt)) {
			if (!/^<!doctype\s/i.test(text.slice(lt, lt + 10))) return bad('a markup declaration');
			const end = text.indexOf('>', lt + 2);
			const declaration = end < 0 ? '' : text.slice(lt, end + 1);
			if (end < 0 || declaration.includes('[') || /<!entity/i.test(text.slice(lt, end + 1))) return bad('a DOCTYPE with entities');
			i = end + 1;
			continue;
		}
		// An element tag.
		let j = lt + 1;
		const closing = text[j] === '/';
		if (closing) j += 1;
		const nameStart = j;
		while (j < n && !/[\s/>]/.test(text[j] ?? '')) j += 1;
		const qualified = text.slice(nameStart, j);
		if (!/^[A-Za-z_][\w.:-]*$/.test(qualified)) return bad('malformed markup');
		const name = localName(qualified);
		if (FORBIDDEN_ELEMENTS.has(name)) return bad(`a <${name}> element`);
		if (closing) {
			while (j < n && /\s/.test(text[j] ?? '')) j += 1;
			if (text[j] !== '>') return bad('malformed markup');
			i = j + 1;
			continue;
		}
		if (!rootSeen) {
			if (name !== 'svg') return bad('a root element that is not <svg>');
			rootSeen = true;
		}
		const attributes = new Map<string, string>();
		let selfClosing = false;
		for (;;) {
			while (j < n && /\s/.test(text[j] ?? '')) j += 1;
			if (j >= n) return bad('an unterminated tag');
			if (text[j] === '>') { j += 1; break; }
			if (text[j] === '/' && text[j + 1] === '>') { selfClosing = true; j += 2; break; }
			const attributeStart = j;
			while (j < n && !/[\s=/>]/.test(text[j] ?? '')) j += 1;
			const attribute = text.slice(attributeStart, j);
			if (!/^[A-Za-z_][\w.:-]*$/.test(attribute)) return bad('malformed markup');
			while (j < n && /\s/.test(text[j] ?? '')) j += 1;
			if (text[j] !== '=') return bad('an attribute without a quoted value');
			j += 1;
			while (j < n && /\s/.test(text[j] ?? '')) j += 1;
			const quote = text[j];
			if (quote !== '"' && quote !== "'") return bad('an unquoted attribute value');
			const close = text.indexOf(quote, j + 1);
			if (close < 0) return bad('an unterminated attribute value');
			const value = text.slice(j + 1, close);
			if (value.includes('<')) return bad('malformed markup');
			j = close + 1;
			const lower = attribute.toLowerCase();
			const attributeName = localName(attribute);
			if (attributeName.startsWith('on')) return bad('an event handler attribute');
			if (attributeName === 'href' || attributeName === 'src') {
				const target = value.trim();
				if (!LOCAL_FRAGMENT.test(target) && !RASTER_DATA_URL.test(target)) return bad('an external reference');
			} else if (attributeName === 'style') {
				const unsafe = unsafeCss(value);
				if (unsafe) return bad(unsafe);
			} else if (/(?:javascript|vbscript):|data:(?!image\/(?:png|jpeg|webp|gif);)/i.test(decodeEntities(value).replace(/[\u0000-\u0020]/g, ''))) {
				return bad('a script or data URL');
			} else if (/url\s*\(/i.test(decodeEntities(value))) {
				const unsafe = unsafeCss(value);
				if (unsafe) return bad(unsafe);
			}
			if (!attributes.has(lower)) attributes.set(lower, value);
		}
		if (name === 'svg' && !sizeTaken) {
			sizeTaken = true;
			const box = (attributes.get('viewbox') ?? '').trim().split(/[\s,]+/).map(Number);
			if (box.length === 4 && box.every(Number.isFinite) && (box[2] ?? 0) > 0 && (box[3] ?? 0) > 0) {
				width = box[2] ?? null;
				height = box[3] ?? null;
			} else {
				width = numeric(attributes.get('width'));
				height = numeric(attributes.get('height'));
			}
		}
		if (name === 'style' && !selfClosing) {
			const end = text.search(/<\/(?:[\w.-]+:)?style\s*>/i);
			if (end < 0) return bad('an unterminated <style>');
			const unsafe = unsafeCss(text.slice(j, end).replace(/<!\[CDATA\[|\]\]>/g, ''));
			if (unsafe) return bad(unsafe);
		}
		i = j;
	}
	if (!rootSeen) return bad('no <svg> element');
	return { reason: null, width, height };
}

/** Validate an uploaded logo from its bytes alone. */
export function inspectLogo(bytes: Uint8Array): LogoCheck {
	if (bytes.length === 0) return fail('That file is empty.');
	if (bytes.length > LOGO_MAX_BYTES) return fail('The logo must be 1 MB or smaller.');
	const warnings: string[] = [];
	let logo: LogoInspection;

	const raster = sniffRaster(bytes);
	if (raster) {
		logo = { ext: raster.ext, contentType: LOGO_TYPES[raster.ext], width: raster.size?.width ?? null, height: raster.size?.height ?? null };
		if (raster.size && (raster.size.width < 1 || raster.size.height < 1)) return fail('That image has no readable size.');
	} else {
		let text: string;
		try {
			text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
		} catch {
			return fail(`Upload a ${LOGO_FORMATS_LABEL} image.`);
		}
		if (!/^﻿?\s*(?:<\?xml[\s\S]*?\?>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!doctype[\s\S]*?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(text)) {
			return fail(`Upload a ${LOGO_FORMATS_LABEL} image.`);
		}
		const svg = checkSvg(text);
		if (svg.reason) return fail(`This SVG can't be used because it contains ${svg.reason}. Export a plain SVG without scripts or external links.`);
		logo = { ext: 'svg', contentType: LOGO_TYPES.svg, width: svg.width, height: svg.height };
	}

	if (logo.width !== null && logo.height !== null) {
		if (Math.max(logo.width, logo.height) > LOGO_MAX_SIDE_PX && logo.ext !== 'svg') return fail(`The logo is too large in pixels; keep each side under ${LOGO_MAX_SIDE_PX} px.`);
		if (logo.width !== logo.height) warnings.push(`It is ${Math.round(logo.width)} × ${Math.round(logo.height)}, not square, so it is shown with empty margins. A square logo looks best.`);
		else if (logo.ext !== 'svg' && logo.width < LOGO_RECOMMENDED_SIDE_PX) warnings.push(`It is only ${logo.width} px wide; at least ${LOGO_RECOMMENDED_SIDE_PX} × ${LOGO_RECOMMENDED_SIDE_PX} px looks sharper.`);
	}
	return { ok: true, logo, warnings };
}

// ------------------------------------------------------------------ keys

/** Stored object key and public path share one shape so the URL can be built
 * from the key alone. */
export const LOGO_KEY_PATTERN = /^org-logos\/([1-9]\d{0,17})\/([0-9a-f]{64})\.(png|jpg|webp|svg)$/;
export const logoKey = (orgId: number, hash: string, ext: LogoExt) => `org-logos/${orgId}/${hash}.${ext}`;

/** Relative public URL for a stored key, or null for a missing/foreign key. */
export function logoPathOfKey(key: string | null | undefined): string | null {
	return key && LOGO_KEY_PATTERN.test(key) ? `/${key.replace('org-logos/', 'org-logo/')}` : null;
}
