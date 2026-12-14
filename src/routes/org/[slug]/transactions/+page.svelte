<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as m from '#lib/paraglide/messages.js';
	import { fmtMoney, fmtDate } from '#lib/fmt.ts';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import AvatarStack from '#lib/components/list/AvatarStack.svelte';
	import FilterBar from '#lib/components/list/FilterBar.svelte';
	import OffsetIgnoreDialog from '#lib/components/list/OffsetIgnoreDialog.svelte';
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
	let ignoreOpen = $state(false);
	const ignorableSignature = $derived(data.ignorableTxns.map((t) => t.transactionId).join(','));
	$effect.pre(() => {
		void ignorableSignature;
		ignoreOpen = false;
	});
	const filtered = $derived(Object.entries(data.selection).some(([key, value]) => key !== 'page' && (Array.isArray(value) ? value.length > 0 : value !== null && value !== '')));
	const cards = $derived([
		{ label: m.ledger_money_in(), value: `+${fmtMoney(data.summary.incomeMinor)}`, tone: 'income' },
		{ label: m.ledger_money_out(), value: data.summary.expenseMinor === 0 ? fmtMoney(0) : `−${fmtMoney(data.summary.expenseMinor)}`, tone: 'action' },
		{ label: m.ledger_net(), value: `${data.summary.netMinor > 0 ? '+' : ''}${fmtMoney(data.summary.netMinor)}` }
	]);
</script>

<svelte:head><title>{m.nav_ledger()} · {data.shell.org.name}</title></svelte:head>

<OrgShell {...data.shell} active="transactions">
	<PageHead title={m.nav_ledger()} icon="ledger">
		{#snippet actions()}
			{#if data.canApprove && data.ignorableTxns.length >= 2}
				<Button type="button" variant="outline" onclick={() => (ignoreOpen = true)} data-open-ignore-offset>
					<Icon name="close" size={16} />{m.offset_open_button()}
				</Button>
			{/if}
			{#if data.canImport}<Button href="/org/{slug}/imports"><Icon name="imports" size={16} />{m.ledger_import()}</Button>{/if}
			{#if data.canDocument}<Button variant="outline" href="{base}/new"><Icon name="plus" size={16} />{m.ledger_record()}</Button>{/if}
		{/snippet}
	</PageHead>
	{#if data.offsetNotice === 'ignored'}<Notice tone="success">{m.offset_notice_ignored()}</Notice>{/if}
	{#if data.offsetNotice === 'restored'}<Notice tone="success">{m.offset_notice_restored()}</Notice>{/if}
	<SummaryStrip title={m.ledger_summary()} items={cards} />
	{#if data.summary.pocket && data.summary.pocket.balanceMinor !== null && data.summary.pocket.balanceReportedAt !== null}<p class="muted pocket-balance">{m.ledger_pocket_balance({ name: data.summary.pocket.name, date: fmtDate(new Date(Date.parse(data.summary.pocket.balanceReportedAt) + 7 * 3600000).toISOString().slice(0, 10)) })} <strong class="tabular-nums font-semibold">{fmtMoney(data.summary.pocket.balanceMinor)}</strong></p>{/if}
	<FilterBar selection={data.selection} options={{ ...data.filterOptions, projects: data.projectOptions }} counts={data.summary.counts} needsActionCount={data.summary.needsActionCount} />
	{#if data.entries.length > 0}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex (Scrollable table needs keyboard access.) -->
		<div class="panel"><div class="table-scroll" tabindex="0" role="region" aria-label={m.ledger_table_label()}>
			<!-- svelte-ignore a11y_no_redundant_roles (Mobile CSS changes table display.) -->
			<table class="ledger list-table ledger-responsive" role="table" use:stack>
				<caption class="visually-hidden">{m.ledger_table_caption()}</caption>
				<!-- svelte-ignore a11y_no_redundant_roles (Mobile CSS changes table display.) -->
				<thead role="rowgroup"><tr role="row"><th scope="col">{m.ledger_col_date()}</th><th scope="col">{m.ledger_col_counterparty()}</th><th scope="col" class="cell--num">{m.ledger_col_amount()}</th><th scope="col" class="cell--num">{m.ledger_col_balance()}</th><th scope="col">{m.ledger_col_responsible()}</th><th scope="col">{m.ledger_col_status()}</th><th scope="col"><span class="visually-hidden">{m.ledger_col_allocations()}</span></th></tr></thead>
				<!-- svelte-ignore a11y_no_redundant_roles (Mobile CSS changes table display.) -->
				<tbody role="rowgroup">
					{#each data.entries as entry (entry.id)}
						<MobileRow tone={entry.tone}>
							<td class="cell--nowrap entry-date">{ledgerDate(entry.date)}<span class="cell__sub">{entry.pocketName}</span>{#if entry.time}<span class="cell__sub">{entry.time}</span>{/if}</td>
							<td class="row-identity entry-name"><a href="{base}/{entry.id}">{entry.counterparty.name}</a>{#if entry.bankId}<span class="cell__sub">{entry.bankId}</span>{/if}</td>
							<td class="cell--num entry-amount" class:amount--in={entry.amountMinor > 0} class:amount--out={entry.amountMinor < 0}>{entry.amountMinor > 0 ? '+' : ''}{fmtMoney(entry.amountMinor)}</td>
							<td class="cell--num entry-balance">{entry.balanceMinor === null ? '—' : fmtMoney(entry.balanceMinor)}</td>
							<td class="entry-owner"><OwnerChip members={entry.responsibles} /></td>
							<td class="entry-status">{#if entry.ignored}<StatusBadge status="muted" label={m.ledger_status_ignored()} />{:else}<StatusBadge status={entry.status} />{#if entry.review.state === 'pending_review' && entry.review.firstReviewerName}<span class="cell__sub">{m.ledger_waiting_on({ name: entry.review.firstReviewerName + (entry.review.eligibleReviewerCount > 1 ? ` +${entry.review.eligibleReviewerCount - 1}` : '') })}</span>{:else if entry.review.state === 'no_eligible_reviewer'}<span class="cell__sub">{m.ledger_no_reviewer()}</span>{/if}{#if entry.suppressed}<span class="cell__sub">{m.ledger_suppressed()}</span>{/if}{/if}</td>
							<td class="entry-expand"><Button variant="ghost" size="icon-sm" class="row-expand" aria-label={m.ledger_allocations_for({ name: entry.counterparty.name })} aria-expanded={expanded.includes(entry.id)} aria-controls={`allocations-${entry.id}`} onclick={() => expanded = expanded.includes(entry.id) ? expanded.filter(id => id !== entry.id) : [...expanded, entry.id]}><Icon name="chevron" size={16} /></Button></td>
						</MobileRow>
						{#if expanded.includes(entry.id)}
							<!-- svelte-ignore a11y_no_redundant_roles (Mobile CSS changes table display.) -->
							<tr role="row" class="list-detail" id={`allocations-${entry.id}`}><td colspan="7">
								<ul class="allocation-list" aria-label={m.ledger_purpose_allocations()}>
									{#each entry.allocations as allocation (allocation.purposeId)}
										<li><a href="/org/{slug}/purposes/{allocation.purposeId}">{allocation.purposeName}</a><span class="cell--num">{fmtMoney(allocation.amountMinor)}</span><StatusBadge status={allocation.status} /><AvatarStack members={allocation.responsibles} /></li>
									{:else}<li><span class="muted">{m.ledger_no_purpose()}</span>{#if data.canDocument}<Button variant="outline" size="sm" href="{base}/{entry.id}">{m.ledger_assign_purpose()}</Button>{/if}</li>{/each}
								</ul>
								{#if entry.unallocatedMinor > 0}<p class="unallocated">{m.ledger_unallocated({ amount: fmtMoney(entry.unallocatedMinor) })}</p>{/if}
							</td></tr>
						{/if}
					{/each}
				</tbody>
			</table>
		</div></div>
	{:else}
		<div class="panel">
			{#if !filtered}<Empty icon="ledger" title={m.ledger_empty_title()}>{#if data.canImport}<Button href="/org/{slug}/imports"><Icon name="imports" size={16} />{m.ledger_empty_import()}</Button>{/if}</Empty>
			{:else}<Empty icon="filter" title={m.ledger_no_match_title()}><Button variant="outline" href={base}>{m.ledger_show_all()}</Button></Empty>{/if}
		</div>
	{/if}
	<Pagination page={data.page} pageCount={data.pageCount} total={data.total} label={m.ledger_pages_label()} />
	{#if data.canApprove}
		<OffsetIgnoreDialog bind:open={ignoreOpen} csrfToken={data.shell.csrfToken} action="?/ignoreOffset" candidates={data.ignorableTxns} />
	{/if}
</OrgShell>
