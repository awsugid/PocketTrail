import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const load = (locale: string): Record<string, string> =>
	JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), 'utf8'));
const keysOf = (catalog: Record<string, string>) => Object.keys(catalog).filter((key) => !key.startsWith('$')).sort();
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('message catalogs', () => {
	const en = load('en');
	const id = load('id');

	it('en (source) and id define exactly the same keys', () => {
		expect(keysOf(id)).toEqual(keysOf(en));
	});

	it('keys are snake_case identifiers and every key keeps the same placeholders in both languages', () => {
		for (const key of keysOf(en)) {
			expect(key, key).toMatch(/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/);
			expect(placeholders(id[key]!), key).toEqual(placeholders(en[key]!));
		}
	});

	it('messages/id.json and the untranslated list in docs/i18n.md are in step with en.json', () => {
		const run = spawnSync(process.execPath, ['scripts/i18n-sync.mjs', '--check'], { encoding: 'utf8' });
		expect(run.stderr).toBe('');
		expect(run.status).toBe(0);
	});
});
