/** Google Identity Services button sizing. GIS takes an integer pixel width
 * between 200 and 400; a fixed 320 overflows a 320px viewport once the page
 * and panel padding are subtracted, so the width follows the container. */
export const GIS_MIN_WIDTH = 200;
export const GIS_MAX_WIDTH = 400;

export function gisButtonWidth(containerWidth: number): number {
	if (!Number.isFinite(containerWidth)) return GIS_MAX_WIDTH;
	return Math.min(GIS_MAX_WIDTH, Math.max(GIS_MIN_WIDTH, Math.floor(containerWidth)));
}

/** How long to wait for the script before treating it as failed. */
export const GIS_LOAD_TIMEOUT_MS = 10_000;
