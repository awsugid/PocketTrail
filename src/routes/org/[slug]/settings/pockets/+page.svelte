<script lang="ts">
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import MoneyInput from '#lib/components/ui/MoneyInput.svelte';
	import Select from '#lib/components/ui/FormSelect.svelte';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import SettingsHeader from '#lib/components/settings/SettingsHeader.svelte';
	import { flashText } from '#lib/components/settings/flash.ts';
	import { submit } from '#lib/forms.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form?: ActionData } = $props();

	const s = $derived(data.settings);
	// Pocket owners must have joined; invited members cannot own a pocket.
	const activeMembers = $derived(s.members.filter((member) => member.active && !member.invited));
	const ownerItems = $derived(activeMembers.map((member) => ({ value: String(member.id), label: member.name })));
	// Without JavaScript a rejected form reloads the page with its message here.
	const failure = $derived(form && 'message' in form ? String(form.message) : '');
</script>

<svelte:head>
	<title>{m.settings_nav_pockets()} · {data.shell.org.name}</title>
</svelte:head>

<OrgShell {...data.shell} active="settings">
	<SettingsHeader title={m.settings_nav_pockets()} icon="pocket" subtitle={m.settings_hub_pockets_detail()} current="pockets" can={s.can} slug={data.shell.org.slug} />

	{#if s.msg}<Notice tone="success">{flashText(s.msg)}</Notice>{/if}
	{#if failure}<Notice tone="danger">{failure}</Notice>{/if}

	<div class="stack">
		<section class="panel" aria-label={m.settings_nav_pockets()}>
			{#if s.pockets.length === 0}
				<Empty icon="pocket" title={m.pockets_empty_title()} inline />
			{:else}
				<ul class="rows">
					{#each s.pockets as pocket (pocket.id)}
						<li>
							<div class="rows__main">
								<strong>{pocket.name}</strong>
								<span class="rows__sub">
									{#if pocket.ownerName}<Icon name="user" size={12} /> {pocket.ownerName}{:else}{m.pockets_no_owner()}{/if}
									{#if pocket.importedLabels.length > 0}
										· <a href="/org/{data.shell.org.slug}/settings/routing">{pocket.importedLabels.length === 1 ? m.pockets_labels_one({ count: 1 }) : m.pockets_labels_other({ count: pocket.importedLabels.length })}</a>
									{/if}
								</span>
							</div>
							{#if !pocket.ownerName}<span class="badge badge--needs">{m.pockets_badge_no_owner()}</span>{/if}
							{#if s.can.mappings}
								<form method="POST" action="?/setPocketOwner" class="form form--inline" use:submit>
									<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
									<input type="hidden" name="id" value={pocket.id} />
									<div class="field">
										<Label class="visually-hidden" for="owner-{pocket.id}">{m.pockets_owner_label({ name: pocket.name })}</Label>
										<Select id="owner-{pocket.id}" name="owner_membership_id" items={ownerItems} value={pocket.ownerName ? String(pocket.ownerMembershipId) : ''} required auto />
									</div>
									<Button type="submit" variant="outline"><Icon name="check" size={16} />{m.pockets_save()}</Button>
								</form>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</section>

		{#if s.can.mappings}
			<section class="panel" aria-labelledby="add-heading">
				<div class="panel__head"><Icon name="plus" size={16} /><h2 id="add-heading">{m.pockets_new_heading()}</h2></div>
				<div class="panel__body">
					<form method="POST" action="?/addPocket" class="form" use:submit={{ reset: true }}>
						<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
						<div class="form-grid">
							<div class="field">
								<Label for="pocket-name">{m.pockets_field_name()} <span class="req" aria-hidden="true">*</span></Label>
								<Input id="pocket-name" name="name" required maxlength={120} />
							</div>
							<div class="field">
								<Label for="pocket-opening">{m.pockets_field_opening()}</Label>
								<MoneyInput id="pocket-opening" name="opening_balance" value="0" required />
							</div>
							<div class="field">
								<Label for="pocket-owner">{m.pockets_field_owner()}</Label>
								<Select id="pocket-owner" name="owner_membership_id" items={ownerItems} value={String(s.defaultOwnerId ?? '')} required />
							</div>
						</div>
						<div class="form-actions">
							<Button type="submit" variant="default"><Icon name="plus" size={16} />{m.pockets_add()}</Button>
						</div>
					</form>
				</div>
			</section>
		{/if}
	</div>
</OrgShell>

<style>
	.rows__sub :global(.icon) {
		display: inline-block;
		vertical-align: -2px;
	}
</style>
