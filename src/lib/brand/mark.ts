// The PocketTrail mark ("Pocket P"): a P whose bowl is a closed pocket with an
// opening slot, and whose stem continues as a dotted trail ending in an amber
// dot. One source of geometry for the Svelte component, the favicon and the
// raster icons (scripts/brand-assets.mjs). 32-unit grid, round caps and joins.

export const BRAND = {
	ink: '#27272a',
	paper: '#fafafa',
	trail: '#b45309',
	trailOnInk: '#f0b36b',
	trailWash: '#f3d9bf',
	hairline: '#e4e4e7'
} as const;

/** Bowl (the pocket) and its left edge, the upper stem. */
export const MARK_BOWL = 'M10.5 19.5V6.5h7a6.5 6.5 0 0 1 0 13h-7';
/** The pocket's opening slot. */
export const MARK_SLOT = 'M14.5 11.5h3.5';
export const MARK_STROKE = 2.5;
/** Trail dots below the stem: the last one is the amber "next step". */
export const MARK_DOTS = [
	{ cx: 10.5, cy: 23.6, r: 1.45, amber: false },
	{ cx: 10.5, cy: 27.4, r: 1.45, amber: true }
] as const;

/** ≤16px optical variant: heavier stroke, no slot, a single amber dot. */
export const MARK_SMALL = {
	bowl: 'M10 20V6h7.5a7 7 0 0 1 0 14H10',
	stroke: 3.5,
	dot: { cx: 10, cy: 26.5, r: 2.4 }
} as const;

export type MarkTone = 'tile' | 'paper';

/** Standalone SVG markup of the mark (favicon, icon rendering). */
export function markSvg(options: { tone?: MarkTone; small?: boolean; rounded?: boolean } = {}): string {
	const { tone = 'tile', small = false, rounded = true } = options;
	const tile = tone === 'tile' ? BRAND.ink : '#ffffff';
	const glyph = tone === 'tile' ? BRAND.paper : BRAND.ink;
	const amber = tone === 'tile' ? BRAND.trailOnInk : BRAND.trail;
	const rx = rounded ? 8 : 0;
	const edge = tone === 'paper' ? ` stroke="${BRAND.hairline}" stroke-width="1"` : '';
	const rect = tone === 'paper'
		? `<rect x="0.5" y="0.5" width="31" height="31" rx="${rx ? 7.5 : 0}" fill="${tile}"${edge}/>`
		: `<rect width="32" height="32" rx="${rx}" fill="${tile}"/>`;
	const body = small
		? `<path d="${MARK_SMALL.bowl}" fill="none" stroke="${glyph}" stroke-width="${MARK_SMALL.stroke}" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${MARK_SMALL.dot.cx}" cy="${MARK_SMALL.dot.cy}" r="${MARK_SMALL.dot.r}" fill="${amber}"/>`
		: `<g fill="none" stroke="${glyph}" stroke-width="${MARK_STROKE}" stroke-linecap="round" stroke-linejoin="round"><path d="${MARK_BOWL}"/><path d="${MARK_SLOT}"/></g>` +
			MARK_DOTS.map((d) => `<circle cx="${d.cx}" cy="${d.cy}" r="${d.r}" fill="${d.amber ? amber : glyph}"/>`).join('');
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${rect}${body}</svg>`;
}
