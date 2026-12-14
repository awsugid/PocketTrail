<script lang="ts">
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { fmtMoney, fmtDate } from '#lib/fmt.ts';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import Select from '#lib/components/ui/FormSelect.svelte';
	import MoneyInput from '#lib/components/ui/MoneyInput.svelte';
	import FilterBar from '#lib/components/list/FilterBar.svelte';
	import SummaryStrip from '#lib/components/list/SummaryStrip.svelte';
	import OwnerChip from '#lib/components/list/OwnerChip.svelte';
	import { stack } from '#lib/table.ts';
	import Pagination from '#lib/components/list/Pagination.svelte';
	import StatusBadge from '#lib/components/list/StatusBadge.svelte';
	import { enhanced } from '#lib/controls.svelte.ts';
	import { submit, unsavedGuard } from '#lib/forms.ts';
	import * as m from '#lib/paraglide/messages.js';
	import { page } from '$app/state';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const slug = $derived(data.shell.org.slug);
	const base = $derived(`/org/${slug}/purposes`);
	let createOpen = $state(page.url.searchParams.get('new') === '1');
	let kind = $state('expense');
	let projectId = $state('');
	let expanded = $state<number[]>([]);
	const filtered = $derived(Object.entries(data.selection).some(([key, value]) => key !== 'page' && (Array.isArray(value) ? value.length > 0 : value !== null && value !== '')));
	const cards = $derived([
		{ label: m.purposes_card_total(), value: fmtMoney(data.summary.totalAllocatedMinor) },
		{ label: m.purposes_card_needs(), value: data.summary.byStatus.needs_details },
		{ label: m.purposes_card_review(), value: data.summary.byStatus.pending_review }
	]);
	const counts = $derived({ needsMyAction: data.summary.needsActionCount, all: Object.values(data.summary.byStatus).reduce((sum, n) => sum + n, 0), needsDetails: data.summary.byStatus.needs_details, inReview: data.summary.byStatus.pending_review, approved: data.summary.byStatus.approved, changesRequested: data.summary.byStatus.changes_requested, complete: data.summary.byStatus.complete });

	function openCreateDialog() {
		kind = data.kind ?? 'expense';
		projectId = '';
		createOpen = true;
	}
</script>

<svelte:head><title>{m.nav_purposes()} · {data.shell.org.name}</title></svelte:head>

{#snippet createForm(mode: 'dialog' | 'nojs')}
	<form method="POST" action="?/create" class="form" use:submit use:unsavedGuard>
		<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
		<div class="field">
			<Label for="purpose-name-{mode}">{m.purposes_field_name()}</Label>
			<Input id="purpose-name-{mode}" name="name" required maxlength={300} placeholder={m.purposes_placeholder_name()} />
		</div>
		<div class="field">
			<Label for="purpose-kind-{mode}">{m.purposes_field_kind()}</Label>
			<Select id="purpose-kind-{mode}" name="kind" items={[{ value: 'expense', label: m.projects_kind_expense() }, { value: 'income', label: m.projects_kind_income() }]} bind:value={kind} required />
		</div>
		<div class="field">
			<Label for="purpose-amount-{mode}">{m.projects_purpose_amount_label()}</Label>
			<MoneyInput id="purpose-amount-{mode}" name="expected_amount" required />
			<p class="hint">{m.projects_purpose_amount_hint()}</p>
		</div>
		{#if data.canManageProjects && data.projectOptions.length > 0}
			<div class="field">
				<Label for="purpose-project-{mode}">{m.projects_label()}</Label>
				<Select
					id="purpose-project-{mode}"
					name="project_id"
					items={[{ value: '', label: m.projects_purpose_none() }, ...data.projectOptions.map((project) => ({ value: String(project.id), label: project.name }))]}
					bind:value={projectId}
				/>
			</div>
		{/if}
		<div class="form-actions">
			<Button type="submit" variant="default"><Icon name="plus" size={16} />{m.purposes_add()}</Button>
			{#if mode === 'dialog'}
				<Button type="button" variant="ghost" onclick={() => (createOpen = false)}>{m.confirm_cancel()}</Button>
			{/if}
		</div>
	</form>
{/snippet}

<OrgShell {...data.shell} active="purposes">
	<PageHead title={m.nav_purposes()} icon="tag">
		{#snippet actions()}
			{#if data.canCreate}
				<Button type="button" variant="default" onclick={openCreateDialog}>
					<Icon name="plus" size={16} />{m.purposes_add()}
				</Button>
			{/if}
		{/snippet}
	</PageHead>
	<SummaryStrip title={m.purposes_summary_title()} items={cards} />
	<FilterBar selection={data.selection} options={{ ...data.filterOptions, projects: data.projectOptions }} needsActionCount={data.summary.needsActionCount} {counts} purposes />
	{#if data.entries.length > 0}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex (Scrollable table needs keyboard access.) -->
		<div class="panel"><div class="table-scroll" tabindex="0" role="region" aria-label={m.purposes_table_label()}>
			<table class="ledger list-table stack" use:stack>
				<caption class="visually-hidden">{m.purposes_table_caption()}</caption>
				<thead><tr><th scope="col"><span class="visually-hidden">{m.purposes_col_allocated()}</span></th><th scope="col">{m.purposes_col_purpose()}</th><th scope="col" class="cell--num">{m.purposes_card_total()}</th><th scope="col" class="cell--num">{m.purposes_col_transactions()}</th><th scope="col">{m.purposes_col_responsible()}</th><th scope="col">{m.projects_label()}</th><th scope="col">{m.purposes_col_status()}</th></tr></thead>
				<tbody>
					{#each data.entries as entry (entry.id)}
						{@const project = data.projectOfPurpose[entry.id]}
						<tr data-tone={entry.tone}>
							<td><Button variant="ghost" size="icon-sm" class="row-expand" aria-label={m.purposes_expand_aria({ name: entry.name })} aria-expanded={expanded.includes(entry.id)} aria-controls={`transactions-${entry.id}`} onclick={() => expanded = expanded.includes(entry.id) ? expanded.filter(id => id !== entry.id) : [...expanded, entry.id]}><Icon name="chevron" size={16} /></Button></td>
							<td data-label={m.purposes_col_purpose()} class="row-identity"><a href={entry.url}>{entry.name}</a><span class="cell__sub">{entry.kind === 'income' ? m.projects_kind_income() : m.projects_kind_expense()}</span></td>
							<td data-label={m.purposes_card_total()} class="cell--num">{fmtMoney(entry.totalAllocatedMinor)}</td>
							<td data-label={m.purposes_col_transactions()} class="cell--num">{entry.allocationCount}</td>
							<td data-label={m.purposes_col_responsible()}><OwnerChip members={entry.responsibles} /></td>
							<td data-label={m.projects_label()}>{#if project}<a class="project-link" href="/org/{slug}/projects/{project.id}">{project.name}</a>{:else}<span class="muted">—</span>{/if}</td>
							<td data-label={m.purposes_col_status()}><StatusBadge status={entry.status} /></td>
						</tr>
						{#if expanded.includes(entry.id)}
							<tr class="list-detail" id={`transactions-${entry.id}`}><td colspan="7">
								<ul class="allocation-list" aria-label={m.purposes_col_allocated()}>
									{#each entry.transactions as transaction (transaction.id)}
										<li><span class="cell--nowrap">{fmtDate(transaction.date)}</span><div><a href="/org/{slug}/transactions/{transaction.id}">{transaction.counterparty}</a>{#if transaction.bankId}<span class="cell__sub">{transaction.bankId}</span>{/if}</div><span class="cell--num">{fmtMoney(transaction.allocatedMinor)}</span><StatusBadge status={transaction.status} /></li>
									{:else}<li class="muted">{m.purposes_no_allocated()}</li>{/each}
								</ul>
							</td></tr>
						{/if}
					{/each}
				</tbody>
			</table>
		</div></div>
	{:else}
		<div class="panel">
			{#if filtered}<Empty icon="filter" title={m.purposes_empty_filtered()}><Button href={base} variant="outline">{m.purposes_show_all()}</Button></Empty>
			{:else}<Empty icon="tag" title={m.purposes_empty()}>{#if data.canCreate}<p class="muted">{m.purposes_empty_hint()}</p>{/if}</Empty>{/if}
		</div>
	{/if}
	<Pagination page={data.page} pageCount={data.pageCount} total={data.total} label={m.purposes_pages_label()} />

	{#if data.canCreate}
		{#if enhanced.on}
			<Dialog.Root bind:open={createOpen} onOpenChange={(open) => { if (open) { kind = data.kind ?? 'expense'; projectId = ''; } }}>
				<Dialog.Content class="sm:max-w-md" data-create-purpose>
					<Dialog.Header>
						<Dialog.Title>{m.purposes_new_heading()}</Dialog.Title>
					</Dialog.Header>
					{@render createForm('dialog')}
				</Dialog.Content>
			</Dialog.Root>
		{/if}
		<noscript>
			<section class="panel" id="new-purpose" aria-labelledby="new-purpose-heading">
				<div class="panel__head"><Icon name="plus" size={16} /><h2 id="new-purpose-heading">{m.purposes_new_heading()}</h2></div>
				<div class="panel__body">
					{@render createForm('nojs')}
				</div>
			</section>
		</noscript>
	{/if}
</OrgShell>

<style>
	.project-link {
		display: inline-flex;
		align-items: center;
		min-height: 24px;
		padding: 0 8px;
		border: 1px solid var(--border);
		border-radius: var(--radius-badge);
		background: var(--surface-2);
		color: var(--text);
		font-size: 12px;
		font-weight: 500;
		text-decoration: none;
		white-space: nowrap;
		transition: background-color 120ms var(--ease), border-color 120ms var(--ease);
	}
	.project-link:hover {
		background: var(--neutral-bg);
		border-color: var(--border-strong);
		text-decoration: none;
	}
</style>
