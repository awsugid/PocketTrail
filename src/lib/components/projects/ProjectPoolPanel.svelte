<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import MoneyInput from '#lib/components/ui/MoneyInput.svelte';
	import Select from '#lib/components/ui/FormSelect.svelte';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import { fmtDate, fmtMoney } from '#lib/fmt.ts';
	import { submit } from '#lib/forms.ts';
	import { stack } from '#lib/table.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type {
		AutoAllocateMode,
		DirectionPlan,
		LinkableTransactionOption,
		PoolDirection,
		ProjectPoolSummary
	} from '#lib/server/projects/reconcile.ts';

	interface Props {
		csrfToken: string;
		slug: string;
		pool: ProjectPoolSummary;
		linkableTxns: LinkableTransactionOption[];
		canPool: boolean;
		allocatedNotice: { allocations: number; transactions: number } | null;
	}

	let { csrfToken, slug, pool, linkableTxns, canPool, allocatedNotice }: Props = $props();

	let linkOpen = $state(false);
	let pickedTxnId = $state('');
	let poolAmount = $state('');
	let previewTarget = $state<{ kind: PoolDirection; mode: AutoAllocateMode } | null>(null);

	const txnSignature = $derived(
		pool.transactions.map((t) => `${t.transactionId}:${t.pooledMinor}:${t.allocatedInProjectMinor}`).join(',')
	);
	$effect.pre(() => {
		void txnSignature;
		linkOpen = false;
		previewTarget = null;
	});

	const fmtSigned = (kind: PoolDirection, minor: number) =>
		minor === 0 ? fmtMoney(0) : kind === 'income' ? `+${fmtMoney(minor)}` : `-${fmtMoney(minor)}`;

	const activePlans = $derived(
		([pool.expense, pool.income] as DirectionPlan[]).filter(
			(plan) => plan.poolRemainingMinor > 0 || plan.purposeRemainingMinor > 0
		)
	);

	const previewPlan = $derived.by(() => {
		if (!previewTarget) return null;
		const dir = previewTarget.kind === 'income' ? pool.income : pool.expense;
		const items = previewTarget.mode === 'exact' ? dir.exactPlan : dir.reconcilePlan;
		return { ...previewTarget, items };
	});

	const txnItems = $derived(
		linkableTxns.map((t) => ({
			value: String(t.transactionId),
			label: `${fmtDate(t.date)} · ${t.counterpartyDisplay.name} · ${fmtSigned(t.kind, t.availableMinor)}`
		}))
	);

	function openLink() {
		pickedTxnId = '';
		poolAmount = '';
		linkOpen = true;
	}
</script>

<section class="panel" aria-labelledby="project-pool-heading" data-project-pool>
	<div class="panel__head">
		<Icon name="imports" size={16} />
		<h2 id="project-pool-heading">{m.projects_pool_heading()}</h2>
		{#if canPool}
			<Button type="button" variant="outline" size="sm" class="ml-auto" onclick={openLink} data-open-link-txn>
				<Icon name="plus" size={14} />{m.projects_pool_link_button()}
			</Button>
		{/if}
	</div>

	<div class="panel__body stack">
		{#if allocatedNotice}
			<Notice tone="success">
				{m.projects_pool_allocated_notice({ allocations: allocatedNotice.allocations, transactions: allocatedNotice.transactions })}
			</Notice>
		{/if}

		{#if activePlans.length > 0}
			<div class="reconcile-list" aria-label={m.projects_pool_reconcile_label()} data-reconcile-bars>
				{#each activePlans as plan (plan.kind)}
					{@const balanced = plan.canReconcileAll}
					<div class="reconcile-row" class:reconcile-row--ready={balanced} data-reconcile-kind={plan.kind}>
						<div class="reconcile-row__info">
							<div class="reconcile-row__head">
								<strong>{plan.kind === 'income' ? m.projects_kind_income() : m.projects_kind_expense()}</strong>
								{#if balanced}
									<span class="badge badge--approved">{m.projects_pool_balanced()}</span>
								{:else if plan.gapMinor < 0}
									<span class="badge badge--needs">{m.projects_pool_need_bank({ amount: fmtMoney(Math.abs(plan.gapMinor)) })}</span>
								{:else}
									<span class="badge badge--needs">{m.projects_pool_need_purposes({ amount: fmtMoney(plan.gapMinor) })}</span>
								{/if}
							</div>
							<p class="hint reconcile-row__totals">
								<span>{m.projects_pool_bank_remaining({ amount: fmtSigned(plan.kind, plan.poolRemainingMinor) })}</span>
								<span aria-hidden="true">·</span>
								<span>{m.projects_pool_purposes_remaining({ amount: fmtSigned(plan.kind, plan.purposeRemainingMinor) })}</span>
							</p>
						</div>
						{#if canPool}
							<div class="reconcile-row__actions">
								{#if plan.canReconcileAll}
									<Button
										type="button"
										variant="default"
										size="sm"
										onclick={() => (previewTarget = { kind: plan.kind, mode: 'reconcile' })}
										data-auto-allocate={plan.kind}
									>
										<Icon name="check" size={14} />{m.projects_pool_auto_button()}
									</Button>
								{:else if plan.canMatchExact}
									<Button
										type="button"
										variant="outline"
										size="sm"
										onclick={() => (previewTarget = { kind: plan.kind, mode: 'exact' })}
										data-match-exact={plan.kind}
									>
										<Icon name="check" size={14} />{m.projects_pool_exact_button({ count: plan.exactPlan.length })}
									</Button>
								{/if}
							</div>
						{/if}
					</div>
				{/each}
			</div>
		{/if}
	</div>

	{#if pool.transactions.length > 0}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex (Scrollable table needs keyboard access.) -->
		<div class="table-scroll" tabindex="0" role="region" aria-label={m.projects_pool_heading()}>
			<table class="ledger list-table stack" use:stack data-pool-table>
				<thead>
					<tr>
						<th scope="col">{m.projects_pool_col_txn()}</th>
						<th scope="col">{m.projects_pool_col_date()}</th>
						<th scope="col" class="cell--num">{m.projects_pool_col_amount()}</th>
						<th scope="col">{m.projects_pool_col_status()}</th>
						{#if canPool}<th scope="col"><span class="visually-hidden">{m.projects_col_actions()}</span></th>{/if}
					</tr>
				</thead>
				<tbody>
					{#each pool.transactions as txn (txn.transactionId)}
						{@const shownAmount = Math.max(txn.pooledMinor, txn.allocatedInProjectMinor)}
						<tr data-pool-txn={txn.transactionId}>
							<td data-label={m.projects_pool_col_txn()} class="row-identity">
								<a href="/org/{slug}/transactions/{txn.transactionId}">{txn.counterpartyDisplay.name}</a>
								{#if txn.pocketName}<span class="cell__sub">{txn.pocketName}</span>{/if}
							</td>
							<td data-label={m.projects_pool_col_date()} class="cell--nowrap">{fmtDate(txn.date)}</td>
							<td data-label={m.projects_pool_col_amount()} class="cell--num {txn.kind === 'income' ? 'amount--in' : 'amount--out'}">
								{fmtSigned(txn.kind, shownAmount)}
							</td>
							<td data-label={m.projects_pool_col_status()}>
								{#if txn.unallocatedPoolMinor === 0}
									<span class="badge badge--approved">{m.projects_pool_status_allocated()}</span>
								{:else}
									<span class="badge badge--info">{m.projects_pool_status_pooled({ amount: fmtMoney(txn.unallocatedPoolMinor) })}</span>
								{/if}
							</td>
							{#if canPool}
								<td class="cell--action">
									{#if txn.inPool}
										<form method="POST" action="?/unlinkTransaction" use:submit>
											<input type="hidden" name="csrf_token" value={csrfToken} />
											<input type="hidden" name="transaction_id" value={txn.transactionId} />
											<Button type="submit" variant="ghost" size="sm" aria-label={m.projects_pool_unlink_aria({ name: txn.counterpartyDisplay.name })}>
												{m.projects_pool_unlink()}
											</Button>
										</form>
									{/if}
								</td>
							{/if}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{:else}
		<Empty inline icon="imports" title={m.projects_pool_empty()} />
	{/if}
</section>

{#if canPool}
	<Dialog.Root bind:open={linkOpen}>
		<Dialog.Content class="sm:max-w-lg" data-link-txn-dialog>
			<Dialog.Header>
				<Dialog.Title>{m.projects_pool_link_title()}</Dialog.Title>
				<Dialog.Description>{m.projects_pool_link_hint()}</Dialog.Description>
			</Dialog.Header>
			{#if linkableTxns.length === 0}
				<div class="stack">
					<Empty inline icon="imports" title={m.projects_pool_none_linkable()} />
					<div class="form-actions">
						<Button type="button" variant="ghost" onclick={() => (linkOpen = false)}>{m.projects_cancel()}</Button>
					</div>
				</div>
			{:else}
				<form method="POST" action="?/linkTransaction" class="form" use:submit data-link-txn-form>
					<input type="hidden" name="csrf_token" value={csrfToken} />
					<div class="field">
						<Label for="pool-txn-select">{m.projects_pool_txn_label()}</Label>
						<Select
							id="pool-txn-select"
							name="transaction_id"
							required
							placeholder={m.projects_pool_txn_choose()}
							items={txnItems}
							bind:value={pickedTxnId}
						/>
					</div>
					<div class="field">
						<Label for="pool-txn-amount">{m.projects_pool_amount_label()}</Label>
						<MoneyInput id="pool-txn-amount" name="amount" bind:value={poolAmount} />
						<p class="hint">{m.projects_pool_amount_hint()}</p>
					</div>
					<div class="form-actions">
						<Button type="submit" variant="default"><Icon name="plus" size={16} />{m.projects_pool_link_submit()}</Button>
						<Button type="button" variant="ghost" onclick={() => (linkOpen = false)}>{m.projects_cancel()}</Button>
					</div>
				</form>
			{/if}
		</Dialog.Content>
	</Dialog.Root>

	<Dialog.Root open={previewPlan !== null} onOpenChange={(open) => { if (!open) previewTarget = null; }}>
		<Dialog.Content class="sm:max-w-lg" data-auto-allocate-dialog>
			{#if previewPlan}
				<Dialog.Header>
					<Dialog.Title>{m.projects_pool_preview_title()}</Dialog.Title>
					<Dialog.Description>{m.projects_pool_preview_hint()}</Dialog.Description>
				</Dialog.Header>
				<ul class="rows preview-rows" data-auto-allocate-preview>
					{#each previewPlan.items as item (`${item.transactionId}-${item.purposeId}`)}
						<li>
							<div class="rows__main">
								<strong>{item.counterparty} → {item.purposeName}</strong>
								<span class="rows__sub">
									{fmtDate(item.date)} ·
									<span class="badge badge--{item.matchKind === 'exact' ? 'approved' : 'info'}">
										{item.matchKind === 'exact' ? m.projects_pool_match_exact() : m.projects_pool_match_pooled()}
									</span>
								</span>
							</div>
							<span class="cell--num {previewPlan.kind === 'income' ? 'amount--in' : 'amount--out'}">
								{fmtSigned(previewPlan.kind, item.amountMinor)}
							</span>
						</li>
					{/each}
				</ul>
				<form method="POST" action="?/autoAllocate" class="form-actions" use:submit>
					<input type="hidden" name="csrf_token" value={csrfToken} />
					<input type="hidden" name="kind" value={previewPlan.kind} />
					<input type="hidden" name="mode" value={previewPlan.mode} />
					<Button type="submit" variant="default" data-confirm-auto-allocate>
						<Icon name="check" size={16} />{m.projects_pool_preview_confirm()}
					</Button>
					<Button type="button" variant="ghost" onclick={() => (previewTarget = null)}>{m.projects_cancel()}</Button>
				</form>
			{/if}
		</Dialog.Content>
	</Dialog.Root>
{/if}

<style>
	.reconcile-list { display: flex; flex-direction: column; gap: 10px; }
	.reconcile-row {
		display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 14px;
		padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius-control); background: var(--surface-2);
	}
	.reconcile-row--ready { border-color: var(--success); background: var(--surface); }
	.reconcile-row__info { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
	.reconcile-row__head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
	.reconcile-row__totals { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; font-variant-numeric: tabular-nums; }
	.reconcile-row__actions { display: flex; flex-wrap: wrap; gap: 8px; }
	.preview-rows { max-height: 280px; overflow-y: auto; border: 1px solid var(--border); border-radius: var(--radius-control); }
</style>
