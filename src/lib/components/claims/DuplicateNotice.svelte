<script lang="ts">
	// "Mungkin dobel": a warning, never a block (CONTEXT.md, Possible duplicate).
	import Notice from '#lib/components/Notice.svelte';
	import * as m from '#lib/paraglide/messages.js';

	let { sameReceipt = false, sameDetails = false }: { sameReceipt?: boolean; sameDetails?: boolean } = $props();
</script>

{#if sameReceipt || sameDetails}
	<div class="claim-dupe">
		<Notice tone="warning">
			<strong>{m.claim_duplicate_title()}</strong>
			{#if sameReceipt}<p>{m.claim_duplicate_same_receipt()}</p>{/if}
			{#if sameDetails}<p>{m.claim_duplicate_same_details()}</p>{/if}
			<p class="hint">{m.claim_duplicate_hint()}</p>
		</Notice>
	</div>
{/if}

<style>
	.claim-dupe p {
		margin: 2px 0 0;
	}
</style>
