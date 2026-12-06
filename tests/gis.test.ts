import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { gisButtonWidth } from '../src/lib/gis';

// The fallback copy lives in messages/en.json (gis_blocked_body).
const GIS_FALLBACK_MESSAGE = JSON.parse(readFileSync(new URL('../messages/en.json', import.meta.url), 'utf8')).gis_blocked_body;

test('Google button width follows its container within GIS limits', () => {
	expect(gisButtonWidth(256)).toBe(256);
	expect(gisButtonWidth(256.9)).toBe(256);
	expect(gisButtonWidth(120)).toBe(200);
	expect(gisButtonWidth(0)).toBe(200);
	expect(gisButtonWidth(900)).toBe(400);
	expect(gisButtonWidth(Number.NaN)).toBe(400);
});

test('fallback copy names the likely causes and the remedy', () => {
	expect(GIS_FALLBACK_MESSAGE).toBe(
		'Your browser or a content blocker stopped accounts.google.com. Allow it, or turn off the blocker for this site, then reload.'
	);
});
