<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import ClaimStatusChip from '#lib/components/claims/ClaimStatusChip.svelte';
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
					<li class="queue-row">
						<a href="/reimburse/{claim.id}">
							<span class="queue-row__thumb" aria-hidden="true">
								{#if claim.receipt && claim.receipt.contentType.startsWith('image/')}
									<img src={claim.receipt.url} alt="" loading="lazy" onerror={(event) => ((event.currentTarget as HTMLImageElement).hidden = true)} />
								{/if}
								<Icon name="receipt" size={20} />
							</span>
							<span class="rows__main">
								<strong class="queue-row__title">{claim.description}</strong>
								<span class="rows__sub queue-row__who"><span class="queue-row__name">{claim.claimant.name}</span> <span class="queue-row__email">{claim.claimant.email}</span></span>
								<span class="rows__sub">
									{when(claim)}{#if claim.eventNote} · {claim.eventNote}{/if}
									{#if claim.possibleDuplicate}<span class="queue-row__dupe"> · {m.claim_duplicate_short()}</span>{/if}
								</span>
							</span>
							<span class="queue-row__end">
								<span class="queue-row__amount">{fmtMoney(claim.amountMinor)}</span>
								<ClaimStatusChip status={claim.status} />
							</span>
							<Icon name="chevron" size={16} class="tail" />
						</a>
					</li>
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
		margin: 0 0 12px;
		padding: 6px 12px;
		border-radius: var(--radius-control);
		background: var(--info-bg);
		color: var(--info-text);
		font-weight: 550;
	}
	.queue-row__thumb {
		position: relative;
		display: grid;
		flex: none;
		place-items: center;
		width: 44px;
		height: 44px;
		overflow: hidden;
		border-radius: var(--radius-control);
		background: var(--surface-2);
		color: var(--text-secondary);
	}
	.queue-row__thumb img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.queue-row__title {
		display: block;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.queue-row__who {
		display: flex;
		flex-wrap: wrap;
		gap: 0 6px;
		min-width: 0;
	}
	.queue-row__name {
		color: var(--text);
		font-weight: 550;
	}
	.queue-row__email {
		overflow-wrap: anywhere;
	}
	.queue-row__dupe {
		color: var(--warning-text);
		font-weight: 600;
	}
	.queue-row__end {
		display: flex;
		flex: none;
		flex-direction: column;
		align-items: flex-end;
		gap: 4px;
	}
	.queue-row__amount {
		font-variant-numeric: tabular-nums;
		font-weight: 600;
		white-space: nowrap;
	}
</style>
