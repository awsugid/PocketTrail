<script lang="ts">
	import AccountShell from '#lib/components/AccountShell.svelte';
	import Empty from '#lib/components/Empty.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import OrgAvatar from '#lib/components/OrgAvatar.svelte';
	import Icon, { type IconName } from '#lib/components/Icon.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import { fmtDate } from '#lib/fmt.ts';
	import { fmtMoney } from '#lib/money.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const hasClaims = $derived(data.claims.needsRevision.length > 0 || data.claims.poolCount > 0);

	const kinds: Record<string, { label: () => string; icon: IconName }> = {
		explain: { label: m.work_kind_explain, icon: 'comment' },
		ready: { label: m.work_kind_document, icon: 'file' },
		review: { label: m.work_kind_review, icon: 'approve' },
		import: { label: m.work_kind_import, icon: 'imports' },
		waiting: { label: m.work_kind_waiting, icon: 'clock' }
	};
</script>

<svelte:head><title>{m.nav_my_work()} · PocketTrail</title></svelte:head>

<AccountShell user={data.user} csrfToken={data.csrfToken}>
	<PageHead title={m.nav_my_work()} icon="actions" />
	<p class="muted work-lede">{data.total === 0 ? m.work_lede_none() : m.work_lede_count({ count: data.total })}</p>

	<div class="stack">
		{#if hasClaims}
			<section class="panel" aria-labelledby="claims-work">
				<div class="panel__head work-org">
					<span class="work-org__icon" aria-hidden="true"><Icon name="receipt" size={18} /></span>
					<h2 id="claims-work">{m.work_claims_heading()}</h2>
					<span class="count" aria-label={m.nav_claims_waiting({ count: data.claims.count })}>{data.claims.count}</span>
					<a class="work-org__open" href="/reimburse">{m.claim_list_heading()}<Icon name="chevron" size={16} /></a>
				</div>
				<ul class="rows rows--link">
					{#each data.claims.needsRevision as claim (claim.id)}
						<li>
							<a href={claim.href}>
								<span class="work-kind work-kind--claim"><Icon name="comment" size={14} />{m.claim_status_changes_requested()}</span>
								<span class="rows__main">
									<strong>{claim.title}</strong>
									<span class="rows__sub">{[fmtDate(claim.purchaseDate), claim.orgName].filter(Boolean).join(' · ')}</span>
								</span>
								<span class="work-amount">{fmtMoney(claim.amountMinor)}</span>
								<Icon name="chevron" size={16} class="tail" />
							</a>
						</li>
					{/each}
					{#if data.claims.poolCount > 0}
						<li>
							<a href="/reimburse/masuk">
								<span class="work-kind work-kind--claim"><Icon name="clock" size={14} />{m.claim_status_waiting()}</span>
								<span class="rows__main">
									<strong>{m.nav_claims_inbox()}</strong>
									<span class="rows__sub">{m.work_claims_inbox_waiting({ count: data.claims.poolCount })}</span>
								</span>
								<Icon name="chevron" size={16} class="tail" />
							</a>
						</li>
					{/if}
				</ul>
			</section>
		{/if}
		{#each data.groups as group (group.org.id)}
			<section class="panel" aria-labelledby="org-{group.org.id}">
				<div class="panel__head work-org">
					<OrgAvatar name={group.org.name} logoUrl={group.org.logoUrl} size={28} />
					<h2 id="org-{group.org.id}">{group.org.name}</h2>
					<span class="count" aria-label={m.nav_claims_waiting({ count: group.myWorkCount })}>{group.myWorkCount}</span>
					<a class="work-org__open" href="/org/{group.org.slug}/actions">{m.work_open()}<span class="visually-hidden"> {m.work_open_in({ org: group.org.name })}</span><Icon name="chevron" size={16} /></a>
				</div>
				{#if group.items.length}
					<ul class="rows rows--link">
						{#each group.items as item (item.href + item.kind)}
							<li>
								<a href={item.href}>
									<span class="work-kind work-kind--{item.kind}"><Icon name={kinds[item.kind]?.icon ?? 'actions'} size={14} />{kinds[item.kind]?.label() ?? item.kind}</span>
									<span class="rows__main">
										<strong>{item.title}</strong>
										<span class="rows__sub">{[item.subtitle, item.date ? fmtDate(item.date) : ''].filter(Boolean).join(' · ')}</span>
									</span>
									{#if item.amountMinor !== null}<span class="work-amount">{fmtMoney(item.amountMinor)}</span>{/if}
									<Icon name="chevron" size={16} class="tail" />
								</a>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="panel__body muted">{m.work_nothing_here()}</p>
				{/if}
			</section>
		{:else}
			{#if !hasClaims}
				<div class="panel">
					<Empty icon="org" title={m.work_empty_title()}>
						<p>{m.work_empty_body()}</p>
						<Button href="/reimburse/baru"><Icon name="camera" size={16} />{m.claim_new_cta()}</Button>
					</Empty>
				</div>
			{/if}
		{/each}
	</div>
</AccountShell>

<style>
	.work-org__icon {
		display: inline-grid;
		flex: none;
		place-items: center;
		width: 28px;
		height: 28px;
		color: var(--text-secondary);
	}
</style>
