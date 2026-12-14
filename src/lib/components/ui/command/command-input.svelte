<script lang="ts">
	import { Command as CommandPrimitive } from "bits-ui";
	import SearchIcon from '@lucide/svelte/icons/search';
	import { cn } from "#lib/utils.js";

	let {
		ref = $bindable(null),
		class: className,
		value = $bindable(""),
		...restProps
	}: CommandPrimitive.InputProps = $props();
</script>

<div
	data-slot="command-input-wrapper"
	class="-mx-1 -mt-1 mb-1 flex h-9 items-center gap-2 border-b border-border px-3 transition-colors has-[[data-slot=command-input]:focus-visible]:border-ring"
>
	<SearchIcon class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
	<CommandPrimitive.Input
		bind:ref
		bind:value
		data-slot="command-input"
		class={cn(
			"placeholder:text-muted-foreground flex h-full w-full min-w-0 bg-transparent py-2 text-sm text-foreground outline-none disabled:cursor-not-allowed disabled:opacity-50",
			className
		)}
		{...restProps}
	/>
</div>
