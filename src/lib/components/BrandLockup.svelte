<script lang="ts">
	// Horizontal lockup: mark + "PocketTrail" wordmark. `onInk` swaps to the
	// paper tile and paper text for dark surfaces. PocketTrail never truncates.
	import BrandMark from './BrandMark.svelte';

	interface Props {
		size?: number;
		onInk?: boolean;
		href?: string;
		class?: string;
	}

	let { size = 28, onInk = false, href, class: className = '' }: Props = $props();
</script>

{#if href}
	<a class="lockup {className}" class:lockup--ink={onInk} {href} style:--lockup-size="{size}px">
		<BrandMark {size} tone={onInk ? 'paper' : 'tile'} />
		<span class="lockup__word">PocketTrail</span>
	</a>
{:else}
	<span class="lockup {className}" class:lockup--ink={onInk} style:--lockup-size="{size}px">
		<BrandMark {size} tone={onInk ? 'paper' : 'tile'} />
		<span class="lockup__word">PocketTrail</span>
	</span>
{/if}
