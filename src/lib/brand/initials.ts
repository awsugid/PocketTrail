const MINOR_WORDS = new Set(['the', 'of', 'and', 'for', 'a', 'an', 'di', 'dan', '&', '-', '—', '·']);

/**
 * Monogram for an organization without a logo: the first letters of its first
 * two significant words ("AWS User Group Indonesia" → "AU"). Letters only, so
 * an emoji or punctuation never ends up in the tile.
 */
export function orgInitials(name: string): string {
	const words = name.trim().split(/\s+/).filter((word) => !MINOR_WORDS.has(word.toLowerCase()));
	const letters = words.map((word) => word.match(/\p{L}|\p{N}/u)?.[0] ?? '').filter(Boolean);
	return letters.slice(0, 2).join('').toUpperCase() || '?';
}
