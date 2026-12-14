<script lang="ts">
 import { goto } from '$app/navigation';
 import { page } from '$app/state';
 import { parseDate, type DateValue } from '@internationalized/date';
 import { Button } from '#lib/components/ui/button/index.ts';
 import { Input } from '#lib/components/ui/input/index.ts';
 import { Label } from '#lib/components/ui/label/index.ts';
 import { Badge } from '#lib/components/ui/badge/index.ts';
 import * as Popover from '#lib/components/ui/popover/index.ts';
 import * as ToggleGroup from '#lib/components/ui/toggle-group/index.ts';
 import { RangeCalendar } from '#lib/components/ui/range-calendar/index.ts';
 import Icon from '../Icon.svelte';
 import SearchIcon from '@lucide/svelte/icons/search';
 import FormSelect from '../ui/FormSelect.svelte';
 import MoneyInput from '../ui/MoneyInput.svelte';
 import FacetFilter from './FacetFilter.svelte';
 import SegmentedFilter from './SegmentedFilter.svelte';
 import { statusText } from './statusText';
 import { fmtDate, fmtMoney, rupiahInput } from '#lib/fmt.ts';
 import { validate } from '#lib/forms.ts';
 import { filterHref, statuses } from './helpers';
 import * as m from '#lib/paraglide/messages.js';
 interface Selection { q: string; status: string | null; fromDate: string | null; toDate: string | null; minMinor: number | null; maxMinor: number | null; dir: string | null; kind: string | null; tag: number[]; responsible: number[]; actor: number[]; purpose: number[]; project: number[]; }
 interface Options { tags: { id: number; name: string; usageCount: number }[]; members: { id: number; name: string }[]; actors: { id: number; name: string; pattern: string; pocketId: number }[]; purposes: { id: number; name: string }[]; projects: { id: number; name: string }[]; }
 let { selection, options, purposes = false, needsActionCount = 0, counts }: { selection: Selection; options: Options; purposes?: boolean; needsActionCount?: number; counts?: { needsMyAction: number; all: number; needsDetails: number; inReview: number; approved: number; changesRequested: number; complete: number; ignored?: number } } = $props();
 let open = $state(false);
 let query = $state('');
 let draft = $state<Selection>(null!);
 let range = $state<{ start: DateValue | undefined; end: DateValue | undefined }>({ start: undefined, end: undefined });
 $effect(() => { query = selection.q; });
 function navigate(href: string) { return goto(href, { reset: false, replace: true }); }
 function change(key: string, value: string, toggle = false) { void navigate(filterHref(new URL(page.url.href), key, value, toggle)); }
 $effect(() => {
  const value = query;
  if (value === selection.q) return;
  const timer = setTimeout(() => change('q', value), 300);
  return () => clearTimeout(timer);
 });
 function begin() {
  draft = structuredClone(selection);
  range = { start: selection.fromDate ? parseDate(selection.fromDate) : undefined, end: selection.toDate ? parseDate(selection.toDate) : undefined };
 }
 function toggleDraft(key: 'tag' | 'responsible' | 'actor' | 'purpose' | 'project', id: number) { draft[key] = draft[key].includes(id) ? draft[key].filter(n => n !== id) : [...draft[key], id]; }
 function apply(event: SubmitEvent) {
  event.preventDefault();
  const form = new FormData(event.currentTarget as HTMLFormElement);
  const params = new URLSearchParams(page.url.search);
  for (const key of ['min', 'max', 'dir', 'from', 'to', 'tag', 'responsible', 'actor', 'purpose', 'project', 'page']) params.delete(key);
  for (const key of ['min', 'max']) { const value = String(form.get(key) ?? '').trim(); if (value) params.set(key, value); }
  if (!purposes) {
   if (draft.dir) params.set('dir', draft.dir);
   if (range.start) params.set('from', range.start.toString());
   if (range.end) params.set('to', range.end.toString());
  }
  for (const key of ['tag', 'responsible', 'actor', 'purpose', 'project'] as const) for (const id of draft[key]) params.append(key, String(id));
  open = false;
  void navigate(`${page.url.pathname}${params.size ? `?${params}` : ''}`);
 }
 const statusLabelOf = (value: string) => value === 'needs_action' ? m.filter_status_needs_action() : value === '' ? m.filter_status_all() : value === 'pending_review' ? m.filter_status_in_review() : value === 'ignored' ? m.filter_status_ignored() : statusText(value as Parameters<typeof statusText>[0]);
 const statusOptions = $derived([
  ...statuses.map(option => ({ value: option.value, label: statusLabelOf(option.value), href: filterHref(new URL(page.url.href), 'status', option.value), count: counts ? ({ needs_action: counts.needsMyAction, '': counts.all, needs_details: counts.needsDetails, pending_review: counts.inReview, approved: counts.approved, changes_requested: counts.changesRequested, complete: counts.complete }[option.value]) : option.value === 'needs_action' ? needsActionCount : undefined })),
  ...(!purposes && ((counts?.ignored ?? 0) > 0 || selection.status === 'ignored') ? [{ value: 'ignored', label: m.filter_status_ignored(), href: filterHref(new URL(page.url.href), 'status', 'ignored'), count: counts?.ignored }] : [])
 ]);
 const kindLabelOf = (value: string) => value === 'income' ? m.filter_type_income() : value === 'expense' ? m.filter_type_expense() : value;
 const tags = $derived([...options.tags].sort((a, b) => b.usageCount - a.usageCount || a.name.localeCompare(b.name)));
 const popupCount = $derived(Number(selection.minMinor !== null || selection.maxMinor !== null) + selection.responsible.length + selection.project.length + (purposes ? selection.tag.length : Number(!!selection.fromDate || !!selection.toDate) + Number(!!selection.dir) + selection.actor.length + selection.purpose.length + selection.tag.length));
 const chips = $derived.by(() => {
  const result: { label: string; keys: string[]; value?: string }[] = [];
  const any = m.filter_any();
  if (selection.q) result.push({ label: m.filter_chip_search({ value: selection.q }), keys: ['q'] });
  if (selection.status) result.push({ label: statusLabelOf(selection.status), keys: ['status'] });
  if (selection.kind) result.push({ label: m.filter_chip_kind({ value: kindLabelOf(selection.kind) }), keys: ['kind'] });
  if (selection.dir) result.push({ label: m.filter_chip_direction({ value: selection.dir === 'in' ? m.filter_dir_in() : m.filter_dir_out() }), keys: ['dir'] });
  if (selection.fromDate || selection.toDate) result.push({ label: m.filter_chip_date({ from: selection.fromDate ? fmtDate(selection.fromDate) : any, to: selection.toDate ? fmtDate(selection.toDate) : any }), keys: ['from', 'to'] });
  if (selection.minMinor !== null || selection.maxMinor !== null) result.push({ label: (purposes ? m.filter_chip_total : m.filter_chip_amount)({ from: selection.minMinor !== null ? fmtMoney(selection.minMinor) : any, to: selection.maxMinor !== null ? fmtMoney(selection.maxMinor) : any }), keys: ['min', 'max'] });
  for (const group of [{ key: 'tag', label: m.filter_tag(), items: tags }, { key: 'responsible', label: m.filter_responsible(), items: options.members }, { key: 'actor', label: m.filter_actor(), items: options.actors }, { key: 'purpose', label: m.filter_purpose(), items: options.purposes }, { key: 'project', label: m.projects_label(), items: options.projects }] as const) for (const id of selection[group.key]) result.push({ label: m.filter_chip_group({ group: group.label, name: group.items.find(i => i.id === id)?.name ?? String(id) }), keys: [group.key], value: String(id) });
  return result;
 });
 function remove(chip: typeof chips[number]) {
  const params = new URLSearchParams(page.url.search);
  for (const key of chip.keys) { if (chip.value) params.delete(key, chip.value); else params.delete(key); }
  params.delete('page');
  void navigate(`${page.url.pathname}${params.size ? `?${params}` : ''}`);
 }
</script>

<div class="mb-4" data-list-filters>
 <div class="list-filter-bar" aria-label={m.filter_bar_label()}>
  <form class="list-filter-search relative" role="search" aria-label={purposes ? m.filter_search_purposes_label() : m.filter_search_ledger_label()} onsubmit={(event) => { event.preventDefault(); change('q', query); }}>
   <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"><SearchIcon size={16} strokeWidth={1.6} aria-hidden="true" /></span>
   <Input type="search" id="list-search" name="q" aria-label={m.filter_search()} bind:value={query} maxlength={300} placeholder={purposes ? m.filter_search_purposes() : m.filter_search_ledger()} class="pl-9" />
  </form>
  <SegmentedFilter label={m.filter_status_label()} selected={selection.status || ''} options={statusOptions} />
  {#if purposes}<form method="GET" class="filter-kind"><input type="hidden" name="q" value={selection.q} />{#if selection.status}<input type="hidden" name="status" value={selection.status} />{/if}<label for="filter-kind">{m.filter_type()}</label><FormSelect id="filter-kind" name="kind" auto value={selection.kind ?? ''} items={[{ value: '', label: m.filter_type_all() }, { value: 'expense', label: m.filter_type_expense() }, { value: 'income', label: m.filter_type_income() }]} onchange={value => change('kind', value)} /><noscript><Button type="submit">{m.filter_apply()}</Button></noscript></form>{/if}
  <Popover.Root bind:open onOpenChange={value => { if (value) begin(); }}>
   <Popover.Trigger>{#snippet child({ props })}<Button {...props} variant="outline" aria-label={popupCount ? m.filter_button_active({ count: popupCount }) : m.filter_button()}><Icon name="filter" size={16} />{m.filter_button()}{#if popupCount}<Badge variant="secondary" class="rounded-(--radius-badge) tabular-nums">{popupCount}</Badge>{/if}</Button>{/snippet}</Popover.Trigger>
   <Popover.Content align="end" collisionPadding={8} class="w-[min(420px,calc(100vw-24px))] max-h-[80vh] overflow-y-auto">
    {#if draft}<form class="flex flex-col gap-4" onsubmit={apply} use:validate>
     <h2>{m.filter_title()}</h2>
     {#if !purposes}<div class="flex flex-col gap-2"><Label>{m.filter_date_range()}</Label><Popover.Root><Popover.Trigger>{#snippet child({ props })}<Button {...props} variant="outline" class="justify-start" aria-label={m.filter_date_range()}>{range.start ? fmtDate(range.start.toString()) : m.filter_date_start()} – {range.end ? fmtDate(range.end.toString()) : m.filter_date_end()}</Button>{/snippet}</Popover.Trigger><Popover.Content class="w-auto p-0" collisionPadding={8}><RangeCalendar bind:value={range} /></Popover.Content></Popover.Root></div>{/if}
     <div class="grid grid-cols-2 gap-3">{#each ['min', 'max'] as bound}<div class="flex flex-col gap-2"><Label for={`filter-${bound}`}>{bound === 'min' ? (purposes ? m.filter_total_min() : m.filter_amount_min()) : (purposes ? m.filter_total_max() : m.filter_amount_max())}</Label><MoneyInput id={`filter-${bound}`} name={bound} value={draft[bound === 'min' ? 'minMinor' : 'maxMinor'] === null ? '' : rupiahInput(draft[bound === 'min' ? 'minMinor' : 'maxMinor']!)} /></div>{/each}</div>
     {#if !purposes}<div class="flex flex-col gap-2"><Label>{m.filter_direction()}</Label><ToggleGroup.Root type="single" variant="outline" value={draft.dir || 'all'} onValueChange={value => draft.dir = value === 'all' || !value ? null : value}><ToggleGroup.Item value="all">{m.filter_dir_all()}</ToggleGroup.Item><ToggleGroup.Item value="in">{m.filter_dir_in()}</ToggleGroup.Item><ToggleGroup.Item value="out">{m.filter_dir_out()}</ToggleGroup.Item></ToggleGroup.Root></div>{/if}
     {#if !purposes}<FacetFilter label={m.filter_tag()} items={tags} selected={draft.tag} onchange={id => toggleDraft('tag', id)} />{/if}
     <FacetFilter label={m.filter_responsible_member()} items={options.members} selected={draft.responsible} onchange={id => toggleDraft('responsible', id)} members />
     {#if !purposes}<FacetFilter label={m.filter_actor()} items={options.actors.map(actor => ({ ...actor, name: m.filter_actor_item({ name: actor.name, pattern: actor.pattern, pocketId: actor.pocketId }) }))} selected={draft.actor} onchange={id => toggleDraft('actor', id)} /><FacetFilter label={m.filter_purpose()} items={options.purposes} selected={draft.purpose} onchange={id => toggleDraft('purpose', id)} />{:else}<FacetFilter label={m.filter_tag()} items={tags} selected={draft.tag} onchange={id => toggleDraft('tag', id)} />{/if}
     <FacetFilter label={m.projects_label()} items={options.projects} selected={draft.project} onchange={id => toggleDraft('project', id)} />
     <div class="flex gap-2"><Button type="submit">{m.filter_apply()}</Button><Button variant="outline" onclick={() => { open = false; void navigate(page.url.pathname); }}>{m.filter_reset()}</Button><Button variant="ghost" onclick={() => open = false}>{m.filter_cancel()}</Button></div>
    </form>{/if}
   </Popover.Content>
  </Popover.Root>
 </div>
 {#if chips.length}<div class="mt-2 flex flex-wrap items-center gap-2" aria-label={m.filter_active_label()}>{#each chips as chip (chip.label)}<Badge variant="secondary" class="h-7 gap-1 rounded-(--radius-control) px-2 text-xs font-medium">{chip.label}<Button variant="ghost" size="icon-xs" type="button" class="size-5 rounded-xs focus-visible:ring-2 focus-visible:ring-ring" aria-label={m.filter_chip_remove({ label: chip.label })} onclick={() => remove(chip)}><Icon name="close" size={12} /></Button></Badge>{/each}<Button variant="ghost" size="sm" onclick={() => void navigate(page.url.pathname)}>{m.filter_clear_all()}</Button></div>{/if}
</div>
