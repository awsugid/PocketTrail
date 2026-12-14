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
	import * as m from '#lib/paraglide/messages.js';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const slug = $derived(data.shell.org.slug);
</script>

<svelte:head>
	<title>{m.nav_inventory()} · {data.shell.org.name}</title>
</svelte:head>

<OrgShell {...data.shell} active="inventory">
	<PageHead title={m.nav_inventory()} icon="inventory">
		{#snippet actions()}
			{#if data.can.updateStock && !data.showArchived}
				<Button href="#stock-change" class="inventory-primary"><Icon name="plus" size={16} />{m.inventory_adjust_stock()}</Button>
			{/if}
		{/snippet}
	</PageHead>

	{#if data.message}<Notice tone="success">{data.message}</Notice>{/if}

	<nav class="chips" aria-label={m.inventory_status_label()}>
		<a class="chip" href="/org/{slug}/inventory" aria-current={!data.showArchived ? 'true' : undefined}>{m.inventory_tab_active()}</a>
		<a class="chip" href="/org/{slug}/inventory?archived=1" aria-current={data.showArchived ? 'true' : undefined}>{m.inventory_archived()}</a>
	</nav>

	<div class="stack">
		<section class="panel" aria-labelledby="items-heading">
			<div class="panel__head inventory-head">
				<Icon name="inventory" size={16} />
				<h2 id="items-heading">{m.inventory_items_heading()}</h2>
				<span class="count">{data.items.length}</span>
				{#if data.can.updateStock && !data.showArchived}
					<Button href="#item-form" variant="outline" size="sm" class="ml-auto"><Icon name="plus" size={14} />{m.inventory_new_item()}</Button>
				{/if}
			</div>
			{#if data.items.length === 0}
				<Empty icon="inventory" title={data.showArchived ? m.inventory_empty_archived_items() : m.inventory_empty_items()} inline />
			{:else}
				<ul class="inventory-list">
					{#each data.items as item (item.id)}
						<li class="inventory-item">
							<div class="inventory-item__top">
								<div class="inventory-item__identity">
									<div class="inventory-item__title">
										<a class="inventory-item__name" href="/org/{slug}/inventory/{item.id}">{item.name}</a>
										{#if item.variant}<span class="badge badge--muted">{item.variant}</span>{/if}
										{#if item.archived}<span class="badge badge--muted">{m.inventory_archived()}</span>{/if}
									</div>
									<p class="inventory-item__summary">{item.levels.length === 1 ? m.inventory_summary_one({ qty: item.totalQty, count: item.levels.length }) : m.inventory_summary_other({ qty: item.totalQty, count: item.levels.length })}</p>
								</div>
								{#if data.can.updateStock && !item.archived}
									<Button href="/org/{slug}/inventory?adjust={item.id}#stock-change" variant="outline" size="sm" class="inventory-item__action" aria-label={m.inventory_adjust_aria({ name: item.name + (item.variant ? ` (${item.variant})` : '') })}>
										{m.inventory_adjust_stock()}
									</Button>
								{/if}
							</div>
							{#if item.levels.length > 0}
								<ul class="inventory-holdings" aria-label={m.inventory_holdings_label()}>
									{#each item.levels as level (level.locationId)}
										<li>
											<span class="inventory-holdings__location">{level.locationName}</span>
											<strong>{level.qty === 1 ? m.inventory_units_one({ qty: level.qty }) : m.inventory_units_other({ qty: level.qty })}</strong>
										</li>
									{/each}
								</ul>
							{:else}
								<p class="muted inventory-item__empty">{m.inventory_no_stock()}</p>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</section>

		<section class="panel" aria-labelledby="locations-heading">
			<div class="panel__head inventory-head">
				<Icon name="org" size={16} />
				<h2 id="locations-heading">{m.inventory_locations_heading()}</h2>
				<span class="count">{data.managedLocations.length}</span>
				{#if data.can.updateStock && !data.showArchived}
					<Button href="#location-form" variant="outline" size="sm" class="ml-auto"><Icon name="plus" size={14} />{m.inventory_new_location()}</Button>
				{/if}
			</div>
			{#if data.managedLocations.length === 0}
				<Empty icon="org" title={data.showArchived ? m.inventory_empty_archived_locations() : m.inventory_empty_locations()} inline />
			{:else}
				<ul class="rows">
					{#each data.managedLocations as location (location.id)}
						<li>
							<div class="rows__main">
								<strong>{location.name}</strong>
								{#if location.archivedAt !== null}<span class="badge badge--muted">{m.inventory_archived()}</span>{/if}
								{#if data.can.updateStock && location.archivedAt === null}
									<details class="fold location-edit">
										<summary aria-label={m.inventory_edit_location_for({ name: location.name })}>{m.inventory_edit_location()}</summary>
										<form method="POST" action="?/saveLocation" class="form" use:submit>
											<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
											<input type="hidden" name="id" value={location.id} />
											<div class="field">
												<Label for="location-name-{location.id}">{m.inventory_field_name()}</Label>
												<Input id="location-name-{location.id}" name="name" value={location.name} maxlength={100} required />
											</div>
											<div class="form-actions"><Button type="submit" variant="outline" size="sm"><Icon name="check" size={14} />{m.inventory_save_location()}</Button></div>
										</form>
									</details>
								{/if}
							</div>
							{#if data.can.updateStock}
								{#if location.archivedAt !== null}
									<form method="POST" action="?/restoreLocation" use:submit>
										<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
										<input type="hidden" name="id" value={location.id} />
										<Button type="submit" variant="outline" size="sm" aria-label={m.inventory_restore_for({ name: location.name })}>{m.inventory_restore()}</Button>
									</form>
								{:else}
									<form method="POST" action="?/archiveLocation" use:submit={{ confirm: m.inventory_archive_confirm({ name: location.name }), confirmLabel: m.inventory_archive() }}>
										<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
										<input type="hidden" name="id" value={location.id} />
										<Button type="submit" variant="destructive" size="sm" aria-label={m.inventory_archive_for({ name: location.name })}>{m.inventory_archive()}</Button>
									</form>
								{/if}
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</section>

		{#if data.can.updateStock && !data.showArchived}
			<div class="two-up">
				<section class="panel" id="stock-change" aria-labelledby="stock-heading">
					<div class="panel__head"><Icon name="history" size={16} /><h2 id="stock-heading">{m.inventory_adjust_stock()}</h2></div>
					<div class="panel__body">
						<form method="POST" action="?/updateStock" class="form" use:submit={{ reset: true }}>
							<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
							<div class="field">
								<Label for="stock-item">{m.inventory_field_item()}</Label>
								{#key data.selectedItemId}
									<Select
										id="stock-item"
										name="item_id"
										value={data.selectedItemId ? String(data.selectedItemId) : ''}
										items={data.stockItems.map((item) => ({ value: String(item.id), label: item.name + (item.variant ? ` — ${item.variant}` : '') }))}
										required
									/>
								{/key}
							</div>
							<div class="field">
								<Label for="stock-location">{m.inventory_field_location()}</Label>
								<Select id="stock-location" name="location_id" items={data.locations.map((location) => ({ value: String(location.id), label: location.name }))} required />
							</div>
							<div class="form-grid">
								<div class="field">
									<Label for="stock-direction">{m.inventory_field_direction()}</Label>
									<Select id="stock-direction" name="direction" items={[{ value: 'add', label: m.inventory_direction_add() }, { value: 'remove', label: m.inventory_direction_remove() }]} value="add" required />
								</div>
								<div class="field">
									<Label for="stock-quantity">{m.inventory_field_quantity()}</Label>
									<Input id="stock-quantity" name="quantity" type="number" min="1" step="1" required />
								</div>
							</div>
							<div class="field">
								<Label for="stock-reason">{m.inventory_field_reason()} <span class="req" aria-hidden="true">*</span></Label>
								<Input id="stock-reason" name="reason" required />
							</div>
							<div class="form-actions">
								<Button type="submit" variant="default"><Icon name="check" size={16} />{m.inventory_record()}</Button>
							</div>
						</form>
					</div>
				</section>

				<div class="stack">
					<section class="panel" id="item-form" aria-labelledby="item-heading">
						<div class="panel__head"><Icon name="plus" size={16} /><h2 id="item-heading">{m.inventory_new_item()}</h2></div>
						<div class="panel__body">
							<form method="POST" action="?/addItem" class="form" use:submit={{ reset: true }}>
								<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
								<div class="form-grid">
									<div class="field">
										<Label for="item-name">{m.inventory_field_name()} <span class="req" aria-hidden="true">*</span></Label>
										<Input id="item-name" name="name" maxlength={100} required />
									</div>
									<div class="field">
										<Label for="item-variant">{m.inventory_field_variant()}</Label>
										<Input id="item-variant" name="variant" maxlength={100} placeholder={m.inventory_placeholder_variant()} />
									</div>
								</div>
								<div class="form-actions">
									<Button type="submit" variant="outline"><Icon name="plus" size={16} />{m.inventory_add_item()}</Button>
								</div>
							</form>
						</div>
					</section>

					<section class="panel" id="location-form" aria-labelledby="location-heading">
						<div class="panel__head"><Icon name="org" size={16} /><h2 id="location-heading">{m.inventory_new_location()}</h2></div>
						<div class="panel__body">
							<form method="POST" action="?/addLocation" class="form" use:submit={{ reset: true }}>
								<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
								<div class="field">
									<Label for="location-name">{m.inventory_field_name()} <span class="req" aria-hidden="true">*</span></Label>
									<Input id="location-name" name="name" maxlength={100} required placeholder={m.inventory_placeholder_location()} />
								</div>
								<div class="form-actions">
									<Button type="submit" variant="outline"><Icon name="plus" size={16} />{m.inventory_add_location()}</Button>
								</div>
							</form>
						</div>
					</section>
				</div>
			</div>
		{/if}
	</div>
</OrgShell>

<style>
	.inventory-head { flex-wrap: wrap; }
	.inventory-head :global(.count) { margin-left: 0; }
	.inventory-list { list-style: none; margin: 0; padding: 0; }
	.inventory-item { padding: 16px; border-top: 1px solid var(--border); }
	.inventory-item:first-child { border-top: 0; }
	.inventory-item__top { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px 16px; }
	.inventory-item__identity { min-width: 0; }
	.inventory-item__title { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
	.inventory-item__name { font-weight: 600; text-decoration: none; }
	.inventory-item__name:hover { text-decoration: underline; }
	.inventory-item__summary { color: var(--text-secondary); font-size: 13px; margin: 4px 0 0; font-variant-numeric: tabular-nums; }
	.inventory-holdings { list-style: none; display: grid; gap: 4px; padding: 12px 0 0; margin: 12px 0 0; border-top: 1px solid var(--border); }
	.inventory-holdings li { display: flex; justify-content: space-between; gap: 12px; font-size: 13px; font-variant-numeric: tabular-nums; }
	.inventory-holdings__location { color: var(--text-secondary); }
	.inventory-holdings strong { font-weight: 600; }
	.inventory-item__empty { margin: 12px 0 0; padding-top: 12px; border-top: 1px solid var(--border); font-size: 13px; }
	.location-edit { margin-top: 4px; }
	.location-edit summary { font-size: 13px; }
	@media (max-width: 640px) {
		:global(.inventory-primary) { width: 100%; }
		.inventory-item__top { flex-direction: column; gap: 12px; }
		:global(.inventory-item__action) { width: 100%; }
	}
</style>
