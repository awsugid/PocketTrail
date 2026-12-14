<script lang="ts">
	import * as Popover from '#lib/components/ui/popover/index.ts';
	import * as Command from '#lib/components/ui/command/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import FormSelect from '#lib/components/ui/FormSelect.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import { enhanced } from '#lib/controls.svelte.ts';
	import * as m from '#lib/paraglide/messages.js';
	import { datesLabel } from './helpers.ts';

	interface PickerEvent { slug: string; name: string; startDate: string | null; endDate: string | null; currency: string; live: boolean; linkedProject: { id: number; name: string } | null }
	interface Props {
		id: string;
		name: string;
		events: PickerEvent[];
		value?: string;
		/** A project that already holds an event may keep it, so it is not "used elsewhere" for this project. */
		projectId?: number | null;
		onpick?: (slug: string) => void;
	}
	let { id, name, events, value = $bindable(''), projectId = null, onpick }: Props = $props();
	let open = $state(false);

	/** Why an event cannot be picked, or null. */
	function blocked(event: PickerEvent): string | null {
		if (event.linkedProject && event.linkedProject.id !== projectId) return m.projects_event_used_by({ name: event.linkedProject.name });
		if (event.currency.toUpperCase() !== 'IDR') return m.projects_event_non_idr({ currency: event.currency });
		return null;
	}
	// Unlinked events first, then the rest; the server order (newest first) holds inside each group.
	const sorted = $derived([...events].sort((a, b) => Number(blocked(a) !== null) - Number(blocked(b) !== null)));
	const selected = $derived(events.find((e) => e.slug === value));
	function pick(slug: string) {
		value = slug;
		open = false;
		onpick?.(slug);
	}
</script>

{#if !enhanced.on}
	<FormSelect {id} {name} placeholder={m.projects_event_pick_placeholder()} items={sorted.filter((event) => blocked(event) === null).map((event) => ({ value: event.slug, label: `${event.name} · ${datesLabel(event.startDate, event.endDate)}` }))} bind:value />
{:else}
	<input type="hidden" {name} {value} />
	<Popover.Root bind:open>
		<Popover.Trigger>
			{#snippet child({ props })}
				<Button {...props} {id} type="button" variant="outline" class="w-full justify-between font-normal" data-event-picker aria-haspopup="listbox">
					<span class="truncate">{selected ? selected.name : m.projects_event_pick_placeholder()}</span><Icon name="caret" size={16} />
				</Button>
			{/snippet}
		</Popover.Trigger>
		<Popover.Content collisionPadding={8} class="w-(--bits-popover-anchor-width) min-w-72 max-w-[calc(100vw-2rem)] p-0" align="start">
			<Command.Root>
				<Command.Input placeholder={m.projects_event_pick_search()} />
				<Command.List>
					<Command.Empty>{m.projects_event_pick_empty()}</Command.Empty>
					<Command.Group>
						{#each sorted as event (event.slug)}
							{@const reason = blocked(event)}
							<Command.Item value={event.slug} keywords={[event.name]} disabled={reason !== null} onSelect={() => pick(event.slug)} data-event-option={event.slug}>
								<span class="event-option">
									<span class="event-option__name">{event.name}{#if !event.live} <span class="badge badge--muted">{m.projects_event_draft()}</span>{/if}</span>
									<span class="hint">{reason ?? datesLabel(event.startDate, event.endDate)}</span>
								</span>
							</Command.Item>
						{/each}
					</Command.Group>
				</Command.List>
			</Command.Root>
		</Popover.Content>
	</Popover.Root>
{/if}

<style>
	.event-option { display: flex; flex-direction: column; min-width: 0; }
	.event-option__name { font-weight: 500; overflow-wrap: anywhere; }
</style>
