<script lang="ts">
 /** Props: label, selected value, and options containing value, label, href and optional count. */
 let { label, selected, options }: { label: string; selected: string; options: { value: string; label: string; href: string; count?: number }[] } = $props();
</script>
<nav class="list-filter-status" aria-label={label}>
 {#each options as option (option.value)}<a class:active={selected === option.value} href={option.href} aria-current={selected === option.value ? 'true' : undefined}>{option.label}{#if option.count !== undefined} <span>{option.count}</span>{/if}</a>{/each}
</nav>
