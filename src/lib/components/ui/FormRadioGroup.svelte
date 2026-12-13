<script lang="ts" generics="T extends { value: string }">
 // Radio choices that work without JavaScript. The server renders native radios that post `name`;
 // once the page has hydrated, the design-system RadioGroup replaces them, bound to the same value.
 // `row` draws one choice (default: its `label`); `itemClass` styles each choice's wrapper.
 import type { Snippet } from 'svelte';
 import { RadioGroup, RadioGroupItem } from './radio-group';
 import { enhanced, onFormReset } from '#lib/controls.svelte.ts';

 interface Props {
  name: string;
  items: T[];
  value?: string;
  required?: boolean;
  ariaLabelledby?: string;
  itemClass?: string;
  row: Snippet<[T]>;
 }
 let { name, items, value = $bindable(''), required = false, ariaLabelledby, itemClass = '', row }: Props = $props();
 const initial = value;
 const idBase = $props.id();
</script>
{#if !enhanced.on}
 <div class="grid gap-2 w-full" role="radiogroup" aria-labelledby={ariaLabelledby}>
  {#each items as item, index (item.value)}
   <label class="check {itemClass}" data-checked={value === item.value || undefined}>
    <input type="radio" {name} value={item.value} required={required && index === 0} bind:group={value} />
    {@render row(item)}
   </label>
  {/each}
 </div>
{:else}
 <span hidden {@attach onFormReset(() => value = initial)}></span>
 <RadioGroup {name} {required} bind:value aria-labelledby={ariaLabelledby} data-field={name}>
  {#each items as item (item.value)}
   <label class="check {itemClass}" data-checked={value === item.value || undefined} for="{idBase}-{item.value}">
    <RadioGroupItem id="{idBase}-{item.value}" value={item.value} />
    {@render row(item)}
   </label>
  {/each}
 </RadioGroup>
{/if}
