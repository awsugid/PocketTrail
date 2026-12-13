<script lang="ts">
 import * as Popover from '#lib/components/ui/popover/index.ts';
 import * as Command from '#lib/components/ui/command/index.ts';
 import { Button } from '#lib/components/ui/button/index.ts';
 import { Checkbox } from '#lib/components/ui/checkbox/index.ts';
 import * as m from '#lib/paraglide/messages.js';
 let { label, items, selected, onchange, members = false }: { label: string; items: { id: number; name: string; usageCount?: number }[]; selected: number[]; onchange: (id: number) => void; members?: boolean } = $props();
 // The button carries the current choice ("Tag: Workshop +2"), not just a count.
 const names = $derived(selected.map(id => items.find(item => item.id === id)?.name ?? String(id)));
 const summary = $derived(names.length === 0 ? '' : names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`);
</script>
<Popover.Root>
 <Popover.Trigger>
  {#snippet child({ props })}<Button {...props} variant="outline" class="max-w-full justify-start" aria-label={summary ? `${label}: ${names.join(', ')}` : label}><span class="shrink-0">{label}</span>{#if summary}<span class="min-w-0 truncate font-semibold text-primary">{summary}</span>{/if}</Button>{/snippet}
 </Popover.Trigger>
 <Popover.Content class="w-72 p-0" align="start" collisionPadding={8}>
  <Command.Root>
   <Command.Input placeholder={m.filter_facet_search({ label: label.toLowerCase() })} aria-label={m.filter_facet_search({ label: label.toLowerCase() })} />
   <Command.List><Command.Empty>{m.filter_no_matches()}</Command.Empty><Command.Group>
    {#each items as item (item.id)}
     <Command.Item value={`${item.name} ${item.id}`} onSelect={() => onchange(item.id)} aria-label={item.name}>
      <Checkbox checked={selected.includes(item.id)} tabindex={-1} aria-label={m.filter_select_item({ name: item.name })} class="pointer-events-none" />
      {#if members}<span class="flex size-6 items-center justify-center rounded-full bg-muted text-xs" aria-hidden="true">{item.name.split(/\s+/).slice(0, 2).map(n => n[0]).join('')}</span>{/if}
      <span>{item.name}</span>{#if item.usageCount !== undefined}<span class="ml-auto text-muted-foreground tabular-nums">{item.usageCount}</span>{/if}
     </Command.Item>
    {/each}
   </Command.Group></Command.List>
  </Command.Root>
 </Popover.Content>
</Popover.Root>
