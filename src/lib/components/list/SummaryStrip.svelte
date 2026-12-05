<script lang="ts">
 /** Props: title labels the summary; items contain label, value and optional income/action tone. */
 let { title, items }: { title: string; items: { label: string; value: string | number; tone?: string }[] } = $props();
</script>
<section class="summary-strip" aria-label={title}>
 <h2>{title}</h2>
 <dl>{#each items as item (item.label)}<div data-tone={item.tone}><dt>{item.label}</dt><dd>{item.value}</dd></div>{/each}</dl>
</section>
