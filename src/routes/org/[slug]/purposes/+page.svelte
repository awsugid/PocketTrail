<script lang="ts">
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { fmtMoney, fmtDate } from '#lib/fmt.ts';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import Select from '#lib/components/ui/FormSelect.svelte';
	import AvatarStack from '#lib/components/list/AvatarStack.svelte';
	import FilterBar from '#lib/components/list/FilterBar.svelte';
	import SummaryStrip from '#lib/components/list/SummaryStrip.svelte';
 import OwnerChip from '#lib/components/list/OwnerChip.svelte';
 import { stack } from '#lib/table.ts';
	import Pagination from '#lib/components/list/Pagination.svelte';
	import StatusBadge from '#lib/components/list/StatusBadge.svelte';
	import { statuses, type Status } from '#lib/components/list/helpers.ts';
	import { submit, unsavedGuard } from '#lib/forms.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const slug = $derived(data.shell.org.slug);
	const base = $derived(`/org/${slug}/purposes`);
	let kind = $state('expense');
	let expanded = $state<number[]>([]);
	const filtered = $derived(Object.entries(data.selection).some(([key, value]) => key !== 'page' && (Array.isArray(value) ? value.length > 0 : value !== null && value !== '')));
	const cards = $derived([
 { label: 'Total allocated', value: fmtMoney(data.summary.totalAllocatedMinor) },
 { label: 'Needs details', value: data.summary.byStatus.needs_details },
 { label: 'In review', value: data.summary.byStatus.pending_review }
 ]);
 const counts = $derived({ needsMyAction: data.summary.needsActionCount, all: Object.values(data.summary.byStatus).reduce((sum,n) => sum+n,0), needsDetails: data.summary.byStatus.needs_details, inReview: data.summary.byStatus.pending_review, approved: data.summary.byStatus.approved, changesRequested: data.summary.byStatus.changes_requested, complete: data.summary.byStatus.complete });
</script>

<svelte:head><title>Purposes · {data.shell.org.name}</title></svelte:head>

<OrgShell {...data.shell} active="purposes">
	<PageHead title="Purposes" icon="tag" />
	<SummaryStrip title="Matching purposes" items={cards} />
	<FilterBar selection={data.selection} options={{ ...data.filterOptions, projects: data.projectOptions }} needsActionCount={data.summary.needsActionCount} {counts} purposes />
	{#if data.entries.length > 0}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex (Scrollable table needs keyboard access.) -->
		<div class="panel"><div class="table-scroll" tabindex="0" role="region" aria-label="Purposes table">
			<table class="ledger list-table stack" use:stack>
				<caption class="visually-hidden">Purposes with total allocated, transactions, responsible members, and status</caption>
				<thead><tr><th scope="col"><span class="visually-hidden">Allocated transactions</span></th><th scope="col">Purpose</th><th scope="col" class="cell--num">Total allocated</th><th scope="col" class="cell--num">Transactions</th><th scope="col">Responsible</th><th scope="col">{m.projects_label()}</th><th scope="col">Status</th></tr></thead>
				<tbody>
					{#each data.entries as entry (entry.id)}
						{@const project = data.projectOfPurpose[entry.id]}
						<tr data-tone={entry.tone}>
							<td><Button variant="ghost" size="icon-sm" class="row-expand" aria-label={`Transactions for ${entry.name}`} aria-expanded={expanded.includes(entry.id)} aria-controls={`transactions-${entry.id}`} onclick={() => expanded = expanded.includes(entry.id) ? expanded.filter(id => id !== entry.id) : [...expanded, entry.id]}><Icon name="chevron" size={16} /></Button></td>
							<td data-label="Purpose" class="row-identity"><a href={entry.url}>{entry.name}</a><span class="cell__sub">{entry.kindLabel}</span></td>
							<td data-label="Total allocated" class="cell--num">{fmtMoney(entry.totalAllocatedMinor)}</td>
							<td data-label="Transactions" class="cell--num">{entry.allocationCount}</td>
							<td data-label="Owner"><OwnerChip members={entry.responsibles} /></td>
							<td data-label={m.projects_label()}>{#if project}<a class="chip project-chip" href="/org/{slug}/projects/{project.id}">{project.name}</a>{:else}<span class="muted">—</span>{/if}</td>
							<td data-label="Status"><StatusBadge status={entry.status} /></td>
						</tr>
						{#if expanded.includes(entry.id)}
							<tr class="list-detail" id={`transactions-${entry.id}`}><td colspan="7">
								<ul class="allocation-list" aria-label="Allocated transactions">
									{#each entry.transactions as transaction (transaction.id)}
										<li><span class="cell--nowrap">{fmtDate(transaction.date)}</span><div><a href="/org/{slug}/transactions/{transaction.id}">{transaction.counterparty}</a>{#if transaction.bankId}<span class="cell__sub">{transaction.bankId}</span>{/if}</div><span class="cell--num">{fmtMoney(transaction.allocatedMinor)}</span><StatusBadge status={transaction.status} /></li>
									{:else}<li class="muted">No allocated transactions</li>{/each}
								</ul>
							</td></tr>
						{/if}
					{/each}
				</tbody>
			</table>
		</div></div>
	{:else}
		<div class="panel">
			{#if filtered}<Empty icon="filter" title="No matching purposes"><a class="btn" href={base}>Show all</a></Empty>
			{:else}<Empty icon="tag" title="No purposes yet">{#if data.canCreate}<p class="muted">Add one below, or allocate straight from a transaction.</p>{/if}</Empty>{/if}
		</div>
	{/if}
	<Pagination page={data.page} pageCount={data.pageCount} total={data.total} label="Purpose pages" />

	{#if data.canCreate}
		<section class="panel" aria-labelledby="new-purpose-heading">
			<div class="panel__head"><Icon name="plus" size={16} /><h2 id="new-purpose-heading">New purpose</h2></div>
			<div class="panel__body">
				<form method="POST" action="?/create" class="form form--inline" use:submit use:unsavedGuard>
					<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
					<div class="field"><Label for="purpose-name">Name</Label><Input class="" id="purpose-name" name="name" required maxlength={300} placeholder="Food for June meetup" /></div>
					<div class="field"><Label for="purpose-kind">Records</Label><Select id="purpose-kind" name="kind" items={[{ value: 'expense', label: 'Expense' }, { value: 'income', label: 'Income' }]} bind:value={kind} required /></div>
					<Button class="" type="submit" variant="default"><Icon name="plus" size={16} />Add purpose</Button>
				</form>
			</div>
		</section>
	{/if}
</OrgShell>

<style>
	.project-chip {
		min-height: 24px;
		padding: 0 8px;
		font-size: 12px;
		white-space: nowrap;
	}
</style>
