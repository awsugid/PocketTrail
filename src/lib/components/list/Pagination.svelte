<script lang="ts">
 import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from '@lucide/svelte';
 import { page as current } from '$app/state';
 import * as Pagination from '#lib/components/ui/pagination/index.ts';
 import { Button } from '#lib/components/ui/button/index.ts';
 import { pageNumbers } from './helpers';
 import * as m from '#lib/paraglide/messages.js';
 let { page, pageCount, total, label }: { page: number; pageCount: number; total: number; label: string } = $props();
 const numbers = $derived(pageNumbers(page, pageCount));
 function href(target: number) {
  const params = new URLSearchParams(current.url.search);
  params.delete('page');
  if (target > 1) params.set('page', String(target));
  return `${current.url.pathname}${params.size ? `?${params}` : ''}`;
 }
</script>
<div class="my-4 flex flex-wrap items-center justify-between gap-3">
 <span class="count tabular-nums">{m.list_page_summary({ total, page, pages: pageCount })}</span>
 <Pagination.Root count={pageCount} perPage={1} {page} aria-label={label} class="mx-0 w-auto">
  <Pagination.Content>
   <Pagination.Item><Button variant="ghost" size="icon" href={href(1)} disabled={page === 1} aria-label={m.list_page_first()}><ChevronsLeft size={16} strokeWidth={1.6} aria-hidden="true" /></Button></Pagination.Item>
   <Pagination.Item><Button variant="ghost" size="icon" href={href(page - 1)} disabled={page === 1} aria-label={m.list_page_previous()}><ChevronLeft size={16} strokeWidth={1.6} aria-hidden="true" /></Button></Pagination.Item>
   {#each numbers as number, index (index)}<Pagination.Item>{#if number === 'ellipsis'}<Pagination.Ellipsis />{:else}<Button variant={number === page ? 'outline' : 'ghost'} size="icon" class="tabular-nums" href={href(number)} aria-label={m.list_page_number({ n: number })} aria-current={number === page ? 'page' : undefined}>{number}</Button>{/if}</Pagination.Item>{/each}
   <Pagination.Item><Button variant="ghost" size="icon" href={href(page + 1)} disabled={page === pageCount} aria-label={m.list_page_next()}><ChevronRight size={16} strokeWidth={1.6} aria-hidden="true" /></Button></Pagination.Item>
   <Pagination.Item><Button variant="ghost" size="icon" href={href(pageCount)} disabled={page === pageCount} aria-label={m.list_page_last()}><ChevronsRight size={16} strokeWidth={1.6} aria-hidden="true" /></Button></Pagination.Item>
  </Pagination.Content>
 </Pagination.Root>
</div>
