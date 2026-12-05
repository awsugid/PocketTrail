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
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const slug = $derived(data.shell.org.slug);
</script>

<svelte:head>
	<title>Inventory · {data.shell.org.name}</title>
</svelte:head>

<OrgShell {...data.shell} active="inventory">
	<PageHead title="Inventory" icon="inventory">
		{#snippet actions()}
			{#if data.can.updateStock && !data.showArchived}
				<a class="btn btn--primary inventory-primary" href="#stock-change"><Icon name="plus" size={16} />Adjust stock</a>
			{/if}
		{/snippet}
	</PageHead>

	{#if data.message}<Notice tone="success">{data.message}</Notice>{/if}

	<nav class="chips" aria-label="Inventory status">
		<a class="chip" href="/org/{slug}/inventory" aria-current={!data.showArchived ? 'true' : undefined}>Active</a>
		<a class="chip" href="/org/{slug}/inventory?archived=1" aria-current={data.showArchived ? 'true' : undefined}>Archived</a>
	</nav>

	<div class="stack">
		<section class="panel" aria-labelledby="items-heading">
			<div class="panel__head inventory-head">
				<Icon name="inventory" size={16} />
				<h2 id="items-heading">Items</h2>
				<span class="count">{data.items.length}</span>
				{#if data.can.updateStock && !data.showArchived}
					<a class="btn btn--sm section-add" href="#item-form"><Icon name="plus" size={14} />New item</a>
				{/if}
			</div>
			{#if data.items.length === 0}
				<Empty icon="inventory" title={data.showArchived ? 'No archived items' : 'No items yet'} inline />
			{:else}
				<div class="inventory-cards">
					{#each data.items as item (item.id)}
						<article class="inventory-card">
							<div class="inventory-card__top">
								<div class="inventory-card__identity">
									<div class="inventory-card__title">
										<a class="inventory-card__name" href="/org/{slug}/inventory/{item.id}">{item.name}</a>
										{#if item.variant}<span class="badge badge--muted">{item.variant}</span>{/if}
										{#if item.archived}<span class="badge badge--muted">Archived</span>{/if}
									</div>
									<p class="inventory-card__summary">{item.totalQty} in stock · {item.levels.length} {item.levels.length === 1 ? 'location' : 'locations'}</p>
								</div>
								{#if data.can.updateStock && !item.archived}
									<a class="btn btn--sm inventory-card__action" href="/org/{slug}/inventory?adjust={item.id}#stock-change">
										Adjust stock<span class="visually-hidden"> for {item.name}{item.variant ? ` (${item.variant})` : ''}</span>
									</a>
								{/if}
							</div>
							{#if item.levels.length > 0}
								<ul class="inventory-holdings" aria-label="Holdings by location or holder">
									{#each item.levels as level (level.locationId)}
										<li>
											<span>{level.locationName}</span>
											<strong>{level.qty} {level.qty === 1 ? 'unit' : 'units'}</strong>
										</li>
									{/each}
								</ul>
							{:else}
								<p class="muted inventory-card__empty">No stock recorded</p>
							{/if}
						</article>
					{/each}
				</div>
			{/if}
		</section>

		<section class="panel" aria-labelledby="locations-heading">
			<div class="panel__head inventory-head">
				<Icon name="org" size={16} />
				<h2 id="locations-heading">Locations &amp; holders</h2>
				<span class="count">{data.managedLocations.length}</span>
				{#if data.can.updateStock && !data.showArchived}
					<a class="btn btn--sm section-add" href="#location-form"><Icon name="plus" size={14} />New location</a>
				{/if}
			</div>
			{#if data.managedLocations.length === 0}
				<Empty icon="org" title={data.showArchived ? 'No archived locations' : 'No locations yet'} inline />
			{:else}
				<ul class="rows">
					{#each data.managedLocations as location (location.id)}
						<li>
							<div class="rows__main">
								<strong>{location.name}</strong>
								{#if location.archived_at !== null}<span class="badge badge--muted">Archived</span>{/if}
								{#if data.can.updateStock && location.archived_at === null}
									<details>
										<summary>Edit location<span class="visually-hidden"> {location.name}</span></summary>
										<form method="POST" action="?/saveLocation" class="form" use:submit>
											<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
											<input type="hidden" name="id" value={location.id} />
											<div class="field">
												<Label for="location-name-{location.id}">Name</Label>
												<Input class="" id="location-name-{location.id}" name="name" value={location.name} maxlength={100} required />
											</div>
											<div class="form-actions"><Button class="" type="submit" variant="outline"><Icon name="check" size={14} />Save location</Button></div>
										</form>
									</details>
								{/if}
							</div>
							{#if data.can.updateStock}
								{#if location.archived_at !== null}
									<form method="POST" action="?/restoreLocation" use:submit>
										<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
										<input type="hidden" name="id" value={location.id} />
										<Button class="" type="submit" variant="outline" size="sm">Restore<span class="visually-hidden"> {location.name}</span></Button>
									</form>
								{:else}
									<form method="POST" action="?/archiveLocation" use:submit={{ confirm: `Archive ${location.name}? Stock must be zero. History is retained.`, confirmLabel: 'Archive' }}>
										<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
										<input type="hidden" name="id" value={location.id} />
										<Button class="" type="submit" variant="destructive" size="sm">Archive<span class="visually-hidden"> {location.name}</span></Button>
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
					<div class="panel__head"><Icon name="history" size={16} /><h2 id="stock-heading">Adjust stock</h2></div>
					<div class="panel__body">
						<form method="POST" action="?/updateStock" class="form" use:submit={{ reset: true }}>
							<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
							<div class="field">
								<Label for="stock-item">Item</Label>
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
								<Label for="stock-location">Location</Label>
								<Select id="stock-location" name="location_id" items={data.locations.map((location) => ({ value: String(location.id), label: location.name }))} required />
							</div>
							<div class="form-grid">
								<div class="field">
									<Label for="stock-direction">Direction</Label>
									<Select id="stock-direction" name="direction" items={[{ value: 'add', label: 'Add' }, { value: 'remove', label: 'Remove' }]} value="add" required />
								</div>
								<div class="field">
									<Label for="stock-quantity">Quantity</Label>
									<Input class="" id="stock-quantity" name="quantity" type="number" min="1" step="1" required />
								</div>
							</div>
							<div class="field">
								<Label for="stock-reason">Reason <span class="req" aria-hidden="true">*</span></Label>
								<Input class="" id="stock-reason" name="reason" required />
							</div>
							<div class="form-actions">
								<Button class="" type="submit" variant="default"><Icon name="check" size={16} />Record</Button>
							</div>
						</form>
					</div>
				</section>

				<div class="stack">
					<section class="panel" id="item-form" aria-labelledby="item-heading">
						<div class="panel__head"><Icon name="plus" size={16} /><h2 id="item-heading">New item</h2></div>
						<div class="panel__body">
							<form method="POST" action="?/addItem" class="form" use:submit={{ reset: true }}>
								<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
								<div class="form-grid">
									<div class="field">
										<Label for="item-name">Name <span class="req" aria-hidden="true">*</span></Label>
										<Input class="" id="item-name" name="name" maxlength={100} required />
									</div>
									<div class="field">
										<Label for="item-variant">Variant</Label>
										<Input class="" id="item-variant" name="variant" maxlength={100} placeholder="Size M" />
									</div>
								</div>
								<div class="form-actions">
									<Button class="" type="submit" variant="outline"><Icon name="plus" size={16} />Add item</Button>
								</div>
							</form>
						</div>
					</section>

					<section class="panel" id="location-form" aria-labelledby="location-heading">
						<div class="panel__head"><Icon name="org" size={16} /><h2 id="location-heading">New location</h2></div>
						<div class="panel__body">
							<form method="POST" action="?/addLocation" class="form" use:submit={{ reset: true }}>
								<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
								<div class="field">
									<Label for="location-name">Name <span class="req" aria-hidden="true">*</span></Label>
									<Input class="" id="location-name" name="name" maxlength={100} required placeholder="Storage or holder" />
								</div>
								<div class="form-actions">
									<Button class="" type="submit" variant="outline"><Icon name="plus" size={16} />Add location</Button>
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
	.section-add { margin-left: auto; }
	.inventory-cards { display: grid; gap: 12px; padding: 12px; }
	.inventory-card { border: 1px solid var(--border); border-radius: var(--radius-panel); padding: 16px; background: var(--surface); }
	.inventory-card__top { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px 16px; }
	.inventory-card__identity { min-width: 0; }
	.inventory-card__title { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; }
	.inventory-card__name { font-weight: 650; }
	.inventory-card__summary { color: var(--text-secondary); font-size: 13px; margin: 4px 0 0; font-variant-numeric: tabular-nums; }
	.inventory-holdings { list-style: none; padding: 10px 0 0; margin: 12px 0 0; border-top: 1px solid var(--border); }
	.inventory-holdings li { display: flex; justify-content: space-between; gap: 12px; padding: 4px 0; font-size: 13px; font-variant-numeric: tabular-nums; }
	.inventory-card__empty { margin: 12px 0 0; padding-top: 10px; border-top: 1px solid var(--border); font-size: 13px; }
	@media (max-width: 640px) {
		.inventory-primary { width: 100%; justify-content: center; }
		.inventory-card { padding: 14px; }
		.inventory-card__top { flex-direction: column; }
		.inventory-card__action { width: 100%; justify-content: center; }
	}
</style>
