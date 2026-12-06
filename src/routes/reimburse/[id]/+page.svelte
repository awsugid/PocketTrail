<script lang="ts">
	// One claim, as the viewer's role allows (see +page.server.ts): the claimant's own
	// view, the owning organization's view, or a pool reviewer's redacted view.
	import ClaimantView from './ClaimantView.svelte';
	import OwnerView from './OwnerView.svelte';
	import PoolView from './PoolView.svelte';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
</script>

{#if data.view === 'claimant'}
	<ClaimantView {data} {form} />
{:else if data.view === 'owner'}
	{#key data.claim.id}<OwnerView {data} />{/key}
{:else}
	{#key data.claim.id}<PoolView {data} />{/key}
{/if}
