<script lang="ts">
	import { initials } from './list/helpers';

	interface Props {
		/** Organization name: source of the monogram and its colour. */
		name: string;
		/** Public logo URL (relative or absolute); null/undefined shows the monogram. */
		logoUrl?: string | null;
		/** Edge length in px. */
		size?: number;
		class?: string;
	}

	let { name, logoUrl = null, size = 32, class: className = '' }: Props = $props();

	// A logo that fails to load (deleted, blocked) falls back to the monogram
	// instead of a broken-image icon. The flag is keyed by URL so a new logo gets a fresh try.
	let failedUrl = $state<string | null>(null);
	const showLogo = $derived(!!logoUrl && failedUrl !== logoUrl);

	// Same name, same tone, everywhere: a stable hash picks one of four tints.
	const TONES = ['attention', 'info', 'success', 'warning'] as const;
	const tone = $derived(TONES[[...name].reduce((sum, char) => (sum * 31 + char.codePointAt(0)!) >>> 0, 7) % TONES.length]);

	// An image that already failed before hydration never fires `error` again.
	function watch(img: HTMLImageElement) {
		if (img.complete && img.naturalWidth === 0) failedUrl = logoUrl;
	}
</script>

<span
	class="org-avatar {className}"
	class:org-avatar--logo={showLogo}
	data-tone={tone}
	style:--org-avatar-size="{size}px"
	aria-hidden="true"
>
	{#if showLogo}
		<img use:watch src={logoUrl} alt="" width={size} height={size} decoding="async" onerror={() => (failedUrl = logoUrl)} />
	{:else}
		{initials(name)}
	{/if}
</span>

<style>
	.org-avatar {
		display: inline-grid;
		place-items: center;
		flex: none;
		width: var(--org-avatar-size);
		height: var(--org-avatar-size);
		border-radius: max(5px, calc(var(--org-avatar-size) * 0.22));
		overflow: hidden;
		font-size: calc(var(--org-avatar-size) * 0.4);
		font-weight: 600;
		letter-spacing: 0.01em;
		line-height: 1;
		user-select: none;
	}

	.org-avatar[data-tone='attention'] { background: var(--attention-bg); color: var(--attention-text); }
	.org-avatar[data-tone='info'] { background: var(--info-bg); color: var(--info-text); }
	.org-avatar[data-tone='success'] { background: var(--success-bg); color: var(--success); }
	.org-avatar[data-tone='warning'] { background: var(--warning-bg); color: var(--warning-text); }

	/* A logo keeps its own colours: a white tile with a hairline suits transparent PNG/SVG on the dark sidebar too. */
	.org-avatar--logo {
		background: var(--surface);
		box-shadow: inset 0 0 0 1px rgb(24 24 27 / 0.08);
	}

	.org-avatar img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: contain;
	}
</style>
