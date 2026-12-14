<script lang="ts">
 import { fmtDate, fmtMoney } from '#lib/fmt.ts';
 import { Button } from '#lib/components/ui/button/index.ts';
 import Empty from '#lib/components/Empty.svelte';
 import Notice from '#lib/components/Notice.svelte';
 import OrgShell from '#lib/components/OrgShell.svelte';
 import PageHead from '#lib/components/PageHead.svelte';
 import { submit } from '#lib/forms.ts';
 import * as m from '#lib/paraglide/messages.js';
 import type { PageData } from './$types';
 let { data }: { data: PageData } = $props();
 const slug = $derived(data.shell.org.slug);
 const waitingCount = $derived(data.waiting.length);
 const reviewers = (task: PageData['review'][number]) => {
  const list = task.review.eligibleReviewers;
  return `${list[0]?.displayName ?? ''}${list.length > 1 ? ` +${list.length - 1}` : ''}`;
 };
 const groups = $derived([
  { key: 'details', title: m.actions_group_details(), rows: data.explain.map(task => ({
   href: data.restricted ? `/org/${slug}/actions/${task.id}` : task.purposeId ? `/org/${slug}/purposes/${task.purposeId}` : `/org/${slug}/transactions/${task.id}${task.income ? '?tab=notes' : ''}`,
   title: task.purposeName ?? task.counterparty, sub: [task.pocketName, fmtDate(task.date)].filter(Boolean).join(' · '),
   amount: 'amountMinor' in task ? task.amountMinor as number | null : null,
   verb: task.income ? m.actions_verb_income_notes() : task.badge === 'Unallocated' ? m.actions_verb_allocate() : m.actions_verb_details(), waiting: ''
  })) },
  { key: 'ready', title: m.actions_group_ready(), rows: data.ready.map(task => ({ href: `/org/${slug}/transactions/${task.id}`, title: task.counterparty, sub: `${task.pocketName} · ${fmtDate(task.date)}`, amount: task.amountMinor, verb: m.actions_verb_submit(), waiting: '' })) },
  { key: 'review', title: m.actions_group_review(), rows: data.review.map(task => ({ href: `/org/${slug}/transactions/${task.txnId}`, title: task.counterparty, sub: `${task.pocketName} · ${fmtDate(task.txnDate)}`, amount: task.amountMinor, verb: m.actions_verb_review(), waiting: m.actions_in_review({ names: reviewers(task) }) })) },
  { key: 'imports', title: m.actions_group_imports(), rows: data.imports.map(batch => ({ href: `/org/${slug}/imports/${batch.id}`, title: batch.filename || m.actions_import_fallback_title(), sub: m.actions_import_sub({ id: batch.id }), amount: null, verb: m.actions_verb_import(), waiting: '' })) }
 ]);
 const total = $derived(groups.reduce((sum, group) => sum + group.rows.length, 0));
 const waitingNames = $derived([...new Set(data.waiting.flatMap(t => t.names))].join(', '));
</script>
<svelte:head><title>{m.nav_my_work()} · {data.shell.org.name}</title></svelte:head>
<OrgShell {...data.shell} active="actions">
 <PageHead title={m.nav_my_work()} icon="actions" />
 {#if data.showMcpBanner && !data.restricted}
  <Notice tone="info">
   <div class="assist-callout">
    <span>{m.actions_assist_text()} <a href="/org/{slug}/settings/ai-clients">{m.actions_assist_connect()}</a></span>
    <form method="POST" action="?/dismissAssist" use:submit><input type="hidden" name="csrf_token" value={data.shell.csrfToken} /><Button type="submit" variant="outline" size="sm" aria-label={m.actions_assist_dismiss_aria()}>{m.actions_assist_dismiss()}</Button></form>
   </div>
  </Notice>
 {/if}
 {#if total === 0}<div class="panel"><Empty icon="check" title={m.actions_empty_title()}>{#if waitingCount}<p class="muted">{waitingCount === 1 ? m.actions_waiting_someone_one({ count: waitingCount }) : m.actions_waiting_someone_other({ count: waitingCount })}</p>{/if}</Empty></div>{/if}
 <div class="stack">
 {#each groups as group (group.key)}
  <section class="panel" id={group.key} aria-labelledby="{group.key}-heading">
   <div class="panel__head"><h2 id="{group.key}-heading">{group.title}</h2><span class="count">{group.rows.length}</span></div>
   <ul class="rows work-rows">
    {#each group.rows as row (row.href)}<li><span class="rows__main"><strong>{row.title}</strong><span class="rows__sub">{row.sub}</span>{#if row.waiting}<span class="rows__sub">{row.waiting}</span>{/if}</span>{#if row.amount !== null}<span class="cell--num">{row.amount > 0 ? '+' : ''}{fmtMoney(row.amount)}</span>{/if}<Button href={row.href} variant="outline" size="sm">{row.verb}</Button></li>{:else}<li class="muted">{m.actions_group_empty()}</li>{/each}
   </ul>
  </section>
 {/each}
 </div>
 {#if waitingCount}<p class="muted work-footer">{waitingCount === 1 ? m.actions_footer_one({ count: waitingCount, names: waitingNames || m.actions_reviewer_fallback() }) : m.actions_footer_other({ count: waitingCount, names: waitingNames || m.actions_reviewer_fallback() })}</p>{/if}
</OrgShell>
<style>
 .assist-callout, .assist-callout > span { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
 .assist-callout { justify-content:space-between; }
 .work-rows .cell--num { font-variant-numeric:tabular-nums; font-weight:500; }
 .work-footer { margin-top:20px; }
 @media (max-width:640px) { .work-rows :global(li) { display:grid; grid-template-columns:1fr auto; gap:8px; } .work-rows :global(.rows__main) { grid-column:1 / -1; } }
</style>
