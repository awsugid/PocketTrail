<script lang="ts">
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import Select from '#lib/components/ui/FormSelect.svelte';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import { submit } from '#lib/forms.ts';
	import { stack } from '#lib/table.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
</script>

<svelte:head>
	<title>{data.item.name} · {data.shell.org.name}</title>
</svelte:head>

<OrgShell {...data.shell} active="inventory">
	<PageHead
		title={data.item.name + (data.item.variant ? ` — ${data.item.variant}` : '')}
		icon="inventory"
		back={{ href: `/org/${data.shell.org.slug}/inventory`, label: m.nav_inventory() }}
	/>

	{#if data.message}<Notice tone="success">{data.message}</Notice>{/if}
	{#if data.item.archived}<Notice>{m.inventory_detail_archived_notice()}</Notice>{/if}

	<div class="stack">
		<div class="detail-grid">
			<section class="panel" aria-labelledby="stock-now-heading">
				<div class="panel__head">
					<Icon name="inventory" size={16} /><h2 id="stock-now-heading">{m.inventory_detail_in_stock()}</h2>
					<span class="count">{m.inventory_detail_total({ qty: data.totalQty })}</span>
				</div>
				{#if data.levels.length === 0}
					<Empty icon="inventory" title={m.inventory_detail_none_in_stock()} inline />
				{:else}
					<dl class="panel__body facts">
						{#each data.levels as level (level.locationName)}
							<dt>{level.locationName}</dt>
							<dd><strong>{level.qty}</strong></dd>
						{/each}
					</dl>
				{/if}
			</section>

			{#if data.can.updateStock && !data.item.archived}
				<section class="panel" aria-labelledby="stock-change-heading">
					<div class="panel__head"><Icon name="history" size={16} /><h2 id="stock-change-heading">{m.inventory_detail_stock_change()}</h2></div>
					<div class="panel__body">
						<form method="POST" action="?/updateStock" class="form" use:submit={{ reset: true }}>
							<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
							<input type="hidden" name="item_id" value={data.item.id} />
							<div class="form-grid">
								<div class="field field--wide">
									<Label for="stock-location">{m.inventory_field_location()}</Label>
									<Select id="stock-location" name="location_id" items={data.locations.map((location) => ({ value: String(location.id), label: location.name }))} required />
								</div>
								<div class="field">
									<Label for="stock-direction">{m.inventory_field_direction()}</Label>
									<Select id="stock-direction" name="direction" items={[{ value: 'add', label: m.inventory_direction_add() }, { value: 'remove', label: m.inventory_direction_remove() }]} value="add" required />
								</div>
								<div class="field">
									<Label for="stock-quantity">{m.inventory_field_quantity()}</Label>
									<Input class="" id="stock-quantity" name="quantity" type="number" min="1" step="1" required />
								</div>
								<div class="field field--wide">
									<Label for="stock-reason">{m.inventory_field_reason()} <span class="req" aria-hidden="true">*</span></Label>
									<Input class="" id="stock-reason" name="reason" required />
								</div>
							</div>
							<div class="form-actions">
								<Button class="" type="submit" variant="default"><Icon name="check" size={16} />{m.inventory_record()}</Button>
							</div>
						</form>
					</div>
				</section>
			{/if}
		</div>

		{#if data.can.updateStock}
			<section class="panel" aria-labelledby="edit-item-heading">
				<div class="panel__head"><Icon name="inventory" size={16} /><h2 id="edit-item-heading">{m.inventory_detail_item_details()}</h2></div>
				<div class="panel__body stack">
					{#if data.item.archived}
						<form method="POST" action="?/restoreItem" use:submit>
							<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
							<Button class="" type="submit" variant="outline">{m.inventory_detail_restore_item()}</Button>
						</form>
					{:else}
						<form method="POST" action="?/saveItem" class="form" use:submit>
							<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
							<div class="form-grid">
								<div class="field">
									<Label for="edit-item-name">{m.inventory_field_name()} <span class="req" aria-hidden="true">*</span></Label>
									<Input class="" id="edit-item-name" name="name" value={data.item.name} maxlength={100} required />
								</div>
								<div class="field">
									<Label for="edit-item-variant">{m.inventory_field_variant()}</Label>
									<Input class="" id="edit-item-variant" name="variant" value={data.item.variant} maxlength={100} />
								</div>
							</div>
							<div class="form-actions"><Button class="" type="submit" variant="default"><Icon name="check" size={16} />{m.inventory_detail_save_item()}</Button></div>
						</form>
						<form method="POST" action="?/archiveItem" use:submit={{ confirm: m.inventory_archive_confirm({ name: data.item.name }), confirmLabel: m.inventory_archive() }}>
							<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
							<Button class="" type="submit" variant="destructive">{m.inventory_detail_archive_item()}</Button>
						</form>
					{/if}
				</div>
			</section>
		{/if}

		<section class="panel" aria-labelledby="history-heading">
			<div class="panel__head"><Icon name="history" size={16} /><h2 id="history-heading">{m.inventory_detail_history()}</h2></div>
		{#if data.movements.length === 0}
			<Empty icon="history" title={m.inventory_detail_no_history()} inline />
		{:else}
			<div class="table-scroll">
				<table class="ledger stack" use:stack>
					<caption class="visually-hidden">{m.inventory_detail_history_caption()}</caption>
					<thead>
						<tr>
							<th scope="col">{m.inventory_detail_col_when()}</th>
							<th scope="col">{m.inventory_detail_col_who()}</th>
							<th scope="col">{m.inventory_detail_col_location()}</th>
							<th scope="col" class="cell--num">{m.inventory_detail_col_change()}</th>
							<th scope="col" class="cell--num">{m.inventory_detail_col_result()}</th>
							<th scope="col">{m.inventory_detail_col_reason()}</th>
						</tr>
					</thead>
					<tbody>
						{#each data.movements as movement (movement.id)}
							<tr>
								<td class="cell--nowrap" data-label={m.inventory_detail_col_when()}>{movement.atLabel}</td>
								<td data-label={m.inventory_detail_col_who()}>{movement.memberName}</td>
								<td data-label={m.inventory_detail_col_location()}>{movement.locationName}</td>
								<td class="cell--num" data-label={m.inventory_detail_col_change()} class:amount--in={movement.delta > 0}>{movement.delta > 0 ? `+${movement.delta}` : movement.delta}</td>
								<td class="cell--num" data-label={m.inventory_detail_col_result()}>{movement.resultQty}</td>
								<td data-label={m.inventory_detail_col_reason()}>{movement.reason}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
		</section>
	</div>
</OrgShell>
