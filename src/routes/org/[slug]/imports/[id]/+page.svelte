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
	import * as m from '#lib/paraglide/messages.js';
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
		if (status === 'imported') return data.preview ? m.import_item_will_import() : m.import_item_imported();
		if (status === 'duplicate_unchanged') return data.preview ? m.import_item_skip() : m.import_item_unchanged();
		if (status === 'conflict') return m.import_item_conflict();
		if (status === 'needs_review') return m.import_item_needs_review();
		return status;
	}
</script>

<svelte:head>
	<title>{data.preview ? m.import_review_title() : m.import_batch_title()} · {data.shell.org.name}</title>
</svelte:head>

<OrgShell {...data.shell} active="imports">
	<PageHead title={data.preview ? m.import_review_title() : m.import_batch_title()} icon="imports" back={{ href: base, label: m.import_choose_pdf() }}>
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
				<Icon name="check" size={12} />{data.preview ? m.import_stat_new({ count: counts.imported ?? 0 }) : m.import_stat_imported({ count: counts.imported ?? 0 })}
			</span>
			<span class="badge badge--muted">
				<Icon name="info" size={12} />{m.import_stat_unchanged({ count: counts.duplicate_unchanged ?? 0 })}
			</span>
			<span class="badge badge--{(counts.conflict ?? 0) > 0 ? 'changes' : 'muted'}">
				<Icon name="alert" size={12} />{m.import_stat_conflicts({ count: counts.conflict ?? 0 })}
			</span>
			<span class="badge badge--{(counts.needs_review ?? 0) > 0 ? 'needs' : 'muted'}">
				<Icon name="alert" size={12} />{m.import_stat_review({ count: counts.needs_review ?? 0 })}
			</span>
		</div>
	{/if}

	{#if data.warnings.length > 0}
		<Notice tone={data.blockingWarnings ? 'danger' : 'warning'}>
			<strong>{data.blockingWarnings ? m.import_warn_blocking() : m.import_warn_notes()}</strong>
			<ul>
				{#each data.warnings as warning, index (index)}<li>{warning}</li>{/each}
			</ul>
		</Notice>
	{/if}

	{#if data.ownerRequired}
		<Notice tone="danger">
			{m.import_owner_before()}<a href="/org/{data.shell.org.slug}/settings/pockets">{m.new_no_pocket_link()}</a>{m.import_owner_after()}
		</Notice>
	{/if}

	{#if data.items.length === 0}
		<div class="panel">
			<Empty icon="imports" title={m.import_no_rows()} inline />
		</div>
	{:else if data.preview}
		<div class="stack preview-groups" aria-label={m.import_groups_label()}>
			<section class="panel" aria-labelledby="group-new-heading">
				<div class="panel__head">
					<Icon name="check" size={16} />
					<h2 id="group-new-heading">{m.import_group_new({ count: counts.imported ?? newItems.length })}</h2>
					<span class="group-sub">{m.import_group_new_sub()}</span>
				</div>
				{#if newItems.length === 0}
					<div class="panel__body"><p class="muted group-empty">{m.import_group_new_empty()}</p></div>
				{:else}
					<div class="table-scroll">
						<table class="ledger stack" use:stack>
							<caption class="visually-hidden">{m.import_caption_new()}</caption>
							<thead>
								<tr>
									<th scope="col">{m.ledger_col_counterparty()}</th>
									<th scope="col">{m.ledger_col_date()}</th>
									<th scope="col" class="cell--num">{m.ledger_col_amount()}</th>
									<th scope="col">{m.ledger_col_responsible()}</th>
									<th scope="col">{m.import_col_result()}</th>
									<th scope="col">{m.import_col_message()}</th>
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
										<td class="cell--nowrap" data-label={m.ledger_col_date()}>{fmtDateTime(item.date, item.time)}</td>
										<td class="cell--num" data-label={m.ledger_col_amount()}>{item.amountLabel}</td>
										<td data-label={m.ledger_col_responsible()}>{item.responsibleName ?? m.import_unassigned()}</td>
										<td class="cell--nowrap" data-label={m.import_col_result()}>
											<span class="badge badge--{badgeTone(item.status)}">
												<Icon name={badgeIcon(item.status)} size={12} />{badgeLabel(item.status)}
											</span>
										</td>
										<td data-label={m.import_col_message()}>{item.message || '—'}</td>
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
					<h2 id="group-attention-heading">{m.import_group_attention({ count: conflicts })}</h2>
					<span class="group-sub">{conflicts > 0 ? m.import_group_attention_sub() : m.import_group_attention_none()}</span>
				</div>
				{#if attentionItems.length > 0}
					<div class="table-scroll">
						<table class="ledger stack" use:stack>
							<caption class="visually-hidden">{m.import_caption_attention()}</caption>
							<thead>
								<tr>
									<th scope="col">{m.ledger_col_counterparty()}</th>
									<th scope="col">{m.ledger_col_date()}</th>
									<th scope="col" class="cell--num">{m.ledger_col_amount()}</th>
									<th scope="col">{m.import_col_result()}</th>
									<th scope="col">{m.import_col_message()}</th>
									<th scope="col"><span class="visually-hidden">{m.import_col_transaction()}</span></th>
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
										<td class="cell--nowrap" data-label={m.ledger_col_date()}>{fmtDateTime(item.date, item.time)}</td>
										<td class="cell--num" data-label={m.ledger_col_amount()}>{item.amountLabel}</td>
										<td class="cell--nowrap" data-label={m.import_col_result()}>
											<span class="badge badge--{badgeTone(item.status)}">
												<Icon name={badgeIcon(item.status)} size={12} />{badgeLabel(item.status)}
											</span>
										</td>
										<td data-label={m.import_col_message()}>{item.message || '—'}</td>
										<td class="cell--nowrap">
											{#if item.transactionId}
												<a href="/org/{data.shell.org.slug}/transactions/{item.transactionId}">{m.import_open()}<span class="visually-hidden"> {m.import_open_hidden()}</span></a>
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
					<span class="review-fold__title">{m.import_match_title({ count: data.possibleManualMatches.length })}</span>
					<span class="review-fold__sub">{m.import_match_sub()}</span>
				</summary>
				<div class="review-fold__body">
					{#if data.possibleManualMatches.length === 0}
						<p class="muted group-empty">{m.import_match_empty()}</p>
					{:else}
						<ul class="match-list">
							{#each data.possibleManualMatches as match (match.key)}
								<li class="match-item">
									<div>
										<strong>{match.counterparty}</strong>
										<span class="match-item__meta">{match.itemDate} · {match.amountLabel}</span>
										<p class="match-item__manual">
											{m.import_match_manual({ counterparty: match.manualCounterparty, date: match.manualDate, amount: match.manualAmountLabel })}
										</p>
									</div>
									<Button variant="outline" size="sm" href="/org/{data.shell.org.slug}/transactions/{match.transactionId}">{m.import_match_compare()}</Button>
								</li>
							{/each}
						</ul>
					{/if}
				</div>
			</details>

			<details class="panel fold review-fold">
				<summary>
					<span class="review-fold__title">{m.import_exists_title({ count: counts.duplicate_unchanged ?? unchangedItems.length })}</span>
					<span class="review-fold__sub">{m.import_exists_sub()}</span>
				</summary>
				<div class="review-fold__body">
					{#if unchangedItems.length === 0}
						<p class="muted group-empty">{m.import_exists_empty()}</p>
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
					<caption class="visually-hidden">{m.import_caption_all()}</caption>
					<thead>
						<tr>
							<th scope="col">{m.ledger_col_counterparty()}</th>
							<th scope="col" class="cell--num">{m.ledger_col_amount()}</th>
							<th scope="col">{m.ledger_col_responsible()}</th>
							<th scope="col">{m.import_col_result()}</th>
							<th scope="col">{m.import_col_message()}</th>
							<th scope="col"><span class="visually-hidden">{m.import_col_transaction()}</span></th>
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
								<td class="cell--num" data-label={m.ledger_col_amount()}>{item.amountLabel}</td>
								<td data-label={m.ledger_col_responsible()}>{item.responsibleName ?? m.import_unassigned()}</td>
								<td class="cell--nowrap" data-label={m.import_col_result()}>
									<span class="badge badge--{badgeTone(item.status)}">
										<Icon name={badgeIcon(item.status)} size={12} />{badgeLabel(item.status)}
									</span>
								</td>
								<td data-label={m.import_col_message()}>{item.message || '—'}</td>
								<td class="cell--nowrap">
									{#if item.transactionId}
										<a href="/org/{data.shell.org.slug}/transactions/{item.transactionId}">{m.import_open()}<span class="visually-hidden"> {m.import_open_hidden()}</span></a>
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
						<Icon name="check" size={16} />{(importedCount === 1 ? m.import_confirm_one : m.import_confirm_other)({ count: importedCount })}
					</Button>
				</form>
				<span class="muted">{m.import_confirm_note()}</span>
			{:else}
				<Icon name="alert" size={16} />
				<span>{m.import_confirm_blocked()}</span>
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
