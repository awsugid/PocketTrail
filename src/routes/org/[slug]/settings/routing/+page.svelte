<script lang="ts">
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import Combobox from '#lib/components/ui/LabelCombobox.svelte';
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
	const activeMembers = $derived(s.members.filter((member) => member.active));
	// Without JavaScript a rejected form reloads the page with its message here.
	const failure = $derived(form && 'message' in form ? String(form.message) : '');

	// Known statement labels of the chosen pocket that are not mapped yet. With
	// none, the field is a plain input; the combobox still accepts a new label.
	let pickedPocket = $state('');
	let mappingLabel = $state('');
	const key = (label: string) => label.trim().toLowerCase();
	const knownLabels = $derived.by(() => {
		const mapped = new Set(s.mappings.filter((mapping) => String(mapping.pocketId) === pickedPocket).map((mapping) => key(mapping.pattern)));
		const labels = s.pockets.find((pocket) => String(pocket.id) === pickedPocket)?.importedLabels ?? [];
		return labels.filter((label) => !mapped.has(key(label)));
	});
</script>

<svelte:head>
	<title>{m.settings_nav_routing()} · {data.shell.org.name}</title>
</svelte:head>

<OrgShell {...data.shell} active="settings">
	<SettingsHeader title={m.settings_nav_routing()} icon="routing" subtitle={m.routing_subtitle()} current="routing" can={s.can} slug={data.shell.org.slug} />

	{#if s.msg}<Notice tone="success">{flashText(s.msg)}</Notice>{/if}
	{#if failure}<Notice tone="danger">{failure}</Notice>{/if}

	<div class="stack">
		{#if s.can.mappings}
			<section class="panel" aria-labelledby="mappings-heading">
				<div class="panel__head">
					<Icon name="routing" size={16} /><h2 id="mappings-heading">{m.routing_labels_heading()}</h2>
					<span class="count">{s.mappings.length}</span>
				</div>
				{#if s.mappings.length === 0}
					<Empty icon="routing" title={m.routing_empty_title()} inline />
				{:else}
					<ul class="rows">
						{#each s.mappings as mapping (mapping.id)}
							<li>
								<div class="rows__main">
									<strong>{mapping.pattern}</strong>
									<span class="rows__sub">
										{mapping.memberName} · {s.pockets.find((pocket) => pocket.id === mapping.pocketId)?.name ?? m.routing_pocket_fallback()}
									</span>
								</div>
								<form
									method="POST"
									action="?/deleteMapping"
									use:submit={{
										confirm: m.routing_delete_confirm({ pattern: mapping.pattern }),
										confirmLabel: m.routing_delete_confirm_label()
									}}
								>
									<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
									<input type="hidden" name="id" value={mapping.id} />
									<Button type="submit" variant="destructive" size="sm" aria-label={m.routing_delete_aria({ pattern: mapping.pattern })}>
										<Icon name="trash" size={14} />{m.routing_delete()}
									</Button>
								</form>
							</li>
						{/each}
					</ul>
				{/if}
				<div class="panel__body panel__body--ruled">
					<form method="POST" action="?/addMapping" class="form" use:submit={{ reset: true }}>
						<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
						<div class="form-grid">
							<div class="field">
								<Label for="mapping-pocket">{m.routing_field_pocket()}</Label>
								<Select id="mapping-pocket" name="pocket_id" items={s.pockets.map((pocket) => ({ value: String(pocket.id), label: pocket.name }))} bind:value={pickedPocket} required />
							</div>
							<div class="field">
								<Label for="mapping-pattern">{m.routing_field_label()} <span class="req" aria-hidden="true">*</span></Label>
								{#if knownLabels.length > 0}
									<Combobox id="mapping-pattern" name="pattern" options={knownLabels} bind:value={mappingLabel} required maxlength={300} />
								{:else}
									<Input id="mapping-pattern" name="pattern" required maxlength={300} bind:value={mappingLabel} />
								{/if}
							</div>
							<div class="field">
								<Label for="mapping-member">{m.routing_field_member()}</Label>
								<Select id="mapping-member" name="member_id" items={activeMembers.map((member) => ({ value: String(member.id), label: member.invited ? m.routing_member_invited({ name: member.name }) : member.name }))} required />
							</div>
						</div>
						<div class="form-actions">
							<Button type="submit" variant="default"><Icon name="plus" size={16} />{m.routing_map()}</Button>
						</div>
					</form>
				</div>
			</section>
		{/if}

		{#if s.can.roles}
			<section class="panel" aria-labelledby="income-heading">
				<div class="panel__head"><Icon name="roles" size={16} /><h2 id="income-heading">{m.routing_income_heading()}</h2></div>
				<div class="panel__body">
					<form method="POST" action="?/saveIncomeRole" class="form form--inline" use:submit>
						<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
						<div class="field">
							<Label for="income-role">{m.routing_income_field()}</Label>
							<Select id="income-role" name="income_explanation_role_id" items={[{ value: '', label: m.routing_income_owners_only() }, ...s.roles.map((role) => ({ value: String(role.id), label: role.name }))]} value={String(s.incomeExplanationRoleId ?? '')} />
						</div>
						<Button type="submit" variant="outline"><Icon name="check" size={16} />{m.routing_save()}</Button>
					</form>
				</div>
			</section>
		{/if}
	</div>
</OrgShell>
