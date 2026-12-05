<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import { fmtDateTime } from '#lib/fmt.ts';
	import Empty from '#lib/components/Empty.svelte';
	import Icon, { type IconName } from '#lib/components/Icon.svelte';
	import ImportStepper from '#lib/components/imports/ImportStepper.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import { submit } from '#lib/forms.ts';
	import { stack } from '#lib/table.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const base = $derived(`/org/${data.shell.org.slug}/imports`);
	const counts = $derived(data.batch.counts);
	const hasResult =
		$derived(counts.imported !== undefined || counts.duplicate_unchanged !== undefined || counts.conflict !== undefined);
	const newItems = $derived(data.items.filter((item) => item.status === 'imported'));
	const unchangedItems = $derived(data.items.filter((item) => item.status === 'duplicate_unchanged'));
	const attentionItems = $derived(data.items.filter((item) => item.status !== 'imported' && item.status !== 'duplicate_unchanged'));
	const importedCount = $derived(counts.imported ?? newItems.length);
	const conflicts = $derived((counts.conflict ?? 0) + (counts.needs_review ?? 0));

	function badgeTone(status: string): string {
		if (status === 'imported') return 'approved';
		if (status === 'duplicate_unchanged') return 'muted';
		if (status === 'conflict') return 'changes';
		if (status === 'needs_review') return 'needs';
		return 'muted';
	}
	function badgeIcon(status: string): IconName {
		if (status === 'imported') return 'check';
		if (status === 'conflict' || status === 'needs_review') return 'alert';
		return 'info';
	}
	function badgeLabel(status: string): string {
		if (status === 'imported') return data.preview ? 'Will import' : 'Imported';
		if (status === 'duplicate_unchanged') return data.preview ? 'Skip (unchanged)' : 'Unchanged';
		if (status === 'conflict') return 'Conflict';
		if (status === 'needs_review') return 'Needs review';
		return status;
	}
</script>

<svelte:head>
	<title>{data.preview ? 'Review transactions' : 'Import batch'} · {data.shell.org.name}</title>
</svelte:head>

<OrgShell {...data.shell} active="imports">
	<PageHead title={data.preview ? 'Review transactions' : 'Import batch'} icon="imports" back={{ href: base, label: 'Choose PDF' }}>
		{#snippet meta()}
			<span>#{data.batch.id}</span>
			<span>{data.pocketName}</span>
			<span>{data.batch.createdAtLabel}</span>
			<span>{data.batch.byName}</span>
		{/snippet}
	</PageHead>
	<ImportStepper step={data.preview ? 2 : 3} />

	{#if hasResult}
		<div class="stats" role="status">
			<span class="badge badge--{(counts.imported ?? 0) > 0 ? 'approved' : 'muted'}">
				<Icon name="check" size={12} />{counts.imported ?? 0} {data.preview ? 'new' : 'imported'}
			</span>
			<span class="badge badge--muted">
				<Icon name="info" size={12} />{counts.duplicate_unchanged ?? 0} unchanged
			</span>
			<span class="badge badge--{(counts.conflict ?? 0) > 0 ? 'changes' : 'muted'}">
				<Icon name="alert" size={12} />{counts.conflict ?? 0} conflicts
			</span>
			<span class="badge badge--{(counts.needs_review ?? 0) > 0 ? 'needs' : 'muted'}">
				<Icon name="alert" size={12} />{counts.needs_review ?? 0} to review
			</span>
		</div>
	{/if}

	{#if data.warnings.length > 0}
		<Notice tone={data.blockingWarnings ? 'danger' : 'warning'}>
			<strong>{data.blockingWarnings ? 'Resolve before confirming' : 'Extraction notes'}</strong>
			<ul>
				{#each data.warnings as warning, index (index)}<li>{warning}</li>{/each}
			</ul>
		</Notice>
	{/if}

	{#if data.ownerRequired}
		<Notice tone="danger">
			This pocket has no active owner. Set one in <a href="/org/{data.shell.org.slug}/settings/pockets">Settings › Pockets</a>, then stage again.
		</Notice>
	{/if}

	{#if data.items.length === 0}
		<div class="panel">
			<Empty icon="imports" title="No importable rows" inline />
		</div>
	{:else if data.preview}
		<div class="stack preview-groups" aria-label="Preview groups">
			<section class="panel" aria-labelledby="group-new-heading">
				<div class="panel__head">
					<Icon name="check" size={16} />
					<h2 id="group-new-heading">New ({counts.imported ?? newItems.length})</h2>
					<span class="group-sub">Will be added to the ledger on confirmation</span>
				</div>
				{#if newItems.length === 0}
					<div class="panel__body"><p class="muted group-empty">No new movements in this statement.</p></div>
				{:else}
					<div class="table-scroll">
						<table class="ledger stack" use:stack>
							<caption class="visually-hidden">New statement entries to import</caption>
							<thead>
								<tr>
									<th scope="col">Counterparty</th>
									<th scope="col">Date</th>
									<th scope="col" class="cell--num">Amount</th>
									<th scope="col">Responsible</th>
									<th scope="col">Result</th>
									<th scope="col">Message</th>
								</tr>
							</thead>
							<tbody>
								{#each newItems as item, index (index)}
									<tr>
										<td class="row-identity">
											<strong>{item.counterpartyDisplay.name}</strong>
											{#if item.counterpartyDisplay.bankAccount}
												<span class="cell__sub">{item.counterpartyDisplay.bankAccount}</span>
											{/if}
											<span class="cell__sub mono">{item.bankId || '—'}</span>
										</td>
										<td class="cell--nowrap" data-label="Date">{fmtDateTime(item.date, item.time)}</td>
										<td class="cell--num" data-label="Amount">{item.amountLabel}</td>
										<td data-label="Responsible">{item.responsibleName ?? 'Unassigned'}</td>
										<td class="cell--nowrap" data-label="Result">
											<span class="badge badge--{badgeTone(item.status)}">
												<Icon name={badgeIcon(item.status)} size={12} />{badgeLabel(item.status)}
											</span>
										</td>
										<td data-label="Message">{item.message || '—'}</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{/if}
			</section>

			<section class="panel" aria-labelledby="group-attention-heading">
				<div class="panel__head">
					<Icon name="alert" size={16} />
					<h2 id="group-attention-heading">Needs attention ({conflicts})</h2>
					<span class="group-sub">{conflicts > 0 ? 'Conflicts or rows missing a bank ID are never overwritten' : 'No conflicts or missing IDs'}</span>
				</div>
				{#if attentionItems.length > 0}
					<div class="table-scroll">
						<table class="ledger stack" use:stack>
							<caption class="visually-hidden">Statement entries needing attention</caption>
							<thead>
								<tr>
									<th scope="col">Counterparty</th>
									<th scope="col">Date</th>
									<th scope="col" class="cell--num">Amount</th>
									<th scope="col">Result</th>
									<th scope="col">Message</th>
									<th scope="col"><span class="visually-hidden">Transaction</span></th>
								</tr>
							</thead>
							<tbody>
								{#each attentionItems as item, index (index)}
									<tr>
										<td class="row-identity">
											<strong>{item.counterpartyDisplay.name}</strong>
											{#if item.counterpartyDisplay.bankAccount}
												<span class="cell__sub">{item.counterpartyDisplay.bankAccount}</span>
											{/if}
											<span class="cell__sub mono">{item.bankId || '—'}</span>
										</td>
										<td class="cell--nowrap" data-label="Date">{fmtDateTime(item.date, item.time)}</td>
										<td class="cell--num" data-label="Amount">{item.amountLabel}</td>
										<td class="cell--nowrap" data-label="Result">
											<span class="badge badge--{badgeTone(item.status)}">
												<Icon name={badgeIcon(item.status)} size={12} />{badgeLabel(item.status)}
											</span>
										</td>
										<td data-label="Message">{item.message || '—'}</td>
										<td class="cell--nowrap">
											{#if item.transactionId}
												<a href="/org/{data.shell.org.slug}/transactions/{item.transactionId}">Open<span class="visually-hidden"> transaction</span></a>
											{/if}
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{/if}
			</section>

			<details class="panel fold review-fold" open={data.possibleManualMatches.length > 0}>
				<summary>
					<span class="review-fold__title">Possible manual match ({data.possibleManualMatches.length})</span>
					<span class="review-fold__sub">Same pocket, matching amount, within 1 day</span>
				</summary>
				<div class="review-fold__body">
					{#if data.possibleManualMatches.length === 0}
						<p class="muted group-empty">No likely manual matches were found.</p>
					{:else}
						<ul class="match-list">
							{#each data.possibleManualMatches as match (match.key)}
								<li class="match-item">
									<div>
										<strong>{match.counterparty}</strong>
										<span class="match-item__meta">{match.itemDate} · {match.amountLabel}</span>
										<p class="match-item__manual">
											Manual entry: {match.manualCounterparty} · {match.manualDate} · {match.manualAmountLabel}
										</p>
									</div>
									<a class="btn btn--sm" href="/org/{data.shell.org.slug}/transactions/{match.transactionId}">Compare entry</a>
								</li>
							{/each}
						</ul>
					{/if}
				</div>
			</details>

			<details class="panel fold review-fold">
				<summary>
					<span class="review-fold__title">Already in ledger ({counts.duplicate_unchanged ?? unchangedItems.length})</span>
					<span class="review-fold__sub">Exact bank matches will be skipped</span>
				</summary>
				<div class="review-fold__body">
					{#if unchangedItems.length === 0}
						<p class="muted group-empty">No rows in this statement are already in the ledger.</p>
					{:else}
						<ul class="review-rows">
							{#each unchangedItems as item, index (index)}
								<li>
									<div class="review-rows__main">
										<strong>{item.counterpartyDisplay.name}</strong>
										<span class="muted">{fmtDateTime(item.date, item.time)} · {item.amountLabel}</span>
									</div>
									<span class="badge badge--muted">
										<Icon name="info" size={12} />{badgeLabel(item.status)}
									</span>
								</li>
							{/each}
						</ul>
					{/if}
				</div>
			</details>
		</div>
	{:else}
		<div class="panel">
			<div class="table-scroll">
				<table class="ledger stack" use:stack>
					<caption class="visually-hidden">Statement entries and how each was handled</caption>
					<thead>
						<tr>
							<th scope="col">Counterparty</th>
							<th scope="col" class="cell--num">Amount</th>
							<th scope="col">Responsible</th>
							<th scope="col">Result</th>
							<th scope="col">Message</th>
							<th scope="col"><span class="visually-hidden">Transaction</span></th>
						</tr>
					</thead>
					<tbody>
						{#each data.items as item, index (index)}
							<tr>
								<td class="row-identity">
									<strong>{item.counterpartyDisplay.name}</strong>
									{#if item.counterpartyDisplay.bankAccount}
										<span class="cell__sub">{item.counterpartyDisplay.bankAccount}</span>
									{/if}
									<span class="cell__sub mono">{item.bankId || '—'}</span>
								</td>
								<td class="cell--num" data-label="Amount">{item.amountLabel}</td>
								<td data-label="Responsible">{item.responsibleName ?? 'Unassigned'}</td>
								<td class="cell--nowrap" data-label="Result">
									<span class="badge badge--{badgeTone(item.status)}">
										<Icon name={badgeIcon(item.status)} size={12} />{badgeLabel(item.status)}
									</span>
								</td>
								<td data-label="Message">{item.message || '—'}</td>
								<td class="cell--nowrap">
									{#if item.transactionId}
										<a href="/org/{data.shell.org.slug}/transactions/{item.transactionId}">Open<span class="visually-hidden"> transaction</span></a>
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</div>
	{/if}

	{#if data.preview && data.canConfirm}
		<div class="sticky-bar">
			{#if data.ready}
				<form method="POST" action="?/confirm" use:submit>
					<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
					<Button class="" type="submit" variant="default">
						<Icon name="check" size={16} />Import {importedCount} new {importedCount === 1 ? 'transaction' : 'transactions'}
					</Button>
				</form>
				<span class="muted">Only the new movements above are recorded.</span>
			{:else}
				<Icon name="alert" size={16} />
				<span>Confirmation is blocked until the notes above are resolved.</span>
			{/if}
		</div>
	{/if}
</OrgShell>

<style>
	.group-sub {
		margin-left: auto;
		color: var(--text-secondary);
		font-size: 13px;
	}
	.group-empty {
		margin: 0;
		font-size: 13px;
	}
	.review-fold summary {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 12px 16px;
		margin: 0;
		color: var(--text);
		font-weight: 600;
	}
	.review-fold[open] summary {
		margin: 0;
		border-bottom: 1px solid var(--border);
	}
	.review-fold__title {
		font-size: 15px;
		font-weight: 650;
	}
	.review-fold__sub {
		margin-left: auto;
		color: var(--text-secondary);
		font-size: 13px;
		font-weight: 400;
	}
	.review-fold__body {
		padding: 12px 16px;
	}
	.review-rows,
	.match-list {
		list-style: none;
		padding: 0;
		margin: 0;
	}
	.review-rows li,
	.match-item {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 10px 0;
	}
	.review-rows li + li,
	.match-item + .match-item {
		border-top: 1px solid var(--border);
	}
	.review-rows__main {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.match-item__meta {
		margin-left: 8px;
		color: var(--text-secondary);
		font-size: 13px;
		font-variant-numeric: tabular-nums;
	}
	.match-item__manual {
		margin: 4px 0 0;
		color: var(--text-secondary);
		font-size: 13px;
	}
	@media (max-width: 640px) {
		.group-sub,
		.review-fold__sub {
			display: none;
		}
		.review-rows li,
		.match-item {
			flex-direction: column;
			align-items: flex-start;
		}
	}
</style>
