<script lang="ts">
	import { tick } from 'svelte';
	import * as Popover from '#lib/components/ui/popover/index.ts';
	import * as Command from '#lib/components/ui/command/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import Icon from '#lib/components/Icon.svelte';
	import FormSelect from '#lib/components/ui/FormSelect.svelte';
	import { enhanced } from '#lib/controls.svelte.ts';
	import { fmtDate, fmtMoney } from '#lib/fmt.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { LinkableTransactionOption, PoolDirection } from '#lib/server/projects/reconcile.ts';

	interface Props {
		id: string;
		name: string;
		transactions: LinkableTransactionOption[];
		value?: string;
		required?: boolean;
	}

	let { id, name, transactions, value = $bindable(''), required = false }: Props = $props();

	let open = $state(false);
	let search = $state('');
	let trigger = $state<HTMLButtonElement>(null!);
	let searchInput = $state<HTMLInputElement>(null!);

	const fmtSigned = (kind: PoolDirection, minor: number) =>
		minor === 0 ? fmtMoney(0) : kind === 'income' ? `+${fmtMoney(minor)}` : `-${fmtMoney(minor)}`;

	const selected = $derived(transactions.find((t) => String(t.transactionId) === value) ?? null);
	const fallbackItems = $derived(
		transactions.map((t) => ({
			value: String(t.transactionId),
			label: `${fmtDate(t.date)} · ${t.counterpartyDisplay.name} · ${fmtSigned(t.kind, t.availableMinor)}`
		}))
	);

	function keywordsFor(txn: LinkableTransactionOption): string[] {
		const wholeIdr = String(Math.round(txn.availableMinor / 100));
		return [
			txn.counterpartyDisplay.name,
			txn.counterparty,
			txn.pocketName,
			txn.date,
			fmtDate(txn.date),
			fmtMoney(txn.availableMinor),
			fmtSigned(txn.kind, txn.availableMinor),
			wholeIdr,
			txn.kind
		].filter((s) => s !== '');
	}

	function pick(txnId: number) {
		value = String(txnId);
		open = false;
		void tick().then(() => {
			trigger?.focus();
			trigger?.dispatchEvent(new Event('change', { bubbles: true }));
		});
	}
</script>

{#if !enhanced.on}
	<FormSelect {id} {name} {required} placeholder={m.projects_pool_txn_choose()} items={fallbackItems} bind:value />
{:else}
	<span class="txn-picker">
		<input class="visually-hidden" tabindex="-1" aria-hidden="true" {name} {required} {value} />
		<Popover.Root bind:open onOpenChange={(next) => { if (next) search = ''; }}>
			<Popover.Trigger bind:ref={trigger} {id}>
				{#snippet child({ props })}
					<Button
						{...props}
						type="button"
						variant="outline"
						role="combobox"
						aria-expanded={open}
						class="h-auto min-h-9 w-full min-w-0 justify-between gap-2 text-left font-normal"
						data-txn-picker
					>
						{#if selected}
							<span class="txn-trigger-label">
								<span class="truncate">{fmtDate(selected.date)} · {selected.counterpartyDisplay.name}</span>
								<span class="txn-amount {selected.kind === 'income' ? 'amount--in' : 'amount--out'}">
									{fmtSigned(selected.kind, selected.availableMinor)}
								</span>
							</span>
						{:else}
							<span class="truncate text-muted-foreground">{m.projects_pool_txn_choose()}</span>
						{/if}
						<Icon name="caret" size={16} class="shrink-0 text-muted-foreground" />
					</Button>
				{/snippet}
			</Popover.Trigger>
			<Popover.Content
				align="start"
				sideOffset={4}
				collisionPadding={8}
				portalProps={{ disabled: true }}
				class="w-(--bits-popover-anchor-width) min-w-72 max-w-[calc(100vw-2rem)] p-0"
				onOpenAutoFocus={(event) => { event.preventDefault(); searchInput?.focus(); }}
			>
				<Command.Root>
					<Command.Input
						bind:ref={searchInput}
						bind:value={search}
						placeholder={m.projects_pool_txn_search()}
						aria-label={m.projects_pool_txn_search()}
						data-txn-search
					/>
					<Command.List class="max-h-64">
						<Command.Empty>{m.projects_pool_txn_empty()}</Command.Empty>
						<Command.Group>
							{#each transactions as txn (txn.transactionId)}
								{@const checked = String(txn.transactionId) === value}
								<Command.Item
									value={String(txn.transactionId)}
									keywords={keywordsFor(txn)}
									data-checked={checked}
									data-txn-option={txn.transactionId}
									onSelect={() => pick(txn.transactionId)}
								>
									<span class="txn-option">
										<span class="txn-option__main">
											<span class="txn-option__name">{txn.counterpartyDisplay.name}</span>
											<span class="txn-option__sub">{fmtDate(txn.date)}{#if txn.pocketName} · {txn.pocketName}{/if}</span>
										</span>
										<span class="txn-option__right">
											<span class="txn-amount {txn.kind === 'income' ? 'amount--in' : 'amount--out'}">
												{fmtSigned(txn.kind, txn.availableMinor)}
											</span>
											{#if checked}<Icon name="check" size={14} class="text-muted-foreground" />{/if}
										</span>
									</span>
								</Command.Item>
							{/each}
						</Command.Group>
					</Command.List>
				</Command.Root>
			</Popover.Content>
		</Popover.Root>
	</span>
{/if}

<style>
	.txn-picker { display: block; min-width: 0; }
	.txn-trigger-label { display: flex; min-width: 0; flex: 1; align-items: center; justify-content: space-between; gap: 8px; }
	.txn-option { display: flex; width: 100%; min-width: 0; align-items: center; justify-content: space-between; gap: 12px; }
	.txn-option__main { display: flex; min-width: 0; flex: 1; flex-direction: column; }
	.txn-option__name { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.txn-option__sub { color: var(--text-secondary); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.txn-option__right { display: inline-flex; flex-shrink: 0; align-items: center; gap: 8px; }
	.txn-amount { font-variant-numeric: tabular-nums; font-weight: 500; white-space: nowrap; }
</style>
