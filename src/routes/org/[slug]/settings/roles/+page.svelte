<script lang="ts">
	import { untrack } from 'svelte';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { Checkbox as UiCheckbox } from '#lib/components/ui/checkbox/index.ts';
	import LabeledCheckbox from '#lib/components/ui/LabeledCheckbox.svelte';
	import Select from '#lib/components/ui/FormSelect.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import SettingsHeader from '#lib/components/settings/SettingsHeader.svelte';
	import { groupPermissions, isParentOff, NESTED_UNDER } from '#lib/components/settings/permissionGroups.ts';
	import * as m from '#lib/paraglide/messages.js';
	import { enhanced } from '#lib/controls.svelte.ts';
	import { submit, unsavedGuard } from '#lib/forms.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const s = $derived(data.settings);
	const groups = $derived(groupPermissions(s.permissions));
	const labelOf = $derived(new Map(groups.flatMap((group) => group.permissions.map((permission) => [permission.id, permission.label] as const))));

	// Reactive viewport check so mobile switches to single-role picker + full-width checklist.
	let isMobile = $state(false);
	$effect(() => {
		const mq = matchMedia('(max-width: 720px)');
		const sync = () => (isMobile = mq.matches);
		sync();
		mq.addEventListener('change', sync);
		return () => mq.removeEventListener('change', sync);
	});

	// The matrix draft: name and granted permissions per role.
	type Draft = Record<number, { name: string; granted: Record<string, boolean> }>;
	const saved = (): Draft =>
		Object.fromEntries(
			s.roles.map((role) => [
				role.id,
				{
					name: role.name,
					granted: Object.fromEntries(s.permissions.map((permission) => [permission.id, role.permissions.includes(permission.id)]))
				}
			])
		);

	let draft = $state<Draft>(saved());
	let rolesForm = $state<HTMLFormElement | null>(null);
	$effect(() => {
		draft = saved();
	});

	// Mobile selected role.
	let pickedRoleId = $state<number | null>(null);
	const selectedRole = $derived(
		s.roles.find((r) => r.id === pickedRoleId) ?? s.roles[0] ?? null
	);

	// Track exact per-role changes for badges, changed-row highlights, and the sticky save bar.
	interface RoleDiff {
		id: number;
		name: string;
		labels: string[];
		count: number;
	}

	const diffs = $derived.by<RoleDiff[]>(() => {
		const list: RoleDiff[] = [];
		for (const role of s.roles) {
			const row = draft[role.id];
			if (!row) continue;
			const labels: string[] = [];
			if (row.name !== role.name) {
				labels.push(m.roles_diff_renamed({ name: row.name.trim() || role.name }));
			}
			for (const permission of s.permissions) {
				const wasGranted = role.permissions.includes(permission.id);
				if (Boolean(row.granted[permission.id]) !== wasGranted) {
					labels.push(labelOf.get(permission.id) ?? permission.label);
				}
			}
			if (labels.length > 0) {
				list.push({ id: role.id, name: role.name, labels, count: labels.length });
			}
		}
		return list;
	});

	const diffByRoleId = $derived(new Map(diffs.map((d) => [d.id, d])));
	const totalChanges = $derived(diffs.reduce((sum, d) => sum + d.count, 0));
	const dirty = $derived(totalChanges > 0);

	const unsavedText = (count: number) => (count === 1 ? m.roles_unsaved_one({ count }) : m.roles_unsaved_other({ count }));

	const saveButtonLabel = $derived.by(() => {
		if (totalChanges === 0) return m.roles_save();
		if (diffs.length === 1) {
			const only = diffs[0]!;
			return only.count === 1 ? m.roles_save_in_role_one({ count: only.count, role: only.name }) : m.roles_save_in_role_other({ count: only.count, role: only.name });
		}
		return m.roles_save_all({ count: totalChanges });
	});

	const saveSummaryLead = $derived.by(() => {
		if (diffs.length === 1) {
			const only = diffs[0]!;
			return only.count === 1 ? m.roles_summary_role_one({ count: only.count, role: only.name }) : m.roles_summary_role_other({ count: only.count, role: only.name });
		}
		return m.roles_summary_roles({ count: totalChanges, roles: diffs.length });
	});

	const saveSummaryDetail = $derived.by(() => {
		if (diffs.length === 1) {
			return diffs[0]!.labels.join(' · ');
		}
		return diffs.map((d) => `${d.name}: ${d.labels.join(', ')}`).join(' · ');
	});

	function isPermChanged(roleId: number, permId: string): boolean {
		const role = s.roles.find((r) => r.id === roleId);
		const row = draft[roleId];
		if (!role || !row) return false;
		return Boolean(row.granted[permId]) !== (role.permissions as string[]).includes(permId);
	}

	function discardChanges() {
		draft = saved();
		rolesForm?.dispatchEvent(new Event('reset'));
	}

	// New role dialog. Both forms inside it redirect back here on success, which delivers fresh
	// data: close the dialog and clear the checklist when the role list changes.
	let newRoleOpen = $state(false);
	$effect(() => {
		void s.roles.length;
		untrack(() => {
			newRoleOpen = false;
			newRolePerms = {};
		});
	});

	// Track checked permissions for the New role checklist.
	let newRolePerms = $state<Record<string, boolean>>({});

	// ADR 0015: ManageProjects needs ManagePurposes. Ticking the first ticks the second; unticking the second unticks the first.
	function linkPermissions(granted: Record<string, boolean>, permId: string, value: boolean) {
		granted[permId] = value;
		if (permId === 'ManageProjects' && value) granted.ManagePurposes = true;
		if (permId === 'ManagePurposes' && !value) granted.ManageProjects = false;
	}
	function setGranted(roleId: number, permId: string, value: boolean | undefined) {
		const row = draft[roleId];
		if (row) linkPermissions(row.granted, permId, Boolean(value));
	}
</script>

<svelte:head>
	<title>{m.settings_nav_roles()} · {data.shell.org.name}</title>
</svelte:head>

<OrgShell {...data.shell} active="settings">
	<SettingsHeader
		title={m.settings_nav_roles()}
		icon="roles"
		subtitle={isMobile && enhanced.on && selectedRole
			? m.roles_subtitle_editing({ name: selectedRole.name })
			: m.roles_subtitle()}
		current="roles"
		can={s.can}
		slug={data.shell.org.slug}
	>
		{#snippet actions()}
			{#if s.can.roles}
				<Button type="button" onclick={() => (newRoleOpen = true)}>
					<Icon name="plus" size={16} />{m.roles_new()}
				</Button>
			{/if}
		{/snippet}
	</SettingsHeader>

	{#if s.msg}<Notice tone="success">{s.msg}</Notice>{/if}

	{#if !s.can.roles}
		<div class="panel">
			<ul class="rows">
				{#each s.roles as role (role.id)}
					<li>
						<div class="rows__main">
							<strong>{role.name}</strong>
							<span class="rows__sub">{role.permissions.map((id) => labelOf.get(id) ?? id).join(' · ') || m.roles_none()}</span>
						</div>
					</li>
				{/each}
			</ul>
		</div>
	{:else}
		<div class="stack roles-root">
			<form
				bind:this={rolesForm}
				method="POST"
				action="?/saveRoles"
				class="roles-form"
				use:submit
				use:unsavedGuard
			>
				<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />

				{#if isMobile && enhanced.on && selectedRole}
					<!-- Preserve all non-selected roles' names and permissions in this single form POST. -->
					{#each s.roles as role (role.id)}
						{#if role.id !== selectedRole.id}
							<input type="hidden" name="name:{role.id}" value={draft[role.id]?.name ?? role.name} />
							{#each s.permissions as permission (permission.id)}
								{#if draft[role.id]?.granted[permission.id]}
									<input type="hidden" name="perm:{role.id}" value={permission.id} />
								{/if}
							{/each}
						{/if}
					{/each}

					<!-- Mobile role picker -->
					<div class="role-picker" role="tablist" aria-label={m.roles_pick_label()}>
						{#each s.roles as role (role.id)}
							{@const roleDiff = diffByRoleId.get(role.id)}
							{@const active = selectedRole.id === role.id}
							<Button
								type="button"
								role="tab"
								variant={active ? 'default' : 'outline'}
								aria-selected={active}
								class="role-pill"
								onclick={() => (pickedRoleId = role.id)}
							>
								<span>{role.name}</span>
								{#if roleDiff}
									<span class="role-pill__count" class:role-pill__count--active={active}>
										<span aria-hidden="true">{roleDiff.count}</span>
										<span class="visually-hidden">{unsavedText(roleDiff.count)}</span>
									</span>
								{/if}
							</Button>
						{/each}
					</div>

					<!-- Selected role name -->
					<div class="mobile-role-name panel">
						<div class="field">
							<Label for="role-name-{selectedRole.id}">{m.roles_name_label()}</Label>
							<Input
								class="mobile-role-input"
								id="role-name-{selectedRole.id}"
								name="name:{selectedRole.id}"
								bind:value={draft[selectedRole.id]!.name}
								required
								maxlength={100}
							/>
						</div>
					</div>

					<!-- Grouped full-width checklist where the whole row is the tap target -->
					<div class="mobile-groups">
						{#each groups as group (group.key)}
							<section class="mobile-group" aria-labelledby="group-{group.key}">
								<h2 class="mobile-group__heading" id="group-{group.key}">{group.title}</h2>
								<div class="panel mobile-group__card">
									{#each group.permissions as permission (permission.id)}
										{@const changed = isPermChanged(selectedRole.id, permission.id)}
										{@const checkId = `mobile-perm-${selectedRole.id}-${permission.id}`}
										<label
											for={checkId}
											class="perm-row"
											class:perm-row--changed={changed}
											class:perm-row--nested={NESTED_UNDER[permission.id]}
											class:perm-row--disabled={isParentOff(draft[selectedRole.id]?.granted, permission.id)}
											data-changed={changed ? 'true' : undefined}
										>
											<span class="perm-row__text">
												<span class="perm-row__title-line">
													<strong>{permission.label}</strong>
													{#if changed}<span class="changed-tag">{m.roles_changed()}</span>{/if}
												</span>
												{#if permission.hint}
													<span class="perm-row__hint">{permission.hint}</span>
												{/if}
												{#if NESTED_UNDER[permission.id]}
													<span class="perm-nested__hint">{m.roles_perm_needs_purposes()}</span>
												{/if}
											</span>
											<span class="perm-row__control">
												<UiCheckbox
													id={checkId}
													name="perm:{selectedRole.id}"
													value={permission.id}
													disabled={isParentOff(draft[selectedRole.id]?.granted, permission.id)}
													bind:checked={() => draft[selectedRole.id]!.granted[permission.id], (value) => setGranted(selectedRole.id, permission.id, value)}
												/>
											</span>
										</label>
									{/each}
								</div>
							</section>
						{/each}
					</div>
				{:else}
					<!-- Desktop (and no-JS SSR) grouped matrix -->
					<section class="panel" aria-labelledby="matrix-heading">
						<div class="visually-hidden"><h2 id="matrix-heading">{m.roles_matrix_heading()}</h2></div>
						<div class="table-scroll roles-table-scroll">
							<table class="ledger matrix roles-matrix">
								<caption class="visually-hidden">{m.roles_matrix_caption()}</caption>
								<thead>
									<tr>
										<th scope="col">{m.roles_col_permission()}</th>
										{#each s.roles as role (role.id)}
											{@const roleDiff = diffByRoleId.get(role.id)}
											<th scope="col" class="role-col-head">
												<div class="role-col-head__wrap">
													<Label class="visually-hidden" for="role-name-{role.id}">{m.roles_name_of({ name: role.name })}</Label>
													<Input
														class="role-name-input"
														id="role-name-{role.id}"
														name="name:{role.id}"
														bind:value={draft[role.id]!.name}
														required
														maxlength={100}
													/>
													{#if roleDiff}
														<span class="role-diff-dot" title={unsavedText(roleDiff.count)}>
															<span aria-hidden="true">{roleDiff.count}</span>
															<span class="visually-hidden">{unsavedText(roleDiff.count)}</span>
														</span>
													{/if}
												</div>
											</th>
										{/each}
									</tr>
								</thead>
								<tbody>
									{#each groups as group (group.key)}
										<tr class="matrix-group-row">
											<th scope="colgroup" colspan={s.roles.length + 1}>{group.title}</th>
										</tr>
										{#each group.permissions as permission (permission.id)}
											<tr>
												<th scope="row" class:matrix-nested={NESTED_UNDER[permission.id]}>
													<span class="matrix-perm-label">{permission.label}</span>
													{#if permission.hint}<span class="cell__sub">{permission.hint}</span>{/if}
													{#if NESTED_UNDER[permission.id]}<span class="perm-nested__hint">{m.roles_perm_needs_purposes()}</span>{/if}
												</th>
												{#each s.roles as role (role.id)}
													{@const changed = isPermChanged(role.id, permission.id)}
													<td class="cell--check" data-changed={changed ? 'true' : undefined}>
														<LabeledCheckbox
															name="perm:{role.id}"
															value={permission.id}
															disabled={isParentOff(draft[role.id]?.granted, permission.id)}
															bind:checked={() => draft[role.id]!.granted[permission.id], (value) => setGranted(role.id, permission.id, value)}
														>
															<span class="visually-hidden">{role.name}: {permission.label}</span>
														</LabeledCheckbox>
													</td>
												{/each}
											</tr>
										{/each}
									{/each}
								</tbody>
							</table>
						</div>
					</section>
				{/if}

				<!-- Sticky save bar (desktop + mobile) -->
				<div
					class="save-bar"
					class:save-bar--dirty={dirty}
					class:save-bar--idle={!dirty}
					role="region"
					aria-label={m.roles_save_bar_label()}
				>
					{#if dirty}
						<div class="save-bar__info" role="status" aria-live="polite">
							<span class="save-bar__dot" aria-hidden="true"></span>
							<p class="save-bar__summary">
								<strong>{saveSummaryLead}</strong>
								<span class="save-bar__detail">({saveSummaryDetail})</span>
							</p>
						</div>
						<div class="save-bar__actions">
							<Button type="button" variant="outline" class="save-bar__btn" onclick={discardChanges}>
								{m.roles_discard()}
							</Button>
							<Button type="submit" variant="default" class="save-bar__btn save-bar__submit">
								<Icon name="check" size={16} />{saveButtonLabel}
							</Button>
						</div>
					{:else}
						<span class="save-bar__idle-text">{m.roles_idle()}</span>
						<div class="save-bar__actions">
							<Button
								type="submit"
								disabled={enhanced.on && !dirty}
								variant="default"
								class="save-bar__btn"
							>
								<Icon name="check" size={16} />{m.roles_save()}
							</Button>
						</div>
					{/if}
				</div>
			</form>
		</div>

		<!-- New role: one dialog holds the name, the single permission checklist and the template copy. -->
		<Dialog.Root bind:open={newRoleOpen}>
			<Dialog.Content class="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
				<Dialog.Header>
					<Dialog.Title>{m.roles_new()}</Dialog.Title>
					<Dialog.Description>{m.roles_new_help()}</Dialog.Description>
				</Dialog.Header>
				<form
					method="POST"
					action="?/createRole"
					class="form new-role-form"
					use:submit={{ reset: true }}
					onreset={() => (newRolePerms = {})}
				>
					<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
					<div class="field">
						<Label for="new-role-name">{m.roles_field_name()} <span class="req" aria-hidden="true">*</span></Label>
						<Input class="new-role-input" id="new-role-name" name="name" required maxlength={100} />
					</div>
					<fieldset class="new-role-groups">
						<legend class="visually-hidden">{m.roles_field_permissions()}</legend>
						{#each groups as group (group.key)}
							<div class="new-role-group">
								<span class="new-role-group__title">{group.title}</span>
								<div class="new-role-group__list">
									{#each group.permissions as permission (permission.id)}
										{@const newId = `new-role-perm-${permission.id}`}
										<label
											for={newId}
											class="perm-row perm-row--compact"
											class:perm-row--nested={NESTED_UNDER[permission.id]}
											class:perm-row--disabled={isParentOff(newRolePerms, permission.id)}
										>
											<span class="perm-row__text">
												<strong>{permission.label}</strong>
												{#if permission.hint}<span class="perm-row__hint">{permission.hint}</span>{/if}
												{#if NESTED_UNDER[permission.id]}<span class="perm-nested__hint">{m.roles_perm_needs_purposes()}</span>{/if}
											</span>
											<span class="perm-row__control">
												<UiCheckbox
													id={newId}
													name="perm"
													value={permission.id}
													disabled={isParentOff(newRolePerms, permission.id)}
													checked={Boolean(newRolePerms[permission.id])}
													onCheckedChange={(checked) => {
														linkPermissions(newRolePerms, permission.id, Boolean(checked));
													}}
												/>
											</span>
										</label>
									{/each}
								</div>
							</div>
						{/each}
					</fieldset>
					<div class="form-actions">
						<Button type="button" variant="outline" onclick={() => (newRoleOpen = false)}>{m.confirm_cancel()}</Button>
						<Button class="new-role-submit" type="submit" variant="default"><Icon name="plus" size={16} />{m.roles_add()}</Button>
					</div>
				</form>
				{#if s.roleTemplates.length > 0}
					<form method="POST" action="?/applyTemplate" class="form form--inline template-form" use:submit>
						<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
						<div class="field">
							<Label for="template-pick">{m.roles_template_label()}</Label>
							<div class="template-select">
								<Select
									id="template-pick"
									name="template_id"
									items={s.roleTemplates.map((template) => ({ value: String(template.id), label: template.name }))}
									required
								/>
							</div>
						</div>
						<div class="form-actions">
							<Button class="new-role-submit" type="submit" variant="outline"><Icon name="plus" size={16} />{m.roles_template_add()}</Button>
						</div>
					</form>
				{/if}
			</Dialog.Content>
		</Dialog.Root>
	{/if}
</OrgShell>

<style>
	.roles-root {
		max-width: 100%;
		overflow-x: clip;
	}

	.roles-form {
		display: flex;
		flex-direction: column;
		gap: 14px;
		max-width: 100%;
	}

	/* Containing block prevents .visually-hidden elements inside the wide table from causing 937px document overflow. */
	.roles-table-scroll {
		position: relative;
		overflow-x: auto;
		max-width: 100%;
	}

	/* Scoped checkbox contrast fix (global checkbox.svelte uses data-checked: instead of data-[state=checked]:). */
	.roles-root :global([data-slot='checkbox']) {
		width: 18px;
		height: 18px;
		border-color: var(--control-edge);
		background: var(--surface);
		border-radius: 4px;
	}

	.roles-root :global([data-slot='checkbox'][data-state='checked']) {
		background: var(--primary);
		border-color: var(--primary);
		color: var(--primary-foreground);
	}

	.roles-root :global([data-changed='true'] [data-slot='checkbox'][data-state='checked']) {
		background: var(--legacy-accent);
		border-color: var(--legacy-accent);
		color: var(--primary-foreground);
	}

	.roles-root :global([data-changed='true'] [data-slot='checkbox']:not([data-state='checked'])) {
		border-color: var(--legacy-accent);
		background: var(--warning-bg);
	}

	.role-col-head__wrap {
		display: flex;
		align-items: center;
		gap: 6px;
		justify-content: center;
	}

	.role-col-head :global(.role-name-input) {
		border-color: transparent;
		background: transparent;
		box-shadow: none;
		text-align: center;
		font-weight: 600;
		font-size: 13px;
		color: var(--text);
		height: 32px;
		padding: 4px 8px;
	}

	.role-col-head :global(.role-name-input:hover),
	.role-col-head :global(.role-name-input:focus-visible) {
		border-color: var(--control-edge);
		background: var(--surface);
	}

	.role-diff-dot {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 18px;
		height: 18px;
		padding: 0 5px;
		border-radius: 999px;
		background: var(--attention-bg);
		color: var(--legacy-accent);
		font-size: 11px;
		font-weight: 700;
		flex: none;
	}

	.matrix-group-row th {
		padding: 8px 16px;
		background: var(--surface-2);
		color: var(--text-secondary);
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		border-top: 1px solid var(--border);
		border-bottom: 1px solid var(--border);
	}

	.matrix-perm-label {
		display: block;
		font-weight: 600;
		color: var(--text);
	}

	.roles-matrix td.cell--check :global(.flex) {
		justify-content: center;
		gap: 0;
	}

	/* Sticky save bar */
	.save-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 10px 16px;
		padding: 12px 16px;
		border: 1px solid var(--border);
		border-radius: var(--radius-panel);
		background: var(--surface);
	}

	.save-bar--dirty {
		position: sticky;
		bottom: 16px;
		z-index: 20;
		border-color: var(--border-strong);
		box-shadow: var(--shadow-menu);
	}

	.save-bar--idle {
		background: var(--surface);
	}

	.save-bar__idle-text {
		color: var(--text-secondary);
		font-size: 13px;
	}

	.save-bar__info {
		display: flex;
		align-items: center;
		gap: 10px;
		flex: 1 1 260px;
		min-width: 0;
	}

	.save-bar__dot {
		width: 8px;
		height: 8px;
		border-radius: 999px;
		background: var(--legacy-accent);
		flex: none;
	}

	.save-bar__summary {
		margin: 0;
		font-size: 13px;
		line-height: 1.45;
		color: var(--text);
	}

	.save-bar__detail {
		color: var(--text-secondary);
		margin-left: 4px;
	}

	.save-bar__actions {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-left: auto;
	}

	/* Mobile role picker + checklist */
	.role-picker {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	:global(.role-pill) {
		gap: 6px;
		min-height: 40px;
		padding: 6px 14px;
		border-radius: 999px;
		font-size: 14px;
		font-weight: 550;
	}

	.role-pill__count {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 18px;
		height: 18px;
		padding: 0 5px;
		border-radius: 999px;
		background: var(--attention-bg);
		color: var(--legacy-accent);
		font-size: 11px;
		font-weight: 700;
	}

	.role-pill__count--active {
		background: color-mix(in oklch, var(--primary-foreground) 22%, transparent);
		color: inherit;
	}

	.mobile-role-name {
		padding: 12px 14px;
	}

	.mobile-role-name :global(.mobile-role-input) {
		min-height: 44px;
		border-color: var(--control-edge);
	}

	.mobile-groups {
		display: flex;
		flex-direction: column;
		gap: 18px;
	}

	.mobile-group__heading {
		margin: 0 0 8px 2px;
		color: var(--text-secondary);
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
	}

	.mobile-group__card {
		overflow: hidden;
	}

	.perm-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 14px;
		width: 100%;
		min-height: 58px;
		padding: 12px 16px;
		border-top: 1px solid var(--border);
		cursor: pointer;
		user-select: none;
		transition: background-color 120ms;
	}

	.perm-row:first-child {
		border-top: 0;
	}

	.perm-row:hover {
		background: var(--row-hover);
	}

	.perm-row--changed {
		background: var(--warning-bg);
	}

	.perm-row--changed:hover {
		background: var(--warning-bg);
	}

	.perm-row__text {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
		flex: 1;
	}

	.perm-row__title-line {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
	}

	.perm-row__text strong {
		font-size: 14px;
		font-weight: 600;
		color: var(--text);
		line-height: 1.35;
	}

	.perm-row__hint {
		color: var(--text-secondary);
		font-size: 12px;
		line-height: 1.4;
	}

	.changed-tag {
		display: inline-flex;
		align-items: center;
		padding: 1px 8px;
		border-radius: 999px;
		background: var(--attention-bg);
		color: var(--attention-text);
		font-size: 11px;
		font-weight: 600;
	}

	.perm-row__control {
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
	}

	/* New role checklist reuse */
	.template-form {
		padding-top: 16px;
		border-top: 1px solid var(--border);
	}

	.new-role-groups {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.new-role-group__title {
		display: block;
		margin-bottom: 6px;
		color: var(--text-secondary);
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
	}

	.new-role-group__list {
		border: 1px solid var(--border);
		border-radius: var(--radius-control);
		overflow: hidden;
		background: var(--surface);
	}

	/* ADR 0015: a permission that needs another one is indented under it, with a connector line. */
	.perm-row--nested {
		position: relative;
		padding-left: 40px;
	}

	.perm-row--nested::before {
		content: '';
		position: absolute;
		left: 22px;
		top: 0;
		bottom: 0;
		width: 2px;
		background: var(--border-strong);
	}

	.perm-row--disabled {
		cursor: not-allowed;
		opacity: 0.55;
	}

	.perm-row--disabled:hover {
		background: transparent;
	}

	.perm-nested__hint {
		color: var(--text-secondary);
		font-size: 12px;
		line-height: 1.4;
	}

	.matrix-nested {
		padding-left: 36px !important;
		position: relative;
	}

	.matrix-nested::before {
		content: '';
		position: absolute;
		left: 22px;
		top: 0;
		bottom: 0;
		width: 2px;
		background: var(--border-strong);
	}

	.perm-row--compact {
		min-height: 48px;
		padding: 10px 12px;
	}

	.template-select :global([data-slot='select-trigger']),
	.template-select :global(select),
	:global(.new-role-input) {
		border-color: var(--control-edge);
	}

	@media (max-width: 720px) {
		:global(.role-pill) {
			min-height: 44px;
		}

		.save-bar--dirty {
			bottom: 12px;
			flex-direction: column;
			align-items: stretch;
			gap: 10px;
		}

		.save-bar__info {
			flex: 0 0 auto;
		}

		.save-bar__actions {
			margin-left: 0;
			width: 100%;
		}

		.save-bar__actions :global(.save-bar__btn) {
			min-height: 44px;
		}

		.save-bar__actions :global(.save-bar__submit) {
			flex: 1;
		}

		:global(.new-role-input),
		:global(.new-role-submit),
		.template-select :global([data-slot='select-trigger']) {
			min-height: 44px;
		}
	}
</style>
