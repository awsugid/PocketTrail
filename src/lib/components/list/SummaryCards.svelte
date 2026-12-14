<script lang="ts">
	import * as Tooltip from '#lib/components/ui/tooltip/index.ts';
	import Icon, { type IconName } from '#lib/components/Icon.svelte';
	import * as m from '#lib/paraglide/messages.js';

	let { items }: { items: { label: string; value: string | number; icon: IconName; tone?: string; detail?: string; title?: string }[] } = $props();
</script>

<dl class="list-summary" aria-label={m.list_filtered_summary()}>
	<Tooltip.Provider delayDuration={0}>
		{#each items as item (item.label)}
			<Tooltip.Root>
			<Tooltip.Trigger>
				{#snippet child({ props })}
					<!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard focus exposes the card tooltip.) -->
					<div {...props} data-tone={item.tone} tabindex="0" role="group" aria-label={`${item.title ?? item.label}: ${item.value}${item.detail ? `, ${item.detail}` : ''}`}>
						<dt><Icon name={item.icon} size={16} /></dt>
						<dd class="text-xl leading-tight font-semibold tabular-nums">{item.value}</dd>
						{#if item.detail}<small>{item.detail}</small>{/if}
					</div>
				{/snippet}
			</Tooltip.Trigger>
			<Tooltip.Content role="tooltip" sideOffset={4}>{item.title ?? item.label}</Tooltip.Content>
		</Tooltip.Root>
		{/each}
	</Tooltip.Provider>
</dl>
