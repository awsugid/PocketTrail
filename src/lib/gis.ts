/** Google Identity Services button sizing. GIS takes an integer pixel width
 * between 200 and 400; a fixed 320 overflows a 320px viewport once the page
 * and panel padding are subtracted, so the width follows the container. */
export const GIS_MIN_WIDTH = 200;
export const GIS_MAX_WIDTH = 400;

export function gisButtonWidth(containerWidth: number): number {
	if (!Number.isFinite(containerWidth)) return GIS_MAX_WIDTH;
	return Math.min(GIS_MAX_WIDTH, Math.max(GIS_MIN_WIDTH, Math.floor(containerWidth)));
}

/** Shown when the Google script is blocked, offline or JavaScript is off. */
export const GIS_FALLBACK_MESSAGE =
	'Your browser or a content blocker stopped accounts.google.com. Allow it, or turn off the blocker for this site, then reload.';

/** How long to wait for the script before treating it as failed. */
export const GIS_LOAD_TIMEOUT_MS = 10_000;
