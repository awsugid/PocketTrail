<script lang="ts">
 import { fmtDate, fmtMoney } from '#lib/fmt.ts';
 import Empty from '#lib/components/Empty.svelte';
 import Icon from '#lib/components/Icon.svelte';
 import OrgShell from '#lib/components/OrgShell.svelte';
 import PageHead from '#lib/components/PageHead.svelte';
 import { submit } from '#lib/forms.ts';
 import type { PageData } from './$types';
 let { data }: { data: PageData } = $props();
 const slug = $derived(data.shell.org.slug);
 const groups = $derived([
  { key: 'details', title: 'Add details', rows: data.explain.map(task => ({
   href: data.restricted ? `/org/${slug}/actions/${task.id}` : task.purposeId ? `/org/${slug}/purposes/${task.purposeId}` : `/org/${slug}/transactions/${task.id}${task.income ? '?tab=notes' : ''}`,
   title: task.purposeName ?? task.counterparty, sub: [task.pocketName, fmtDate(task.date)].filter(Boolean).join(' · '),
   amount: 'amountMinor' in task ? task.amountMinor as number | null : null,
   verb: task.income ? 'Add income notes' : task.badge === 'Unallocated' ? 'Allocate expense' : 'Add details', waiting: ''
  })) },
  { key: 'ready', title: 'Ready to submit', rows: data.ready.map(task => ({ href: `/org/${slug}/transactions/${task.id}`, title: task.counterparty, sub: `${task.pocketName} · ${fmtDate(task.date)}`, amount: task.amountMinor, verb: 'Submit expense', waiting: '' })) },
  { key: 'review', title: 'Review expenses', rows: data.review.map(task => ({ href: `/org/${slug}/transactions/${task.txnId}`, title: task.counterparty, sub: `${task.pocketName} · ${fmtDate(task.txnDate)}`, amount: task.amountMinor, verb: 'Review expense', waiting: `In review · ${task.review.eligibleReviewers[0]?.displayName ?? ''}${task.review.eligibleReviewers.length > 1 ? ` +${task.review.eligibleReviewers.length - 1}` : ''}` })) },
  { key: 'imports', title: 'Confirm imports', rows: data.imports.map(batch => ({ href: `/org/${slug}/imports/${batch.id}`, title: batch.filename || 'Statement import', sub: `Batch #${batch.id} · Awaiting confirmation`, amount: null, verb: 'Review import', waiting: '' })) }
 ]);
 const total = $derived(groups.reduce((sum, group) => sum + group.rows.length, 0));
 const waitingNames = $derived([...new Set(data.waiting.flatMap(t => t.names))].join(', '));
</script>
<svelte:head><title>My work · {data.shell.org.name}</title></svelte:head>
<OrgShell {...data.shell} active="actions">
 <PageHead title="My work" icon="actions" />
 {#if data.showMcpBanner && !data.restricted}
  <aside class="assist-callout"><span><Icon name="info" size={16} />Use AI assistants with PocketTrail. <a href="/org/{slug}/settings/ai-clients">Connect an assistant</a></span><form method="POST" action="?/dismissAssist" use:submit><input type="hidden" name="csrf_token" value={data.shell.csrfToken} /><button class="btn btn--sm" aria-label="Dismiss AI assistants">Dismiss</button></form></aside>
 {/if}
 {#if total === 0}<div class="panel"><Empty icon="check" title="All clear — nothing needs you">{#if data.waiting.length}<p class="muted">{data.waiting.length} of your expense{data.waiting.length === 1 ? ' is' : 's are'} awaiting review by someone else.</p>{/if}</Empty></div>{/if}
 <div class="stack">
 {#each groups as group (group.key)}
  <section class="panel" id={group.key} aria-labelledby="{group.key}-heading">
   <div class="panel__head"><h2 id="{group.key}-heading">{group.title}</h2><span class="count">{group.rows.length}</span></div>
   <ul class="rows work-rows">
    {#each group.rows as row (row.href)}<li><span class="rows__main"><strong>{row.title}</strong><span class="rows__sub">{row.sub}</span>{#if row.waiting}<span class="rows__sub">{row.waiting}</span>{/if}</span>{#if row.amount !== null}<span class="cell--num">{row.amount > 0 ? '+' : ''}{fmtMoney(row.amount)}</span>{/if}<a class="btn btn--sm" href={row.href}>{row.verb}</a></li>{:else}<li class="muted">Nothing waiting here</li>{/each}
   </ul>
  </section>
 {/each}
 </div>
 {#if data.waiting.length}<p class="muted work-footer">{data.waiting.length} of your expense{data.waiting.length === 1 ? ' is' : 's are'} awaiting review by {waitingNames || 'an eligible reviewer'}.</p>{/if}
</OrgShell>
<style>
 .assist-callout, .assist-callout > span { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
 .assist-callout { justify-content:space-between; padding:10px 0; margin-bottom:16px; color:var(--text-secondary); }
 .work-footer { margin-top:20px; }
 @media (max-width:640px) { .work-rows :global(li) { display:grid; grid-template-columns:1fr auto; gap:10px; } .work-rows :global(.rows__main) { grid-column:1 / -1; } }
</style>
