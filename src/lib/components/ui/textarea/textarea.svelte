<script lang="ts">
	import { cn, type WithElementRef, type WithoutChildren } from "#lib/utils.js";
	import type { HTMLTextareaAttributes } from "svelte/elements";

	let {
		ref = $bindable(null),
		value = $bindable(),
		class: className,
		"data-slot": dataSlot = "textarea",
		...restProps
	}: WithoutChildren<WithElementRef<HTMLTextareaAttributes>> = $props();
</script>

<textarea
	bind:this={ref}
	data-slot={dataSlot}
	class={cn(
		"min-h-9 rounded-(--radius-control) border border-input bg-surface px-2.5 py-[7px] text-sm text-foreground shadow-[0_1px_1px_rgb(24_24_27/.04)] hover:border-muted-foreground focus-visible:border-ring aria-invalid:border-destructive disabled:bg-surface-2 disabled:text-muted-foreground disabled:opacity-100 transition-colors flex field-sizing-content min-h-16 w-full outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed",
		className
	)}
	bind:value
	{...restProps}></textarea>
