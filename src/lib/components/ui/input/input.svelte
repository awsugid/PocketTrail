<script lang="ts">
	import { cn, type WithElementRef } from "#lib/utils.js";
	import type { HTMLInputAttributes, HTMLInputTypeAttribute } from "svelte/elements";

	type InputType = Exclude<HTMLInputTypeAttribute, "file">;

	type Props = WithElementRef<
		Omit<HTMLInputAttributes, "type"> &
			({ type: "file"; files?: FileList | null } | { type?: InputType; files?: undefined })
	>;

	let {
		ref = $bindable(null),
		value = $bindable(),
		type,
		files = $bindable(),
		class: className,
		"data-slot": dataSlot = "input",
		...restProps
	}: Props = $props();
</script>

{#if type === "file"}
	<input
		bind:this={ref}
		data-slot={dataSlot}
		class={cn(
			"min-h-9 rounded-(--radius-control) border border-input bg-surface px-2.5 py-[7px] text-sm text-foreground shadow-[0_1px_1px_rgb(24_24_27/.04)] hover:border-muted-foreground focus-visible:border-ring aria-invalid:border-destructive disabled:bg-surface-2 disabled:text-muted-foreground disabled:opacity-100 transition-colors file:h-6 file:text-sm file:font-medium w-full min-w-0 outline-none file:inline-flex file:border-0 file:bg-transparent file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed",
			className
		)}
		type="file"
		bind:files
		bind:value
		{...restProps}
	/>
{:else}
	<input
		bind:this={ref}
		data-slot={dataSlot}
		class={cn(
			"min-h-9 rounded-(--radius-control) border border-input bg-surface px-2.5 py-[7px] text-sm text-foreground shadow-[0_1px_1px_rgb(24_24_27/.04)] hover:border-muted-foreground focus-visible:border-ring aria-invalid:border-destructive disabled:bg-surface-2 disabled:text-muted-foreground disabled:opacity-100 transition-colors file:h-6 file:text-sm file:font-medium w-full min-w-0 outline-none file:inline-flex file:border-0 file:bg-transparent file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed",
			className
		)}
		{type}
		bind:value
		{...restProps}
	/>
{/if}
