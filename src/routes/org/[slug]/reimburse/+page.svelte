<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import ClaimRow from '#lib/components/claims/ClaimRow.svelte';
	import { fmtDate, fmtMoment, fmtMoney } from '#lib/fmt.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const tabLabel: Record<PageData['tab'], () => string> = {
		waiting: m.claim_queue_tab_waiting,
		approved: m.claim_queue_tab_approved,
		changes_requested: m.claim_queue_tab_changes,
		paid: m.claim_queue_tab_paid,
		closed: m.claim_queue_tab_closed
	};
	const emptyText: Record<PageData['tab'], () => string> = {
		waiting: m.claim_queue_empty_waiting,
		approved: m.claim_queue_empty_approved,
		changes_requested: m.claim_queue_empty_changes,
		paid: m.claim_queue_empty_paid,
		closed: m.claim_queue_empty_closed
	};

	const when = (claim: PageData['claims'][number]): string => {
		if (claim.status === 'paid' && claim.paidAt) return m.claim_queue_when_paid({ when: fmtMoment(claim.paidAt) });
		if (claim.status === 'approved' && claim.decidedAt) return m.claim_queue_when_approved({ when: fmtMoment(claim.decidedAt) });
		if (claim.status === 'waiting' && claim.resubmittedAt) return m.claim_queue_when_resubmitted({ when: fmtMoment(claim.resubmittedAt) });
		return m.claim_pool_bought_on({ date: fmtDate(claim.purchaseDate) });
	};
</script>

<svelte:head><title>{m.claim_queue_tab_title()} · {data.shell.org.name}</title></svelte:head>

<OrgShell {...data.shell} active="reimburse">
	<PageHead title={m.claim_queue_heading()} icon="receipt">
		{#snippet meta()}
			<span>{m.claim_queue_lede({ org: data.shell.org.name })}</span>
		{/snippet}
		{#snippet actions()}
			{#if data.pool}
				<Button href="/reimburse/masuk" variant="outline"><Icon name="inbox" size={16} />{m.claim_pool_heading()}{#if data.pool.count > 0} <span class="count">{data.pool.count}</span>{/if}</Button>
			{/if}
		{/snippet}
	</PageHead>

	{#if data.toTransferMinor > 0}
		<p class="queue-due"><Icon name="bank" size={16} />{m.claim_queue_to_transfer({ amount: fmtMoney(data.toTransferMinor) })}</p>
	{/if}

	<nav class="tabs" aria-label={m.claim_queue_tabs_label()}>
		{#each data.tabs as item (item.key)}
			<a href="?status={item.key}" aria-current={data.tab === item.key ? 'page' : undefined} data-sveltekit-noscroll data-sveltekit-replacestate>{tabLabel[item.key]()} <span class="count">{item.count}</span></a>
		{/each}
	</nav>

	<section class="panel" aria-label={tabLabel[data.tab]()}>
		{#if data.claims.length === 0}
			<Empty icon="receipt" title={emptyText[data.tab]()} inline>
				{#if data.tab === 'waiting' && data.pool}<p><a href="/reimburse/masuk">{m.claim_queue_empty_pool_link()}</a></p>{/if}
			</Empty>
		{:else}
			<ul class="rows rows--link queue">
				{#each data.claims as claim (claim.id)}
					<ClaimRow
						class="queue-row"
						claim={{ ...claim, orgName: null }}
						href="/reimburse/{claim.id}"
						who={claim.claimant.name}
						whoEmail={claim.claimant.email}
						sub={[when(claim), claim.eventNote].filter(Boolean).join(' · ')}
					/>
				{/each}
			</ul>
		{/if}
	</section>
</OrgShell>

<style>
	.queue-due {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		margin: 0 0 16px;
		padding: 8px 12px;
		border: 1px solid color-mix(in srgb, var(--info-text) 22%, transparent);
		border-radius: var(--radius-control);
		background: var(--info-bg);
		color: var(--info-text);
		font-weight: 500;
		font-variant-numeric: tabular-nums;
	}
</style>
