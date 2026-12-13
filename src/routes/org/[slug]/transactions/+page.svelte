<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import { fmtMoney, fmtDate } from '#lib/fmt.ts';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import AvatarStack from '#lib/components/list/AvatarStack.svelte';
	import FilterBar from '#lib/components/list/FilterBar.svelte';
	import SummaryStrip from '#lib/components/list/SummaryStrip.svelte';
	import OwnerChip from '#lib/components/list/OwnerChip.svelte';
	import MobileRow from '#lib/components/list/MobileRow.svelte';
	import Pagination from '#lib/components/list/Pagination.svelte';
	import StatusBadge from '#lib/components/list/StatusBadge.svelte';
	import { ledgerDate } from '#lib/components/list/helpers.ts';
	import { stack } from '#lib/table.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const slug = $derived(data.shell.org.slug);
	const base = $derived(`/org/${slug}/transactions`);
	let expanded = $state<number[]>([]);
	const filtered = $derived(Object.entries(data.selection).some(([key, value]) => key !== 'page' && (Array.isArray(value) ? value.length > 0 : value !== null && value !== '')));
	const cards = $derived([
		{ label: 'Money in', value: `+${fmtMoney(data.summary.incomeMinor)}`, tone: 'income' },
		{ label: 'Money out', value: data.summary.expenseMinor === 0 ? fmtMoney(0) : `−${fmtMoney(data.summary.expenseMinor)}`, tone: 'action' },
		{ label: 'Net movement', value: `${data.summary.netMinor > 0 ? '+' : ''}${fmtMoney(data.summary.netMinor)}` }
	]);
</script>

<svelte:head><title>Ledger · {data.shell.org.name}</title></svelte:head>

<OrgShell {...data.shell} active="transactions">
	<PageHead title="Ledger">
		{#snippet actions()}
			{#if data.canImport}<a class="btn btn--primary" href="/org/{slug}/imports"><Icon name="imports" size={16} />Import statement</a>{/if}
			{#if data.canDocument}<a class="btn" href="{base}/new"><Icon name="plus" size={16} />Record manually</a>{/if}
		{/snippet}
	</PageHead>
	<SummaryStrip title="Matching transactions" items={cards} />
	{#if data.summary.pocket && data.summary.pocket.balanceMinor !== null && data.summary.pocket.balanceReportedAt !== null}<p class="muted pocket-balance">{data.summary.pocket.name} balance after {fmtDate(new Date(Date.parse(data.summary.pocket.balanceReportedAt) + 7 * 3600000).toISOString().slice(0, 10))} <strong class="cell--num">{fmtMoney(data.summary.pocket.balanceMinor)}</strong></p>{/if}
	<FilterBar selection={data.selection} options={{ ...data.filterOptions, projects: data.projectOptions }} counts={data.summary.counts} needsActionCount={data.summary.needsActionCount} />
	{#if data.entries.length > 0}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex (Scrollable table needs keyboard access.) -->
		<div class="panel"><div class="table-scroll" tabindex="0" role="region" aria-label="Ledger table">
			<!-- svelte-ignore a11y_no_redundant_roles (Mobile CSS changes table display.) -->
			<table class="ledger list-table ledger-responsive" role="table" use:stack>
				<caption class="visually-hidden">Bank movements with amounts, balances, status, and responsible members</caption>
				<!-- svelte-ignore a11y_no_redundant_roles (Mobile CSS changes table display.) -->
				<thead role="rowgroup"><tr role="row"><th scope="col">Date</th><th scope="col">Counterparty</th><th scope="col" class="cell--num">Amount</th><th scope="col" class="cell--num">Balance</th><th scope="col">Responsible</th><th scope="col">Status</th><th scope="col"><span class="visually-hidden">Allocations</span></th></tr></thead>
				<!-- svelte-ignore a11y_no_redundant_roles (Mobile CSS changes table display.) -->
				<tbody role="rowgroup">
					{#each data.entries as entry (entry.id)}
						<MobileRow tone={entry.tone}>
							<td class="cell--nowrap entry-date">{ledgerDate(entry.date)}<span class="cell__sub">{entry.pocketName}</span>{#if entry.time}<span class="cell__sub">{entry.time}</span>{/if}</td>
							<td class="row-identity entry-name"><a href="{base}/{entry.id}">{entry.counterparty.name}</a>{#if entry.bankId}<span class="cell__sub">{entry.bankId}</span>{/if}</td>
							<td class="cell--num entry-amount" class:amount--in={entry.amountMinor > 0} class:amount--out={entry.amountMinor < 0}>{entry.amountMinor > 0 ? '+' : ''}{fmtMoney(entry.amountMinor)}</td>
							<td class="cell--num entry-balance">{entry.balanceMinor === null ? '—' : fmtMoney(entry.balanceMinor)}</td>
							<td class="entry-owner"><OwnerChip members={entry.responsibles} /></td>
							<td class="entry-status"><StatusBadge status={entry.status} />{#if entry.review.state === 'pending_review' && entry.review.firstReviewerName}<span class="cell__sub">Waiting on {entry.review.firstReviewerName}{entry.review.eligibleReviewerCount > 1 ? ` +${entry.review.eligibleReviewerCount - 1}` : ''}</span>{:else if entry.review.state === 'no_eligible_reviewer'}<span class="cell__sub">No eligible reviewer</span>{/if}{#if entry.suppressed}<span class="cell__sub">Notifications suppressed</span>{/if}</td>
							<td class="entry-expand"><Button variant="ghost" size="icon-sm" class="row-expand" aria-label={`Allocations for ${entry.counterparty.name}`} aria-expanded={expanded.includes(entry.id)} aria-controls={`allocations-${entry.id}`} onclick={() => expanded = expanded.includes(entry.id) ? expanded.filter(id => id !== entry.id) : [...expanded, entry.id]}><Icon name="chevron" size={16} /></Button></td>
						</MobileRow>
						{#if expanded.includes(entry.id)}
							<!-- svelte-ignore a11y_no_redundant_roles (Mobile CSS changes table display.) -->
							<tr role="row" class="list-detail" id={`allocations-${entry.id}`}><td colspan="7">
								<ul class="allocation-list" aria-label="Purpose allocations">
									{#each entry.allocations as allocation (allocation.purposeId)}
										<li><a href="/org/{slug}/purposes/{allocation.purposeId}">{allocation.purposeName}</a><span class="cell--num">{fmtMoney(allocation.amountMinor)}</span><StatusBadge status={allocation.status} /><AvatarStack members={allocation.responsibles} /></li>
									{:else}<li><span class="muted">No purpose</span>{#if data.canDocument}<a class="btn btn--sm" href="{base}/{entry.id}">Assign purpose</a>{/if}</li>{/each}
								</ul>
								{#if entry.unallocatedMinor > 0}<p class="unallocated">Unallocated: {fmtMoney(entry.unallocatedMinor)}</p>{/if}
							</td></tr>
						{/if}
					{/each}
				</tbody>
			</table>
		</div></div>
	{:else}
		<div class="panel">
			{#if !filtered}<Empty icon="ledger" title="No movements yet">{#if data.canImport}<a class="btn btn--primary" href="/org/{slug}/imports"><Icon name="imports" size={16} />Import a statement</a>{/if}</Empty>
			{:else}<Empty icon="filter" title="No matching transactions"><a class="btn" href={base}>Show all</a></Empty>{/if}
		</div>
	{/if}
	<Pagination page={data.page} pageCount={data.pageCount} total={data.total} label="Ledger pages" />
</OrgShell>
