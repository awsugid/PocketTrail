<script lang="ts">
	import SearchIcon from '@lucide/svelte/icons/search';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import { fmtDate, fmtMoney } from '#lib/fmt.ts';
	import { submit } from '#lib/forms.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { IgnorableTransactionOption } from '#lib/server/txns/offsets.ts';

	interface Props {
		open: boolean;
		csrfToken: string;
		action: string;
		candidates: IgnorableTransactionOption[];
		pinnedTxnId?: number | null;
	}

	let { open = $bindable(false), csrfToken, action, candidates, pinnedTxnId = null }: Props = $props();

	let selectedIds = $state<number[]>([]);
	let query = $state('');
	let reason = $state('');

	$effect(() => {
		if (open) {
			selectedIds = pinnedTxnId ? [pinnedTxnId] : [];
			query = '';
			reason = '';
		}
	});

	const selectedRows = $derived(candidates.filter((c) => selectedIds.includes(c.transactionId)));
	const sumMinor = $derived(selectedRows.reduce((s, r) => s + r.amountMinor, 0));
	const hasIn = $derived(selectedRows.some((r) => r.amountMinor > 0));
	const hasOut = $derived(selectedRows.some((r) => r.amountMinor < 0));
	const balanced = $derived(selectedRows.length >= 2 && hasIn && hasOut && sumMinor === 0);

	const visibleCandidates = $derived.by(() => {
		const q = query.trim().toLowerCase();
		const matching = q === ''
			? candidates
			: candidates.filter((c) => {
				const absIdr = String(Math.round(Math.abs(c.amountMinor) / 100));
				const hay = [
					c.counterpartyDisplay.name,
					c.counterparty,
					c.pocketName,
					c.date,
					fmtDate(c.date),
					fmtMoney(Math.abs(c.amountMinor)),
					absIdr
				].join(' ').toLowerCase();
				return hay.includes(q);
			});
		const needed = sumMinor !== 0 ? -sumMinor : null;
		return [...matching].sort((a, b) => {
			const aSel = selectedIds.includes(a.transactionId) ? 0 : 1;
			const bSel = selectedIds.includes(b.transactionId) ? 0 : 1;
			if (aSel !== bSel) return aSel - bSel;
			if (needed !== null) {
				const aExact = a.amountMinor === needed ? 0 : 1;
				const bExact = b.amountMinor === needed ? 0 : 1;
				if (aExact !== bExact) return aExact - bExact;
			}
			return 0;
		});
	});

	function toggle(id: number) {
		if (pinnedTxnId === id) return;
		selectedIds = selectedIds.includes(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id];
	}

	const fmtSigned = (minor: number) => (minor > 0 ? `+${fmtMoney(minor)}` : fmtMoney(minor));
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-xl" data-offset-ignore-dialog>
		<Dialog.Header>
			<Dialog.Title>{m.offset_dialog_title()}</Dialog.Title>
			<Dialog.Description>{m.offset_dialog_hint()}</Dialog.Description>
		</Dialog.Header>

		{#if candidates.length < 2}
			<div class="stack">
				<Empty inline icon="ledger" title={m.offset_none_eligible()} />
				<div class="form-actions">
					<Button type="button" variant="ghost" onclick={() => (open = false)}>{m.confirm_cancel()}</Button>
				</div>
			</div>
		{:else}
			<form method="POST" {action} class="form" use:submit data-offset-ignore-form>
				<input type="hidden" name="csrf_token" value={csrfToken} />
				{#each selectedIds as id (id)}
					<input type="hidden" name="transaction_id" value={id} />
				{/each}

				<div class="offset-summary" class:offset-summary--balanced={balanced} data-offset-summary>
					<span class="offset-summary__count">{m.offset_selected_count({ count: selectedRows.length })}</span>
					{#if balanced}
						<span class="badge badge--approved">{m.offset_balanced()}</span>
					{:else if selectedRows.length === 0}
						<span class="muted">{m.offset_pick_prompt()}</span>
					{:else}
						<span class="badge badge--needs">{m.offset_need_diff({ amount: fmtSigned(-sumMinor) })}</span>
					{/if}
				</div>

				<div class="field">
					<Label for="offset-search" class="visually-hidden">{m.offset_search_placeholder()}</Label>
					<div class="relative">
						<span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"><SearchIcon size={16} strokeWidth={1.6} aria-hidden="true" /></span>
						<Input
							id="offset-search"
							type="search"
							bind:value={query}
							placeholder={m.offset_search_placeholder()}
							class="pl-9"
							data-offset-search
						/>
					</div>
				</div>

				<div class="offset-list" role="group" aria-label={m.offset_list_label()} data-offset-list>
					{#each visibleCandidates as txn (txn.transactionId)}
						{@const checked = selectedIds.includes(txn.transactionId)}
						{@const pinned = pinnedTxnId === txn.transactionId}
						{@const exactMatch = !checked && sumMinor !== 0 && txn.amountMinor === -sumMinor}
						<label class="offset-row" class:offset-row--selected={checked} data-offset-option={txn.transactionId}>
							<input
								type="checkbox"
								{checked}
								disabled={pinned}
								onchange={() => toggle(txn.transactionId)}
							/>
							<span class="offset-row__main">
								<span class="offset-row__name">
									{txn.counterpartyDisplay.name}
									{#if exactMatch}<span class="badge badge--approved">{m.offset_exact_match()}</span>{/if}
								</span>
								<span class="offset-row__sub">{fmtDate(txn.date)}{#if txn.pocketName} · {txn.pocketName}{/if}</span>
							</span>
							<span class="offset-row__amount {txn.amountMinor > 0 ? 'amount--in' : 'amount--out'}">
								{fmtSigned(txn.amountMinor)}
							</span>
						</label>
					{:else}
						<p class="offset-empty muted">{m.offset_search_empty()}</p>
					{/each}
				</div>

				<div class="field">
					<Label for="offset-reason">{m.offset_reason_label()} <span class="req" aria-hidden="true">*</span></Label>
					<Input
						id="offset-reason"
						name="reason"
						required
						maxlength={2000}
						placeholder={m.offset_reason_placeholder()}
						bind:value={reason}
					/>
				</div>

				<div class="form-actions">
					<Button type="submit" variant="default" disabled={!balanced || reason.trim() === ''} data-offset-submit>
						<Icon name="check" size={16} />{m.offset_submit()}
					</Button>
					<Button type="button" variant="ghost" onclick={() => (open = false)}>{m.confirm_cancel()}</Button>
				</div>
			</form>
		{/if}
	</Dialog.Content>
</Dialog.Root>

<style>
	.offset-summary {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 8px 12px;
		border: 1px solid var(--border);
		border-radius: var(--radius-control);
		background: var(--surface-2);
		font-size: 13px;
	}
	.offset-summary--balanced {
		border-color: var(--success);
	}
	.offset-summary__count { font-weight: 500; font-variant-numeric: tabular-nums; }
	.offset-list {
		display: flex;
		flex-direction: column;
		max-height: 256px;
		overflow-y: auto;
		border: 1px solid var(--border);
		border-radius: var(--radius-control);
		background: var(--surface);
	}
	.offset-row {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 8px 12px;
		border-bottom: 1px solid var(--border);
		cursor: pointer;
		transition: background-color 140ms var(--ease);
	}
	.offset-row:last-child { border-bottom: 0; }
	.offset-row:hover { background: var(--surface-2); }
	.offset-row--selected { background: var(--surface-2); }
	.offset-row__main { display: flex; flex: 1; min-width: 0; flex-direction: column; gap: 4px; }
	.offset-row__name { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-weight: 500; }
	.offset-row__sub { color: var(--text-secondary); font-size: 12px; }
	.offset-row__amount { font-variant-numeric: tabular-nums; font-weight: 600; white-space: nowrap; }
	.offset-empty { padding: 16px; text-align: center; margin: 0; }
</style>
