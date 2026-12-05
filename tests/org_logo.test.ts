// Organization logo: byte-level validation (including hostile SVG), the
// upload/replace/remove service against the real migrations, the public
// serving route, and the single initials rule.
import { describe, expect, it } from 'vitest';
import { isHttpError } from '@sveltejs/kit';
import { testDatabase } from './helpers/sqlite';
import { inspectLogo, LOGO_MAX_BYTES, logoPathOfKey } from '../src/lib/org_logo';
import { cleanFilename, orgLogoUrl, removeOrgLogo, uploadOrgLogo, type LogoCtx } from '../src/lib/server/org_logo';
import { actionLabel, targetLabel, normalizeTarget } from '../src/lib/server/audit_rules';
import { GET } from '../src/routes/org-logo/[orgId]/[file]/+server';
import { initials } from '../src/lib/components/list/helpers';
import type { R2Bucket } from '../src/lib/d1';

// ------------------------------------------------------------------ fixtures

const bytes = (...values: number[]) => new Uint8Array(values) as Uint8Array<ArrayBuffer>;
const text = (value: string) => new TextEncoder().encode(value);
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

function png(width = 512, height = 512): Uint8Array {
	return bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...be32(width), ...be32(height), 8, 6, 0, 0, 0, 0, 0, 0, 0);
}
function jpeg(width = 300, height = 300): Uint8Array {
	return bytes(0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0);
}
function webp(width = 400, height = 400): Uint8Array {
	const w = width - 1, h = height - 1;
	return bytes(...text('RIFF'), 0x20, 0, 0, 0, ...text('WEBP'), ...text('VP8X'), 10, 0, 0, 0, 0, 0, 0, 0, w & 255, (w >> 8) & 255, (w >> 16) & 255, h & 255, (h >> 8) & 255, (h >> 16) & 255);
}
const svg = (body = '<circle cx="5" cy="5" r="4" fill="#1e5"/>', attrs = 'viewBox="0 0 10 10"') => text(`<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`);

const reason = (input: Uint8Array) => {
	const result = inspectLogo(input);
	return result.ok ? null : result.message;
};

// -------------------------------------------------------------- validation

describe('inspectLogo: accepted formats are decided by bytes', () => {
	it.each([
		['PNG', png(), 'png', 'image/png'],
		['JPEG', jpeg(), 'jpg', 'image/jpeg'],
		['WEBP', webp(), 'webp', 'image/webp'],
		['SVG', svg(), 'svg', 'image/svg+xml']
	] as const)('accepts %s', (_name, input, ext, contentType) => {
		const result = inspectLogo(input);
		expect(result.ok && result.logo.ext).toBe(ext);
		expect(result.ok && result.logo.contentType).toBe(contentType);
	});

	it('reads sizes and warns, without blocking, when the logo is not square or small', () => {
		const wide = inspectLogo(png(600, 300));
		expect(wide.ok && [wide.logo.width, wide.logo.height]).toEqual([600, 300]);
		expect(wide.ok && wide.warnings.join(' ')).toMatch(/not square/);
		const small = inspectLogo(png(128, 128));
		expect(small.ok && small.warnings.join(' ')).toMatch(/at least 256/);
		const fine = inspectLogo(png(512, 512));
		expect(fine.ok && fine.warnings).toEqual([]);
		expect(inspectLogo(webp(640, 320)).ok && (inspectLogo(webp(640, 320)) as any).warnings.join(' ')).toMatch(/not square/);
		const sized = inspectLogo(svg('<rect width="2" height="1"/>', 'viewBox="0 0 200 100"'));
		expect(sized.ok && [sized.logo.width, sized.logo.height]).toEqual([200, 100]);
	});

	it('rejects empty, oversize and absurdly large images', () => {
		expect(reason(new Uint8Array())).toMatch(/empty/);
		const big = new Uint8Array(LOGO_MAX_BYTES + 1);
		big.set(png());
		expect(reason(big)).toMatch(/1 MB or smaller/);
		expect(reason(png(9000, 9000))).toMatch(/too large in pixels/);
	});

	it('rejects the wrong bytes whatever the file is called', () => {
		expect(reason(text('MZ\u0090\u0000 this is an executable'))).toMatch(/Upload a PNG, JPG, WEBP or SVG/);
		expect(reason(text('GIF89a\u0001\u0000\u0001\u0000'))).toMatch(/Upload a/);
		expect(reason(text('%PDF-1.7\n'))).toMatch(/Upload a/);
		expect(reason(text('<html><body>not an svg</body></html>'))).toMatch(/Upload a/);
		expect(reason(bytes(0xff, 0xfe, 0xfd, 0x80, 0x81))).toMatch(/Upload a/);
		// a truncated PNG signature is not a PNG
		expect(reason(png().slice(0, 12))).toMatch(/Upload a/);
	});
});

describe('inspectLogo: hostile SVG is rejected, never sanitized', () => {
	const hostile: Array<[string, Uint8Array]> = [
		['script element', svg('<script>alert(1)</script>')],
		['uppercase script', svg('<SCRIPT>alert(1)</SCRIPT>')],
		['namespaced script', svg('<svg:script xmlns:svg="http://www.w3.org/2000/svg">x</svg:script>')],
		['script hidden in CDATA', svg('<![CDATA[<script>x</script>]]><style>a{}</style><script>')],
		['foreignObject', svg('<foreignObject width="10" height="10"><div xmlns="http://www.w3.org/1999/xhtml">hi</div></foreignObject>')],
		['onload handler on the root', svg('', 'viewBox="0 0 10 10" onload="alert(1)"')],
		['onclick on a shape', svg('<rect width="1" height="1" onclick="alert(1)"/>')],
		['mixed-case handler', svg('<rect width="1" height="1" OnMouseOver = "x()"/>')],
		['javascript: href', svg('<a href="javascript:alert(1)"><rect width="1" height="1"/></a>')],
		['javascript: href via use', svg('<use xlink:href="javascript:alert(1)"/>')],
		['entity-encoded javascript: href', svg('<use href="&#106;avascript:alert(1)"/>')],
		['external image', svg('<image href="https://evil.example/pixel.png" width="1" height="1"/>')],
		['protocol-relative image', svg('<image href="//evil.example/p.png"/>')],
		['external use', svg('<use href="https://evil.example/a.svg#x"/>')],
		['relative file href', svg('<use href="other.svg#x"/>')],
		['data: svg href', svg('<image href="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="/>')],
		['data: html href', svg('<use href="data:text/html;base64,PHNjcmlwdD4="/>')],
		['style @import', svg('<style>@import url(https://evil.example/x.css);</style>')],
		['style external url', svg('<style>rect{fill:url(https://evil.example/x)}</style>')],
		['style attribute external url', svg('<rect style="fill:url(//evil.example/x)" width="1" height="1"/>')],
		['style expression', svg('<rect style="width:expression(alert(1))"/>')],
		['animate (can set an href)', svg('<a><animate attributeName="href" values="javascript:alert(1)"/></a>')],
		['set element', svg('<set attributeName="onload" to="alert(1)"/>')],
		['iframe', svg('<iframe src="https://evil.example"/>')],
		['internal DTD entities', text('<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x "&#60;script&#62;">]><svg xmlns="http://www.w3.org/2000/svg">&x;</svg>')],
		['xml-stylesheet instruction', text('<?xml-stylesheet href="https://evil.example/a.css"?><svg xmlns="http://www.w3.org/2000/svg"/>')],
		['unquoted attribute value', text('<svg xmlns="http://www.w3.org/2000/svg" width=10 height="10"/>')],
		['not an svg root', text('<?xml version="1.0"?><div><svg xmlns="http://www.w3.org/2000/svg"/></div>')],
		['unterminated tag', text('<svg xmlns="http://www.w3.org/2000/svg" ')]
	];
	it.each(hostile)('rejects %s', (_name, input) => {
		const message = reason(input);
		expect(message, 'must be rejected').not.toBeNull();
	});

	it('explains what is wrong with the SVG', () => {
		expect(reason(svg('<script>1</script>'))).toMatch(/contains a <script> element/);
		expect(reason(svg('<rect onclick="x"/>'))).toMatch(/event handler/);
		expect(reason(svg('<image href="https://evil.example/p.png"/>'))).toMatch(/external reference/);
	});

	it('accepts ordinary exported logos: gradients, local references, plain DOCTYPE, tools’ namespaces, embedded raster', () => {
		const gradient = svg('<defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient><clipPath id="c"><rect width="9" height="9"/></clipPath></defs><rect width="10" height="10" fill="url(#g)" clip-path="url(#c)"/><use href="#c"/>');
		expect(reason(gradient)).toBeNull();
		expect(reason(svg('<style>.a{fill:#0a0;stroke:url(#g)}</style><rect class="a" width="1" height="1" style="fill:url(#g)"/>'))).toBeNull();
		expect(reason(text('<?xml version="1.0" encoding="UTF-8"?>\n<!-- Generator -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>'))).toBeNull();
		expect(reason(text('<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" viewBox="0 0 1 1"><sodipodi:namedview inkscape:zoom="2"/><metadata><title>Logo</title></metadata><g inkscape:label="x"><path d="M0 0h1v1z"/></g></svg>'))).toBeNull();
		expect(reason(svg('<image width="1" height="1" href="data:image/png;base64,iVBORw0KGgo="/>'))).toBeNull();
		expect(reason(new Uint8Array([0xef, 0xbb, 0xbf, ...svg()]))).toBeNull();
	});
});

describe('keys, URLs and file names', () => {
	const hash = 'a'.repeat(64);
	it('maps a stored key to its public path and rejects anything else', () => {
		expect(logoPathOfKey(`org-logos/12/${hash}.svg`)).toBe(`/org-logo/12/${hash}.svg`);
		for (const key of [null, undefined, '', `org-logos/12/${hash}.gif`, `org-logos/12/${hash.slice(1)}.png`, `org-logos/0/${hash}.png`, `org-logos/../x/${hash}.png`, `documents/12/${hash}.png`]) {
			expect(logoPathOfKey(key as string | null)).toBeNull();
		}
	});
	it('orgLogoUrl is relative, absolute with an origin, or null', () => {
		const org = { logo_key: `org-logos/3/${hash}.png` };
		expect(orgLogoUrl(org)).toBe(`/org-logo/3/${hash}.png`);
		expect(orgLogoUrl(org, 'https://pocket.example')).toBe(`https://pocket.example/org-logo/3/${hash}.png`);
		expect(orgLogoUrl(org, 'https://pocket.example/')).toBe(`https://pocket.example/org-logo/3/${hash}.png`);
		expect(orgLogoUrl({ logo_key: null }, 'https://pocket.example')).toBeNull();
		expect(orgLogoUrl({})).toBeNull();
	});
	it('stores only a safe base name', () => {
		expect(cleanFilename('C:\\fakepath\\logo.png')).toBe('logo.png');
		expect(cleanFilename('../../etc/passwd')).toBe('passwd');
		expect(cleanFilename('a\u0000b\nc.png')).toBe('abc.png');
		expect(cleanFilename('')).toBe('logo');
		expect(cleanFilename('x'.repeat(300))).toHaveLength(120);
	});
	it('audit vocabulary knows the logo routes and actions', () => {
		expect(normalizeTarget('/org/demo/settings/organization')).toBe('/org/:org/settings/organization');
		expect(targetLabel('/org/:org/settings/organization')).toBe('Organization logo');
		expect(actionLabel('org.logo_changed')).toBe('Organization logo changed');
		expect(actionLabel('org.logo_removed')).toBe('Organization logo removed');
	});
});

// ----------------------------------------------------------------- service

class FakeBucket implements R2Bucket {
	objects = new Map<string, Uint8Array>();
	puts: string[] = [];
	deletes: string[] = [];
	failDelete = false;
	async put(key: string, value: ArrayBuffer | Uint8Array | string) {
		this.puts.push(key);
		this.objects.set(key, typeof value === 'string' ? text(value) : new Uint8Array(value as ArrayBuffer));
	}
	async get(key: string) {
		const value = this.objects.get(key);
		return value ? { arrayBuffer: async () => value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer } : null;
	}
	async delete(key: string) {
		if (this.failDelete) throw new Error('R2 unavailable');
		this.deletes.push(key);
		this.objects.delete(key);
	}
}

function world(permissions: string[] = ['ManageRoles']) {
	const { db } = testDatabase();
	const run = (sql: string) => db.prepare(sql).run();
	run("INSERT INTO users(id,email,name,created_at) VALUES('u1','one@example.test','One',0)");
	run("INSERT INTO organizations(id,slug,name,created_at) VALUES(1,'demo','Demo',0),(2,'other','Other',0)");
	const bucket = new FakeBucket();
	const ctx = async (can = permissions): Promise<LogoCtx> => {
		const org = await db.prepare('SELECT * FROM organizations WHERE id=1').first<LogoCtx['org']>();
		return { db, user: { id: 'u1' }, org: org!, can: (permission) => can.includes(permission) };
	};
	const formOf = (file: Uint8Array | string | null, name = 'logo.png') => {
		const form = new FormData();
		if (file !== null) form.set('logo', new File([typeof file === 'string' ? text(file) : file as BlobPart], name));
		return form;
	};
	const row = () => db.prepare('SELECT * FROM organizations WHERE id=1').first<Record<string, unknown>>();
	const audit = async () => (await db.prepare("SELECT action,target,outcome,org_id,actor_id FROM audit_events WHERE action LIKE 'org.logo%' ORDER BY id").all<Record<string, unknown>>()).results;
	return { db, bucket, ctx, formOf, row, audit };
}

const status = async (promise: Promise<unknown>) => {
	const thrown = await promise.then(() => null, (cause: unknown) => cause);
	return isHttpError(thrown) ? thrown.status : null;
};

async function sha(input: Uint8Array) {
	return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(input)))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

describe('uploadOrgLogo', () => {
	it('stores the object under org-logos/<org>/<sha256>.<ext>, records metadata and audits it', async () => {
		const { bucket, ctx, formOf, row, audit } = world();
		const file = png(512, 512);
		const result = await uploadOrgLogo(await ctx(), bucket, formOf(file, 'C:\\Users\\me\\AWSUG logo.png'));
		const key = `org-logos/1/${await sha(file)}.png`;
		expect(result.warnings).toEqual([]);
		expect([...bucket.objects.keys()]).toEqual([key]);
		expect(bucket.objects.get(key)).toEqual(file);
		const stored = await row();
		expect(stored).toMatchObject({ logo_key: key, logo_content_type: 'image/png', logo_filename: 'AWSUG logo.png', logo_size_bytes: file.length, logo_width: 512, logo_height: 512, logo_updated_by: 'u1' });
		expect(Number(stored!.logo_updated_at)).toBeGreaterThan(0);
		expect(await audit()).toEqual([{ action: 'org.logo_changed', target: 'organization:demo', outcome: 'committed', org_id: 1, actor_id: 'u1' }]);
		expect(orgLogoUrl(stored as { logo_key: string })).toBe(`/org-logo/1/${await sha(file)}.png`);
	});

	it('denies members without the organization-admin permission before touching storage', async () => {
		const { bucket, ctx, formOf, row, audit } = world();
		for (const can of [[], ['ManageMembers', 'ViewTransactions', 'ImportStatements']]) {
			expect(await status(uploadOrgLogo(await ctx(can), bucket, formOf(png())))).toBe(403);
			expect(await status(removeOrgLogo(await ctx(can), bucket))).toBe(403);
		}
		expect(bucket.puts).toEqual([]);
		expect((await row())!.logo_key).toBeNull();
		expect(await audit()).toEqual([]);
	});

	it.each([
		['no file', null, 'logo.png'],
		['an empty file', new Uint8Array(), 'logo.png'],
		['an oversize file', (() => { const big = new Uint8Array(LOGO_MAX_BYTES + 1); big.set(png()); return big; })(), 'logo.png'],
		['text renamed to .png', text('this is not an image'), 'logo.png'],
		['a script renamed to .svg', text('<script>alert(1)</script>'), 'logo.svg'],
		['a malicious svg', svg('<script>alert(1)</script>'), 'logo.svg'],
		['an svg with an event handler', svg('<rect onclick="x()" width="1" height="1"/>'), 'logo.svg']
	])('rejects %s with 400 and writes nothing', async (_name, file, name) => {
		const { bucket, ctx, formOf, row, audit } = world();
		expect(await status(uploadOrgLogo(await ctx(), bucket, formOf(file, name)))).toBe(400);
		expect(bucket.puts).toEqual([]);
		expect((await row())!.logo_key).toBeNull();
		expect(await audit()).toEqual([]);
	});

	it('trusts the bytes, not the file name: a PNG named .svg is stored as a PNG', async () => {
		const { bucket, ctx, formOf, row } = world();
		await uploadOrgLogo(await ctx(), bucket, formOf(png(), 'logo.svg'));
		expect(String((await row())!.logo_key)).toMatch(/\.png$/);
		expect((await row())!.logo_content_type).toBe('image/png');
	});

	it('passes non-square advice back without blocking', async () => {
		const { bucket, ctx, formOf, row } = world();
		const { warnings } = await uploadOrgLogo(await ctx(), bucket, formOf(png(600, 200)));
		expect(warnings.join(' ')).toMatch(/not square/);
		expect((await row())!.logo_width).toBe(600);
	});

	it('reports missing storage as 503 and keeps the old logo when the database write fails', async () => {
		const { bucket, ctx, formOf, row, db } = world();
		expect(await status(uploadOrgLogo(await ctx(), null, formOf(png())))).toBe(503);
		const first = png(300, 300);
		await uploadOrgLogo(await ctx(), bucket, formOf(first));
		const before = await row();
		await db.prepare('CREATE TRIGGER block_logo BEFORE UPDATE OF logo_key ON organizations BEGIN SELECT RAISE(ABORT, \'blocked\'); END').run();
		const second = jpeg(300, 300);
		await expect(uploadOrgLogo(await ctx(), bucket, formOf(second, 'x.jpg'))).rejects.toThrow();
		expect(await row()).toEqual(before);
		// the object written for the failed attempt is cleaned up; the current logo survives
		expect([...bucket.objects.keys()]).toEqual([String(before!.logo_key)]);
	});

	it('replacing deletes the previous object, and only that one', async () => {
		const { bucket, ctx, formOf, row } = world();
		const first = png(300, 300), second = jpeg(300, 300);
		await uploadOrgLogo(await ctx(), bucket, formOf(first));
		const oldKey = String((await row())!.logo_key);
		bucket.objects.set('org-logos/2/' + 'f'.repeat(64) + '.png', png()); // another organization's logo
		await uploadOrgLogo(await ctx(), bucket, formOf(second, 'x.jpg'));
		const newKey = String((await row())!.logo_key);
		expect(newKey).toBe(`org-logos/1/${await sha(second)}.jpg`);
		expect(bucket.deletes).toEqual([oldKey]);
		expect(bucket.objects.has(oldKey)).toBe(false);
		expect(bucket.objects.has(newKey)).toBe(true);
		expect([...bucket.objects.keys()].filter((key) => key.startsWith('org-logos/2/'))).toHaveLength(1);
	});

	it('re-uploading identical bytes keeps the object (same key is never deleted)', async () => {
		const { bucket, ctx, formOf, row } = world();
		const file = png(300, 300);
		await uploadOrgLogo(await ctx(), bucket, formOf(file));
		await uploadOrgLogo(await ctx(), bucket, formOf(file));
		expect(bucket.deletes).toEqual([]);
		expect(bucket.objects.has(String((await row())!.logo_key))).toBe(true);
	});

	it('a failed delete of the old object never fails the replacement', async () => {
		const { bucket, ctx, formOf, row } = world();
		await uploadOrgLogo(await ctx(), bucket, formOf(png(300, 300)));
		bucket.failDelete = true;
		const second = webp(300, 300);
		await uploadOrgLogo(await ctx(), bucket, formOf(second, 'x.webp'));
		expect(String((await row())!.logo_key)).toBe(`org-logos/1/${await sha(second)}.webp`);
	});
});

describe('removeOrgLogo', () => {
	it('clears the row, deletes the object and audits once', async () => {
		const { bucket, ctx, formOf, row, audit } = world();
		await uploadOrgLogo(await ctx(), bucket, formOf(png(300, 300)));
		const key = String((await row())!.logo_key);
		await removeOrgLogo(await ctx(), bucket);
		expect(await row()).toMatchObject({ logo_key: null, logo_content_type: null, logo_filename: null, logo_size_bytes: null, logo_width: null, logo_height: null, logo_updated_at: null, logo_updated_by: null });
		expect(bucket.objects.has(key)).toBe(false);
		expect((await audit()).map((event) => event.action)).toEqual(['org.logo_changed', 'org.logo_removed']);
	});

	it('is a quiet no-op without a logo', async () => {
		const { bucket, ctx, audit } = world();
		await removeOrgLogo(await ctx(), bucket);
		expect(bucket.deletes).toEqual([]);
		expect(await audit()).toEqual([]);
	});
});

// ------------------------------------------------------------------ route

describe('GET /org-logo/<org>/<hash>.<ext>', () => {
	const hash = 'c'.repeat(64);
	const call = (orgId: string, file: string, bucket: FakeBucket | null, headers: Record<string, string> = {}) =>
		GET({ params: { orgId, file }, platform: { env: { DOCUMENTS: bucket } }, request: new Request('https://pocket.example/x', { headers }) } as never) as Promise<Response>;

	it('serves a PNG publicly with immutable caching and nosniff', async () => {
		const bucket = new FakeBucket();
		bucket.objects.set(`org-logos/7/${hash}.png`, png());
		const response = await call('7', `${hash}.png`, bucket);
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('image/png');
		expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
		expect(response.headers.get('x-content-type-options')).toBe('nosniff');
		expect(response.headers.get('etag')).toBe(`"${hash}"`);
		expect(response.headers.get('content-security-policy')).toBeNull();
		expect(new Uint8Array(await response.arrayBuffer())).toEqual(png());
	});

	it('locks SVG down with a CSP and serves it as an image', async () => {
		const bucket = new FakeBucket();
		bucket.objects.set(`org-logos/7/${hash}.svg`, svg());
		const response = await call('7', `${hash}.svg`, bucket);
		expect(response.headers.get('content-type')).toBe('image/svg+xml');
		expect(response.headers.get('content-security-policy')).toBe("default-src 'none'; style-src 'unsafe-inline'");
		expect(response.headers.get('x-content-type-options')).toBe('nosniff');
	});

	it('answers a matching If-None-Match with 304', async () => {
		const bucket = new FakeBucket();
		bucket.objects.set(`org-logos/7/${hash}.webp`, webp());
		const response = await call('7', `${hash}.webp`, bucket, { 'if-none-match': `"${hash}"` });
		expect(response.status).toBe(304);
		expect(response.headers.get('cache-control')).toContain('immutable');
	});

	it('404s for removed objects and for any name that is not a logo key', async () => {
		const bucket = new FakeBucket();
		bucket.objects.set('org/1/transactions/1/secret', png());
		expect(await status(call('7', `${hash}.png`, bucket))).toBe(404);
		for (const [orgId, file] of [['7', `${hash}.gif`], ['7', `${hash}.png/../x`], ['0', `${hash}.png`], ['7', 'short.png'], ['..', `${hash}.png`], ['7', `${hash.toUpperCase()}.png`]]) {
			expect(await status(call(orgId!, file!, bucket)), `${orgId}/${file}`).toBe(404);
		}
		expect(await status(call('7', `${hash}.png`, null))).toBe(503);
	});
});

// --------------------------------------------------------------- initials

describe('initials: the one rule', () => {
	it.each([
		['AWS User Group Indonesia', 'AU'],
		['Jakarta Python Meetup', 'JP'],
		['Bandung Cloud Circle', 'BC'],
		['Alice Fern', 'AF'],
		['Alice (Treasurer)', 'AT'],
		['  budi   santoso  ', 'BS'],
		['Dev & Ops', 'DO'],
		['Jakarta — synthetic demo', 'JS'],
		['aws', 'A'],
		['Zoë Ångström', 'ZÅ'],
		['42 Hackers', '4H'],
		['  ', '?'],
		['—', '?'],
		['', '?']
	])('%j → %j', (name, expected) => {
		expect(initials(name)).toBe(expected);
	});
});
