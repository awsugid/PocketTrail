<script lang="ts">
	import { tick } from 'svelte';
	import { Check, ChevronsUpDown } from '@lucide/svelte';
	import * as Popover from '#lib/components/ui/popover/index.ts';
	import * as Command from '#lib/components/ui/command/index.ts';
	import * as Select from '#lib/components/ui/select/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Badge } from '#lib/components/ui/badge/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import * as m from '#lib/paraglide/messages.js';

	// Purpose picker for the allocations editor. The value posts as the purpose id, or as
	// `new:<name>` for a purpose that does not exist yet: the server creates it together with the
	// allocation, in one step that rolls back as a whole. Purposes are grouped by Proyek.
	type Purpose = { id: number; name: string; projectName?: string | null };
	type Project = { id: number; name: string };
	let {
		id,
		name,
		purposes,
		value = $bindable(''),
		projectId = $bindable(''),
		projectFieldName,
		projects = [],
		canCreate = false,
		canAssignProject = false,
		required = false,
		disabled = false
	}: {
		id: string;
		name: string;
		purposes: Purpose[];
		value?: string;
		projectId?: string;
		projectFieldName?: string;
		projects?: Project[];
		canCreate?: boolean;
		canAssignProject?: boolean;
		required?: boolean;
		disabled?: boolean;
	} = $props();

	let open = $state(false);
	let search = $state('');
	let creating = $state(false);
	let newName = $state('');
	let draftProjectId = $state('');
	let newError = $state('');
	let trigger = $state<HTMLButtonElement>(null!);
	let searchInput = $state<HTMLInputElement>(null!);
	let nameInput = $state<HTMLInputElement | null>(null);

	const selected = $derived(purposes.find((purpose) => String(purpose.id) === value));
	const pendingName = $derived(value.startsWith('new:') ? value.slice(4) : '');
	const label = $derived(selected?.name ?? pendingName);
	const groups = $derived.by(() => {
		const byProject = new Map<string, Purpose[]>();
		for (const purpose of purposes) {
			const key = purpose.projectName ?? '';
			byProject.set(key, [...(byProject.get(key) ?? []), purpose]);
		}
		return [...byProject.entries()]
			.sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)))
			.map(([project, items]) => ({ project, items: items.sort((a, b) => a.name.localeCompare(b.name)) }));
	});

	function choose(next: string, nextProjectId = '') {
		value = next;
		projectId = next.startsWith('new:') ? nextProjectId : '';
		open = false;
		void tick().then(() => {
			trigger?.focus();
			trigger?.dispatchEvent(new Event('change', { bubbles: true }));
		});
	}

	function startCreating() {
		newName = search.trim();
		draftProjectId = pendingName ? projectId : '';
		newError = '';
		creating = true;
		void tick().then(() => nameInput?.focus());
	}

	function confirmCreate() {
		const typed = newName.trim();
		if (typed === '') {
			newError = m.picker_create_required();
			nameInput?.focus();
			return;
		}
		const existing = purposes.find((purpose) => purpose.name.toLowerCase() === typed.toLowerCase());
		choose(existing ? String(existing.id) : `new:${typed}`, draftProjectId);
	}

	function opened(next: boolean) {
		if (next) {
			search = '';
			creating = false;
			newError = '';
			draftProjectId = pendingName ? projectId : '';
		}
	}
</script>

<span class="picker">
	<input class="visually-hidden" tabindex="-1" aria-hidden="true" {name} {required} {disabled} {value} />
	{#if projectFieldName}
		<input class="visually-hidden" tabindex="-1" aria-hidden="true" name={projectFieldName} {disabled} value={pendingName ? projectId : ''} />
	{/if}
	<Popover.Root bind:open onOpenChange={opened}>
		<Popover.Trigger bind:ref={trigger} {id} {disabled}>
			{#snippet child({ props })}
				<Button {...props} type="button" variant="outline" role="combobox" aria-expanded={open}
					class="h-auto min-h-9 w-full min-w-0 justify-between text-left font-normal">
					<span class="flex min-w-0 items-center gap-2">
						<span class="truncate" class:text-muted-foreground={!label}>{label || m.picker_placeholder()}</span>
						{#if pendingName}<Badge variant="secondary" class="shrink-0">{m.picker_new_badge()}</Badge>{/if}
					</span>
					<ChevronsUpDown class="shrink-0 text-muted-foreground" aria-hidden="true" />
				</Button>
			{/snippet}
		</Popover.Trigger>
		<Popover.Content align="start" collisionPadding={8} class="w-72 max-w-[calc(100vw-16px)] p-0"
			onOpenAutoFocus={(event) => { event.preventDefault(); (creating ? nameInput : searchInput)?.focus(); }}>
			{#if creating}
				<div class="flex flex-col gap-3 p-3">
					<div class="flex flex-col gap-1.5">
						<Label for="{id}-new">{m.picker_create_name()}</Label>
						<Input id="{id}-new" bind:ref={nameInput} bind:value={newName} maxlength={300} autocomplete="off" aria-invalid={newError ? 'true' : undefined}
							onkeydown={(event) => { if (event.key === 'Enter') { event.preventDefault(); confirmCreate(); } }} />
						{#if newError}<p class="field-error" role="alert">{newError}</p>{/if}
					</div>
					{#if canAssignProject && projects.length > 0}
						<div class="flex flex-col gap-1.5">
							<Label for="{id}-new-project">{m.picker_create_project()}</Label>
							<Select.Root
								type="single"
								items={[{ value: '', label: m.picker_no_project() }, ...projects.map((project) => ({ value: String(project.id), label: project.name }))]}
								bind:value={draftProjectId}
							>
								<Select.Trigger id="{id}-new-project" class="w-full">
									{projects.find((project) => String(project.id) === draftProjectId)?.name ?? m.picker_no_project()}
								</Select.Trigger>
								<Select.Content portalProps={{ disabled: true }}>
									<Select.Item value="" label={m.picker_no_project()}>{m.picker_no_project()}</Select.Item>
									{#each projects as project (project.id)}
										<Select.Item value={String(project.id)} label={project.name}>{project.name}</Select.Item>
									{/each}
								</Select.Content>
							</Select.Root>
						</div>
					{/if}
					<p class="text-xs text-muted-foreground">{m.picker_create_note()}</p>
					<div class="flex justify-end gap-2">
						<Button type="button" variant="ghost" size="sm" onclick={() => { creating = false; void tick().then(() => searchInput?.focus()); }}>{m.picker_create_back()}</Button>
						<Button type="button" size="sm" onclick={confirmCreate}>{m.picker_create_confirm()}</Button>
					</div>
				</div>
			{:else}
				<Command.Root>
					<Command.Input bind:ref={searchInput} bind:value={search} placeholder={m.picker_search()} aria-label={m.picker_search()} />
					<Command.List class="max-h-64">
						<Command.Empty>{m.picker_empty()}</Command.Empty>
						{#each groups as group (group.project)}
							<Command.Group heading={group.project === '' ? (groups.length > 1 ? m.picker_no_project() : undefined) : group.project}>
								{#each group.items as purpose (purpose.id)}
									{@const checked = String(purpose.id) === value}
									<Command.Item value={String(purpose.id)} keywords={[purpose.name, purpose.projectName ?? '']} data-checked={checked}
										aria-label={checked ? `${purpose.name}, ${m.picker_selected()}` : purpose.name} onSelect={() => choose(String(purpose.id))}>
										<span class="min-w-0 flex-1 truncate">{purpose.name}</span>
										{#if checked}<Check aria-hidden="true" />{/if}
									</Command.Item>
								{/each}
							</Command.Group>
						{/each}
					</Command.List>
				</Command.Root>
				{#if canCreate}
					<div class="border-t p-1">
						<Button type="button" variant="ghost" size="sm" class="w-full justify-start" onclick={startCreating}>{m.alloc_create_new()}</Button>
					</div>
				{/if}
			{/if}
		</Popover.Content>
	</Popover.Root>
</span>

<style>
	.picker { display: block; min-width: 0; }
</style>
