<script lang="ts">
	import AccountShell from '#lib/components/AccountShell.svelte';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import Notice from '#lib/components/Notice.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import ClaimRow from '#lib/components/claims/ClaimRow.svelte';
	import { fmtMoney } from '#lib/fmt.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const needsRevision = $derived(data.claims.filter((claim) => claim.status === 'changes_requested'));
	const open = $derived(data.claims.filter((claim) => claim.status === 'waiting' || claim.status === 'changes_requested' || claim.status === 'approved'));
	const openTotal = $derived(open.reduce((sum, claim) => sum + claim.amountMinor, 0));
</script>

<svelte:head><title>{m.claim_list_tab_title()} · PocketTrail</title></svelte:head>

<AccountShell user={data.user} csrfToken={data.csrfToken}>
	<PageHead title={m.claim_list_heading()} icon="receipt">
		{#snippet actions()}
			{#if data.claims.length}
				<Button href="/reimburse/baru"><Icon name="plus" size={16} />{m.claim_new_cta()}</Button>
			{/if}
		{/snippet}
	</PageHead>

	{#if data.claims.length === 0}
		<div class="panel">
			<Empty icon="receipt" title={m.claim_list_empty_title()}>
				<p>{m.claim_list_empty_body()}</p>
				<Button class="claim-empty__cta" href="/reimburse/baru"><Icon name="camera" size={16} />{m.claim_new_cta()}</Button>
			</Empty>
		</div>
	{:else}
		<div class="stack">
			{#if needsRevision.length}
				<Notice tone="warning">{m.claim_list_needs_revision({ count: needsRevision.length })}</Notice>
			{/if}
			{#if open.length}
				<p class="muted claim-list__lede">{m.claim_list_open_summary({ count: open.length, amount: fmtMoney(openTotal) })}</p>
			{/if}
			<section class="panel" aria-label={m.claim_list_heading()}>
				<ul class="rows rows--link">
					{#each data.claims as claim (claim.id)}
						<ClaimRow {claim} href="/reimburse/{claim.id}" />
					{/each}
				</ul>
			</section>
		</div>
	{/if}
</AccountShell>

<style>
	.claim-list__lede {
		margin: 0;
	}
	.panel :global(.claim-empty__cta) {
		margin-top: 8px;
	}
</style>
