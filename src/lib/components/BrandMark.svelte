<script lang="ts">
	// The PocketTrail mark. Brand identity only: never use it as a UI icon
	// (Pockets keep their own `pocket` icon).
	import { BRAND, MARK_BOWL, MARK_DOTS, MARK_SLOT, MARK_SMALL, MARK_STROKE, type MarkTone } from '#lib/brand/mark.ts';

	interface Props {
		/** Rendered size in px; 16 and below switch to the optical variant. */
		size?: number;
		/** `tile`: ink tile, paper glyph. `paper`: paper tile, ink glyph (on dark surfaces). */
		tone?: MarkTone;
		/** Accessible name; omit when a visible wordmark sits beside the mark. */
		label?: string;
		class?: string;
	}

	let { size = 32, tone = 'tile', label, class: className = '' }: Props = $props();
	const small = $derived(size <= 16);
	const tile = $derived(tone === 'tile' ? BRAND.ink : '#ffffff');
	const glyph = $derived(tone === 'tile' ? BRAND.paper : BRAND.ink);
	const amber = $derived(tone === 'tile' ? BRAND.trailOnInk : BRAND.trail);
</script>

<svg
	class="brand-mark {className}"
	width={size}
	height={size}
	viewBox="0 0 32 32"
	role={label ? 'img' : undefined}
	aria-label={label}
	aria-hidden={label ? undefined : 'true'}
	focusable="false"
>
	<rect width="32" height="32" rx="8" fill={tile} />
	{#if small}
		<path d={MARK_SMALL.bowl} fill="none" stroke={glyph} stroke-width={MARK_SMALL.stroke} stroke-linecap="round" stroke-linejoin="round" />
		<circle cx={MARK_SMALL.dot.cx} cy={MARK_SMALL.dot.cy} r={MARK_SMALL.dot.r} fill={amber} />
	{:else}
		<g fill="none" stroke={glyph} stroke-width={MARK_STROKE} stroke-linecap="round" stroke-linejoin="round">
			<path d={MARK_BOWL} />
			<path d={MARK_SLOT} />
		</g>
		{#each MARK_DOTS as dot (dot.cy)}
			<circle cx={dot.cx} cy={dot.cy} r={dot.r} fill={dot.amber ? amber : glyph} />
		{/each}
	{/if}
</svg>
