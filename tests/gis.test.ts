import { expect, test } from 'vitest';
import { GIS_FALLBACK_MESSAGE, gisButtonWidth } from '../src/lib/gis';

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
